"""Offline metadata import. External names are descriptive, never executable references."""
from __future__ import annotations

import csv
import io
import json
import re
from typing import Optional

from pydantic import Field, ValidationError
from sqlalchemy import update

from ..models.development_node import SemanticContextVocabulary
from ..models.user import User
from .semantic_advisor import _plain
from .semantic_vocabulary import BusinessTerm, ManifestInput, bind_terms, save_terms

_HEADERS = {
    "concept": ("concepto", "variable", "nombre variable", "nombre de la variable", "feature", "feature name"),
    "column": ("columna", "campo", "columna fisica", "nombre tecnico", "campo fisico"),
    "description": ("descripcion", "definicion", "definition", "definicion de negocio"),
    "origin": ("origen", "fuente", "tabla", "tabla fuente", "tabla origen", "source table", "table"),
    "related": ("relaciones", "relacionadas", "depends on", "dependencias", "variables relacionadas"),
    "objectives": ("objetivos", "objetivo", "casos de uso", "use cases", "objective"),
    "aliases": ("sinonimos", "alias"),
    "role": ("rol", "funcion"),
    "entity": ("entidad", "entidad clave"),
    "source": ("nodo", "nodo dagflow", "node key"),
    "workflow_id": ("id flujo", "flujo dagflow"),
}
_ROLES = {"variable": "feature", "predictor": "feature", "etiqueta": "target", "objetivo": "target",
          "entidad": "entity", "corte": "cutoff", "disponibilidad": "available_at", "excluir": "exclude",
          "fin observacion": "observed_through", "fecha evento": "event_at", "tipo evento": "event_type"}
_LISTS = ("aliases", "objectives", "related")
_SECRET = re.compile(r"(?i)(?:password|contrase[ñn]a|token|secret|api[_ -]?key|pwd)\s*[:=]|\w+://|BEGIN .*PRIVATE KEY")


class CatalogImport(ManifestInput):
    mapping: Optional[dict[str, str]] = Field(default=None, max_length=len(_HEADERS))


class ExternalTerm(BusinessTerm):
    origin: str = Field(default="", max_length=255)
    related: list[str] = Field(default_factory=list, max_length=32)


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("El archivo tiene encabezados repetidos.")
    return result


def _rows(text):
    text = text.lstrip("\ufeff").strip(" \r\n")
    try:
        if text.startswith("["):
            rows = json.loads(text, object_pairs_hook=_unique)
            if not isinstance(rows, list) or not rows or not all(isinstance(r, dict) for r in rows):
                raise ValueError("Usa una lista JSON de definiciones.")
            headers = list(dict.fromkeys(key for row in rows for key in row))
        else:
            first = text.splitlines()[0]
            reader = csv.DictReader(io.StringIO(text), delimiter=max((",", ";", "\t"), key=first.count), strict=True)
            headers = reader.fieldnames or []
            rows = []
            for row in reader:
                if None in row or None in row.values():
                    raise ValueError("Revisa el número de campos de cada fila.")
                rows.append(row)
                if len(rows) > 5000:
                    break
    except (csv.Error, IndexError, json.JSONDecodeError, RecursionError):
        raise ValueError("Usa CSV con encabezado o una lista JSON de definiciones.") from None
    names = [_plain(h) for h in headers]
    if (not 1 <= len(rows) <= 5000 or not 1 <= len(headers) <= 100 or len(set(names)) != len(names)
            or not all(names) or any(len(h) > 160 or _SECRET.search(h) for h in headers)):
        raise ValueError("Usa de 1 a 5.000 definiciones con hasta 100 encabezados únicos y sin credenciales.")
    return headers, rows


def inspect_columns(payload):
    headers, rows = _rows(payload.text)
    mapping = {}
    for key, aliases in _HEADERS.items():
        matches = [h for h in headers if _plain(h) in (_plain(key), *aliases)]
        if len(matches) == 1:
            mapping[key] = matches[0]
    return {"headers": headers, "mapping": mapping, "rows": len(rows)}


def parse_external(payload):
    headers, rows = _rows(payload.text)
    mapping = payload.mapping if payload.mapping is not None else inspect_columns(payload)["mapping"]
    if ("concept" not in mapping or not {"column", "description"}.intersection(mapping)
            or set(mapping) - _HEADERS.keys() or set(mapping.values()) - set(headers)
            or len(set(mapping.values())) != len(mapping)):
        raise ValueError("Asigna un concepto y una columna o definición. Usa cada encabezado una sola vez.")
    sensitive = {"password", "contrasena", "clave secreta", "clave de acceso", "api key", "token",
                 "access token", "secret", "client secret", "pwd", "secreto", "credenciales", "credentials"}
    if any(any(f" {s} " in f" {_plain(h)} " for s in sensitive) for h in mapping.values()):
        raise ValueError("No asignes columnas de credenciales al catálogo.")
    terms = []
    for index, raw in enumerate(rows, 1):
        item = {}
        for field, header in mapping.items():
            v = raw.get(header)
            if v is None or (isinstance(v, str) and not v.strip()):
                continue
            if isinstance(v, str):
                v = v.strip()
                if field in _LISTS:
                    v = [s.strip() for s in v.split("|") if s.strip()]
                if field == "role":
                    v = _ROLES.get(_plain(v), _plain(v).replace(" ", "_"))
            if field == "workflow_id" and type(v) is int:
                item[field] = v
                continue
            values = v if field in _LISTS else [v]
            if not isinstance(values, list) or any(not isinstance(value, str) or len(value) > 600
                    or _SECRET.search(value) or (field in _LISTS and (not _plain(value) or len(value) > 160))
                    for value in values):
                raise ValueError(f"Revisa la definición {index}, campo {field}. Usa solo metadatos sin credenciales.")
            item[field] = v
        try:
            terms.append(ExternalTerm.model_validate(item).model_dump())
        except ValidationError as exc:
            field = ".".join(map(str, exc.errors()[0]["loc"])) or "concept"
            raise ValueError(f"Revisa el rol y los campos de la definición {index} ({field}).") from None
    return terms


def prepare_external(db, owner_id, payload):
    terms = parse_external(payload)
    review, entries = bind_terms(db, owner_id, terms, model=SemanticContextVocabulary)
    concepts = {_plain(t["concept"]) for t in terms}
    missing = sorted({r for t in terms for r in t["related"] if _plain(r) not in concepts})
    review.update(missing_relations=missing[:30], missing_count=len(missing),
                  relations=sum(len(t["related"]) for t in terms))
    return review, entries


def activate_external(db, owner_id, payload):
    db.execute(update(User).where(User.id == owner_id).values(id=User.id))
    review, entries = prepare_external(db, owner_id, payload)
    return save_terms(db, owner_id, payload.fingerprint, review, entries, model=SemanticContextVocabulary)
