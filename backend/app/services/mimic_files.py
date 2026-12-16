"""Private R2 sources. Uploads are data only and never addressed by a client path."""
from __future__ import annotations

import csv
from dataclasses import dataclass
import hashlib
from io import BytesIO, StringIO
import re
from uuid import uuid4
from zipfile import ZipFile

from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import delete, func, select, update

from ..models.mimic import MimicFile
from ..models.user import User
from .development_nodes import MIMIC_STUDIO_REVISION, active_development_nodes
from .mimic_sources import Reference, Snapshot, list_sources

LIMIT = 16 * 1024 * 1024


def access(db, owner_id):
    if type(owner_id) is not int or MIMIC_STUDIO_REVISION not in active_development_nodes(db, owner_id).get("mimic", ()):
        raise ValueError("Habilita la revisión 2 de Mimic en tu cuenta de desarrollo.")


class Source(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)
    execution_id: int = Field(ge=0, le=2**63 - 1)
    node_key: str = Field(min_length=1, max_length=64)

    @model_validator(mode="after")
    def token(self):
        if not self.execution_id and not re.fullmatch("[a-f0-9]{32}", self.node_key):
            raise ValueError("Elige un archivo privado disponible.")
        return self


def _headers(names):
    from .mimic_synthesis import _name
    if not 1 <= len(names) <= 96 or not all(_name(n) and n == n.strip() for n in names) or len(set(names)) != len(names):
        raise ValueError("Usa entre 1 y 96 encabezados de texto únicos, sin espacios en los extremos.")


def _csv(raw):
    import polars as pl
    text = raw.decode("utf-8-sig")
    if "\0" in text or not text.strip():
        raise ValueError("El CSV debe contener una tabla en UTF-8.")
    first = text.split("\n", 1)[0]
    unquoted = re.sub(r'"(?:[^"]|"")*"', "", first)
    separators = [sep for sep in (",", ";", "\t") if sep in unquoted]
    if len(separators) > 1:
        raise ValueError("Usa un único separador de CSV. Pon entre comillas los encabezados que contienen otro separador.")
    separator = separators[0] if separators else ","
    rows = csv.reader(StringIO(text, newline=""), delimiter=separator, strict=True)
    names = next(rows)
    _headers(names)
    keep_text = set()
    for index, row in enumerate(rows, 1):
        if len(row) != len(names) or index > 500000:
            raise ValueError("Revisa las filas del CSV. Deben coincidir con los encabezados y no superar 500.000.")
        for name, value in zip(names, row):
            if re.fullmatch(r"0[0-9]+", value):
                keep_text.add(name)
    return pl.read_csv(BytesIO(raw), separator=separator, infer_schema_length=None,
                       schema_overrides={k:pl.String for k in keep_text}, try_parse_dates=True)


def _excel(raw):
    from openpyxl import load_workbook
    import polars as pl

    with ZipFile(BytesIO(raw)) as archive:
        members = archive.infolist()
        if (len(members) > 1000 or sum(item.file_size for item in members) > 64 * 1024**2
                or any("vbaproject" in item.filename.lower() for item in members)):
            raise ValueError("Usa un XLSX sin macros de hasta 64 MiB descomprimido.")
        for item in members:
            if item.filename.endswith((".xml", ".rels")):
                contents = archive.read(item)
                if b"<!DOCTYPE" in contents or b"<!ENTITY" in contents:
                    raise ValueError("El libro incluye declaraciones XML no admitidas.")
    book = load_workbook(BytesIO(raw), read_only=True, data_only=False, keep_links=False)
    try:
        sheet = book.worksheets[0]
        if (sheet.max_column or 0) > 96 or (sheet.max_row or 0) > 500001:
            raise ValueError("Usa hasta 96 columnas y 500.000 filas de datos.")
        sheet.reset_dimensions()
        rows = sheet.iter_rows()
        header = next(rows)
        names = [c.value for c in header]
        _headers(names)
        columns = [[] for _ in names]
        for i, cells in enumerate(rows, 1):
            if i > 500000 or len(cells) > len(names) or i * len(names) > 2000000:
                raise ValueError("Revisa las dimensiones del Excel. Máximo 2 millones de celdas.")
            if any(c.data_type in ("f", "e") for c in cells):
                raise ValueError("Pega el resultado de las fórmulas como valores y corrige los errores del Excel.")
            for j, col in enumerate(columns):
                col.append(cells[j].value if j < len(cells) else None)
        return pl.DataFrame(dict(zip(names, columns)), strict=False)
    finally:
        book.close()


def _convert(name, raw):
    from .mimic_synthesis import _check
    if not 0 < len(raw) <= LIMIT:
        raise ValueError("Usa un archivo no vacío de hasta 16 MiB.")
    if not name.lower().endswith((".csv", ".xlsx")) or len(name) > 160:
        raise ValueError("Elige archivos CSV o XLSX con nombres de hasta 160 caracteres.")
    try:
        frame = _csv(raw) if name.lower().endswith(".csv") else _excel(raw)
        _check(frame)
        if not frame.height or frame.estimated_size() > LIMIT:
            raise ValueError("El archivo debe tener datos y ocupar como máximo 16 MiB en memoria.")
        buffer = BytesIO()
        frame.write_parquet(buffer)
        data = buffer.getvalue()
    except ValueError as exc:
        if type(exc) is ValueError and str(exc).startswith(("Usa ", "Revisa ", "El ", "Pega ")):
            raise
        raise ValueError("No se pudo leer la tabla. Comprueba formato, tipos y encabezados.") from None
    except Exception:
        raise ValueError("No se pudo abrir la tabla. Revisa el CSV UTF-8 o la primera hoja del XLSX.") from None
    return MimicFile(token=uuid4().hex, name=name, columns={k:str(v) for k,v in frame.schema.items()},
                     rows=frame.height, size=len(data), digest=hashlib.sha256(data).hexdigest(), parquet=data)


def _info(row):
    return {"execution_id":0, "node_key":row.token, "workflow_id":0, "node":row.name,
            "workflow":"Archivos privados", "rows":row.rows, "schema":row.columns}


def upload(db, owner, files):
    access(db, owner)
    if not 1 <= len(files) <= 5:
        raise ValueError("Adjunta de uno a cinco archivos por vez.")
    records = [_convert((f.filename or "").replace("\\", "/").split("/")[-1], f.file.read(LIMIT + 1)) for f in files]
    db.execute(update(User).where(User.id == owner).values(id=User.id))
    access(db, owner)
    count, size = db.execute(select(func.count(), func.sum(MimicFile.size)).where(MimicFile.owner_id == owner)).one()
    if count + len(records) > 80 or (size or 0) + sum(r.size for r in records) > 128 * 1024**2:
        raise ValueError("El espacio privado admite hasta 80 archivos o 128 MiB. Retira los que ya no uses.")
    for record in records:
        record.owner_id = owner
    db.add_all(records)
    result = [_info(record) for record in records]
    db.commit()
    return result


def sources(db, owner):
    access(db, owner)
    files = db.scalars(select(MimicFile).where(MimicFile.owner_id == owner).order_by(MimicFile.created_at.desc()))
    return [_info(r) for r in files] + list_sources(db, owner)


def remove(db, owner, token):
    access(db, owner)
    removed = db.execute(delete(MimicFile).where(MimicFile.owner_id == owner, MimicFile.token == token))
    db.commit()
    return bool(removed.rowcount)


@dataclass
class PrivateTable:
    identity: dict
    frame: object


class Sources(Snapshot):
    def __init__(self, db, owner_id, destination=None, *, metadata_only=False):
        super().__init__(db, owner_id, destination, metadata_only=metadata_only)
        self.files = {}
        self.bytes = 0

    def read(self, ref, *, example=True, latest=None):
        import polars as pl
        if ref.execution_id:
            key = Reference(**ref.model_dump())
            loaded = len(self.loaded)
            source = super().read(key, example=example, latest=latest)
            fresh = len(self.loaded) > loaded
        else:
            if latest:
                raise ValueError("Las actualizaciones automáticas requieren publicaciones de Dagflow.")
            fresh = ref.node_key not in self.files
            if fresh:
                row = self.db.scalar(select(MimicFile).where(MimicFile.token == ref.node_key,
                                     MimicFile.owner_id == self.owner_id).execution_options(populate_existing=True))
                if not row:
                    raise ValueError("Falta un archivo privado. Elige otra entrada y valida una nueva versión.")
                identity = {"workflow_id":0, "node_key":row.token, "execution_id":0,
                            "schema":row.columns, "sha256":row.digest}
                frame = None
                if not self.metadata_only:
                    if hashlib.sha256(row.parquet).hexdigest() != row.digest:
                        raise ValueError("Cambió un archivo privado.")
                    frame = pl.read_parquet(BytesIO(row.parquet))
                self.files[ref.node_key] = PrivateTable(identity, frame)
            source = self.files[ref.node_key]
        if source.frame is not None:
            if example and (source.frame.height > 5000 or source.frame.width > 32 or source.frame.estimated_size() > LIMIT):
                raise ValueError("Cada tabla de ejemplo admite 5.000 filas, 32 columnas y 16 MiB.")
            if fresh:
                self.bytes += source.frame.estimated_size()
                if self.bytes > 384 * 1024**2:
                    raise ValueError("La solicitud supera 384 MiB en memoria. Reduce las tablas.")
        return source

    def ensure_latest(self, ref, item):
        # Verify that the already-read publication is still the latest without
        # materializing it a second time. check() repeats resolution before commit.
        key = Reference(**ref.model_dump())
        row, path = self._resolve(key, item.identity)
        if path != item.path or row.execution_id != key.execution_id:
            raise ValueError("Elige las publicaciones actuales y repite la validación.")
        self.loaded[key, item.identity["workflow_id"]] = item

    def check(self):
        super().check()
        if self.files:
            hashes = dict(self.db.execute(select(MimicFile.token, MimicFile.digest).where(
                MimicFile.owner_id == self.owner_id, MimicFile.token.in_(list(self.files)))).all())
            if hashes != {k:v.identity["sha256"] for k,v in self.files.items()}:
                raise ValueError("Un archivo cambió durante la operación. Vuelve a validar.")
        access(self.db, self.owner_id)
