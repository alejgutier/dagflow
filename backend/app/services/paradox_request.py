"""Closed, local experiment language. A sentence can add variants, never code."""
from __future__ import annotations

from datetime import date
import re
import unicodedata
from itertools import product
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .mimic_sources import Reference
from .mimic_synthesis import _name
from .semantic_plans import _digest


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Exclusion(Strict):
    column: str = Field(min_length=1, max_length=255)
    value: str = Field(min_length=1, max_length=120)


class Variant(Strict):
    id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,32}$")
    days: int = Field(ge=0, le=3650)
    impute: Literal["keep", "median", "zero", "drop"]
    lag: int = Field(ge=0, le=365)
    exclude: Optional[Exclusion] = None


def _day(value):
    try:
        day = date.fromisoformat(value)
    except ValueError:
        raise ValueError("Escribe el corte en formato AAAA-MM-DD.") from None
    if not 1900 <= day.year <= 2200 or day.isoformat() != value:
        raise ValueError("Elige un corte de 1900 a 2200 en formato AAAA-MM-DD.")
    return value


def _key(variant):
    return _digest({k:v for k,v in variant.items() if k != "id" and v is not None})


class Config(Strict):
    date: str
    available: Optional[str] = None
    value: str
    target: Optional[str] = None
    cutoff: str
    periods: int = Field(default=1, ge=1, le=6)
    scenarios: list[Variant] = Field(min_length=1, max_length=6)
    auto: bool = False
    min_rows: int = Field(default=1, ge=1, le=100000)
    max_null_pct: float = Field(default=100, ge=0, le=100)
    min_auc: Optional[float] = Field(default=None, ge=0, le=1)
    max_bytes: Optional[int] = Field(default=None, gt=0, le=2147483647)

    _date = field_validator("cutoff")(_day)

    @model_validator(mode="after")
    def guard(self):
        roles = [k for k in (self.date, self.available, self.value, self.target) if k is not None]
        if len(set(roles)) != len(roles) or not all(map(_name, roles)):
            raise ValueError("Elige columnas distintas para las fechas, el valor y la etiqueta.")
        if self.min_auc is not None and self.target is None:
            raise ValueError("El umbral de AUC requiere una etiqueta binaria.")
        if self.scenarios[0] != Variant(id="original", days=0, impute="keep", lag=0):
            raise ValueError("El primer escenario debe conservar el histórico disponible sin cambios.")
        ids, variants = set(), set()
        for item in self.scenarios:
            name = item.id.lower()
            if name.startswith(("auto_", "idea_")) or name in ids:
                raise ValueError("Usa identificadores diferentes sin el prefijo auto_ o idea_.")
            if item.exclude and (item.exclude.column in roles or not _name(item.exclude.column)):
                raise ValueError("Elige una columna de población distinta de las columnas del análisis.")
            key = _key(item.model_dump())
            if key in variants:
                raise ValueError("Hay escenarios repetidos. Modifica al menos un parámetro.")
            variants.add(key)
            ids.add(name)
        return self


class Experiment(Strict):
    source: Reference
    config: Config
    instruction: str = Field(default="", max_length=500)


class Choice(Experiment):
    selected: str = Field(pattern=r"^[A-Za-z0-9_-]{1,32}$")
    fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")


class Pin(Choice):
    name: str = Field(min_length=1, max_length=160)


class Regression(Strict):
    source: Reference
    cutoff: str

    _date = field_validator("cutoff")(_day)


class Generate(Strict):
    fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    impact_fingerprint: Optional[str] = Field(default=None, pattern=r"^[a-f0-9]{64}$")


def _plain(text):
    return "".join(ch for ch in unicodedata.normalize("NFKD", text.casefold()) if not unicodedata.combining(ch))


def expand(config, instruction):
    """Return a private compiled copy. Always expose interpreted choices in the report."""
    result = config.model_dump()
    options = [s.model_dump(exclude_none=True) for s in config.scenarios]
    result["scenarios"] = options
    if not instruction.strip():
        return result
    match = re.search(r"""\b(?:excluye|excluir|excepto|excluyendo)\s+(\w+)\s*=\s*(['"])([^'"\n]{1,120})\2""",
                      instruction, re.IGNORECASE)
    excluded = None
    if match:
        excluded = {"column":match[1], "value":match[3]}
        if excluded["column"] in (config.date, config.available, config.target, config.value):
            raise ValueError("La exclusión requiere una columna de población independiente.")
        instruction = instruction[:match.start()] + " " + instruction[match.end():]
    phrase = " ".join(_plain(instruction).split())
    # Compact lists are allowed when they cannot be mistaken for a decimal day.
    if re.search(r"\d,\d\b", phrase):
        raise ValueError("Separa las ventanas con «y» o deja un espacio después de la coma.")

    if re.search(r"\b(?:no|nunca|evita|exclu\w*|excepto|sin|menos)\b|[-+]\s*\d|[<>;=]|\d\.\d", phrase):
        raise ValueError("Usa cantidades enteras positivas. Para excluir indica «excluye segmento = 'prueba'».")
    delays = re.findall(r"\b(?:retraso|demora|retardo|retrasar|tarde)\s+(?:de\s+)?(\d+)\s+dias?\b", phrase)
    if len(delays) > 1 or (delays and int(delays[0]) > 365):
        raise ValueError("Indica un solo retraso de hasta 365 días.")
    phrase = re.sub(r"\b(?:retraso|demora|retardo|retrasar|tarde)\s+(?:de\s+)?\d+\s+dias?\b", " ", phrase)
    if re.search(r"\b(?:retraso|demora|retardo|retrasar|tarde)\b", phrase):
        raise ValueError("Indica el retraso como «retraso de 2 días».")
    window_pattern = r"\b(\d+(?:\s*(?:,|y|o|e)\s*\d+)*)\s+dias?\b"
    groups = re.findall(window_pattern, phrase)
    if len(groups) > 1:
        raise ValueError("Agrupa las ventanas, por ejemplo «30 y 60 días», o separa las reglas manualmente.")
    phrase = re.sub(window_pattern, " ", phrase)
    windows = list(dict.fromkeys(int(n) for group in groups for n in re.findall(r"\d+", group)))
    if any(n > 3650 or n < 1 for n in windows):
        raise ValueError("Las ventanas admiten de 1 a 3.650 días.")
    modes = []
    for code, words in (
        ("median", r"mediana"), ("zero", r"cero|0"), ("drop", r"(?:elimina|descarta|quita)(?:r)? (?:los )?nulos"),
        ("keep", r"(?:conserva|mantiene|mantener)(?:r)? (?:los )?nulos")):
        phrase, count = re.subn(r"\b(?:" + words + r")\b", " ", phrase)
        if count:
            modes.append(code)
    # Refuse partial interpretations, e.g. "30 días y 4 horas" or an unrecognised
    # aggregation paired with a valid window. Never silently discard a condition.
    filler = {"a", "y", "e", "o", "u", "con", "en", "de", "del", "para", "por", "el", "la", "los", "las",
              "una", "un", "quiero", "que", "si", "pasaria", "hubiera", "usado", "uso", "usar", "usa",
              "ultimos", "ultimas", "ventana", "ventanas", "prueba", "probar", "pruebas", "evalua", "evaluar",
              "compara", "comparar", "simula", "simular", "imputa", "imputar", "imputando", "imputacion",
              "rellena", "rellenar", "reemplaza", "reemplazar", "nulos", "valores", "faltantes", "datos"}
    if re.search(r"[^a-z\s.,¿?¡!]", phrase) or set(re.findall("[a-z]+", phrase)) - filler:
        raise ValueError("No pude interpretar toda la instrucción. Usa ventanas en días, nulos, retraso o exclusión.")
    if not modes and re.search(r"\b(?:imput\w*|rellen\w*|reemplaz\w*|nulos|faltantes)\b", phrase):
        raise ValueError("Especifica cómo tratar los nulos, por ejemplo «con mediana».")
    if not (windows or modes or delays or excluded):
        raise ValueError("Prueba «ventanas de 30 y 90 días con mediana y retraso de 2 días».")
    seen = {_key(v) for v in options}
    for days, mode in product(windows or [0], modes or ["keep"]):
        option = {"days":days, "lag":int(delays[0]) if delays else 0, "impute":mode}
        if excluded:
            option["exclude"] = excluded
        if _key(option) in seen:
            continue
        if len(options) - len(config.scenarios) >= 6:
            raise ValueError("Reduce la instrucción a seis combinaciones de ventana e imputación.")
        seen.add(_key(option))
        options.append({"id":f"idea_{len(options) - len(config.scenarios) + 1}", **option})
    if len(options) == len(config.scenarios):
        raise ValueError("La instrucción solo repite los escenarios existentes.")
    return result
