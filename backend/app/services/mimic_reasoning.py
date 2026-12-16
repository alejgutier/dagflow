"""Spanish intent constraints, private reranking and diagnostics for Mimic R2."""
from __future__ import annotations

from collections import Counter
import re
import unicodedata

from sqlalchemy import select

from ..models.mimic import MimicPreference
from .semantic_plans import _digest


# Longer phrases consume their matches before simpler operations ("suma acumulada").
_INTENTS = (
    ("running_mean", "promedio acumulado", r"(?:promedio|media) acumulad[oa]|running mean"),
    ("running_sum", "suma acumulada", r"(?:suma |total |saldo )?acumulad[oa]s?|acumula(?:r)?|running sum"),
    ("temporal", "cruce por vigencia", r"cru(?:ce|za|zar) temporal|vigente (?:al|a la)|as[ -]?of"),
    ("latest", "registro más reciente", r"mas recientes?|mas nuevos?|ultim[oa]s? (?:registros?|fechas?|versiones?)|latest"),
    ("earliest", "registro más antiguo", r"mas antigu[oa]s?|primer(?:a)? (?:registro|fecha)|earliest"),
    ("inner", "solo coincidencias", r"(?:solo|unicamente) (?:las |los )?(?:(?:filas|registros) con )?coincidencias|inner join"),
    ("left", "conservar sin coincidencia", r"(?:conserva|incluye) (?:las )?(?:filas )?sin coincidencia|left join"),
    ("stack", "apilar fuentes", r"apil(?:a|ar)|une (?:las |los )?(?:filas|archivos|tablas)|concatena(?:r)?|union all"),
    ("join", "cruzar tablas", r"cru(?:za|zar|ce|ces)|join"),
    ("lag", "valor anterior", r"valor anterior|periodo anterior|rezago|lag"),
    ("lead", "valor siguiente", r"valor siguiente|siguiente periodo|lead"),
    ("rank", "posición", r"ranking|rango ordinal|rank|posicion"),
    ("pivot", "pivote", r"pivota(?:r)?|pivote|pivot|filas a columnas"),
    ("condition", "condición por tramos", r"tramos?|intervalos?|condicional|segmenta(?:r)?|clasifica(?:r)?"),
    ("weekday", "día de la semana", r"dia de la semana"),
    ("fill_zero", "rellenar nulos", r"(?:rellena|reemplaza|sustituye)(?:r)? (?:los )?nulos (?:por|con) (?:cero|0)"),
    ("year", "extraer año", r"(?:extrae|obten|calcula) (?:el )?ano"),
    ("month", "extraer mes", r"(?:extrae|obten|calcula) (?:el )?mes"),
    ("day", "extraer día", r"(?:extrae|obten|calcula) (?:el )?dia"),
    ("quarter", "trimestre", r"trimestre"),
    ("discount", "descuento", r"descuent[oa]|descontar"),
    ("sum", "sumar", r"sum(?:a|ar|atoria|ando)|totaliza(?:r)?|sum"),
    ("mean", "promediar", r"promedio|promedia(?:r)?|media|average|mean"),
    ("max", "máximo", r"maximo|max"),
    ("min", "mínimo", r"minimo|min"),
    ("multiply", "multiplicar", r"multiplica(?:r)?|multiplicacion"),
    ("subtract", "restar", r"resta(?:r)?|diferencia"),
    ("divide", "dividir", r"divide|dividir|cociente"),
    ("count", "contar", r"cuenta|contar|conteo|recuento|count"),
    ("upper", "mayúsculas", r"mayusculas?"),
    ("lower", "minúsculas", r"minusculas?"),
    ("trim", "quitar espacios", r"(?:quita|elimina|retira)(?:r)? (?:los )?espacios"),
    ("filter", "filtrar", r"filtra(?:r)?|filtro"),
    ("deduplicate", "deduplicar", r"(?:quita|elimina|excluye)(?:r)? (?:los )?duplicados|sin duplicados"),
)


def _plain(text):
    return "".join(c for c in unicodedata.normalize("NFKD", text.lower()) if not unicodedata.combining(c))


def interpret(text):
    remainder = _plain(text)
    tags, recognized = set(), []
    if re.search(r"\b(?:no|evita|nunca)\b", remainder):
        raise ValueError("Expresa la regla en positivo para evitar invertir la instrucción.")
    for tag, label, pattern in _INTENTS:
        remainder, matches = re.subn(r"\b(?:" + pattern + r")\b", " ", remainder)
        if matches:
            tags.add(tag)
            recognized.append(label)
    if {"latest", "earliest"} <= tags or {"inner", "left"} <= tags:
        raise ValueError("Hay instrucciones opuestas. Elige una regla a la vez.")
    if text.strip() and not tags:
        raise ValueError("No pude identificar la operación. Prueba «suma por grupo» o «conserva el registro más reciente».")
    if {"latest", "earliest"} & tags:
        tags.discard("deduplicate")
    return frozenset(tags), recognized


def consistent(tags, candidate, text):
    applied = set(candidate["tags"])
    if "count_rows" in applied:
        applied.add("count")
    if "rank_desc" in applied:
        applied.add("rank")
    if "add" in applied:
        applied.add("sum")
    if not tags <= applied:
        return False
    # An explicit "por <field>" must match the key, not just a similar operation.
    operation = candidate["recipe"]["transform"]
    fields = operation.get("recipe", {}).get("group_by", [])
    if operation.get("kind") == "select_row":
        fields = [operation["key"]]
    elif operation.get("kind") == "pivot":
        fields = [operation["index"]]
    elif operation.get("kind") == "transform":
        fields = [o["partition"] for o in operation["outputs"] if "partition" in o]
    if not fields:
        return True
    phrase = _plain(text)
    known = {c for schema in candidate["recipe"]["combine"].get("schemas", []) for c in schema}
    specified = {name for name in known if re.search(r"\bpor\s+(?:cada\s+)?[«\x60\x22]?" +
                                                    re.escape(_plain(name)) + r"\b", phrase)}
    return specified <= set(fields)


def signature(examples):
    inputs, expected = examples[0]
    return _digest([{k:str(v) for k,v in f.schema.items()} for f in [*inputs, expected]])


def preference(db, owner, context):
    choices = db.scalars(select(MimicPreference.choice).where(
        MimicPreference.owner_id == owner, MimicPreference.context == context)
        .order_by(MimicPreference.plan_id.desc()).limit(40)).all()
    scores = Counter()
    for index, choice in enumerate(choices):
        scores[choice] += 0.7 ** index
    return scores


def diagnostics(examples):
    messages = []
    for i, (frames, expected) in enumerate(examples, 1):
        if any(f.null_count().sum_horizontal().item() for f in frames):
            messages.append(f"Ejemplo {i}. Hay nulos en las entradas. Revisa cómo deben intervenir en los cálculos.")
        if expected.is_duplicated().any():
            messages.append(f"Ejemplo {i}. El resultado repite filas. Se validará cada repetición.")
    return messages


def challenge(candidates, example, execute):
    """Find a discriminating perturbation without returning a single source cell."""
    if len(candidates) < 2:
        return None
    import polars as pl
    frames, _ = example
    primary = frames[0]
    if primary.height > 5000:
        return None
    tests = [(0, pl.concat([primary, primary.head(1)]), "Si se repite la primera fila, ¿cuántas filas deben quedar?")]
    if len(frames) > 1:
        tests.append((1, frames[1].head(0), "Si la segunda fuente llega vacía, ¿cuántas filas deben quedar?"))
    for index, changed, question in tests:
        inputs = list(frames)
        inputs[index] = changed
        answers = []
        for candidate in candidates:
            try:
                out = execute(inputs, candidate["recipe"])
                answers.append(str(out.height))
            except (ValueError, pl.exceptions.PolarsError, ArithmeticError):
                answers.append("Detener la ejecución")
        if len(set(answers)) > 1:
            return {"question":question, "answers":answers}
    return None


def risk_notes(tags, application):
    notes = []
    if "pivot" in tags:
        notes.append("Comprueba qué debe suceder si aparece una categoría nueva en el pivote.")
    if {"bins", "condition"} & tags:
        notes.append("Incluye valores a ambos lados de cada corte. Los límites provienen de los ejemplos.")
    if {"latest", "earliest", "running_sum", "lag", "lead", "rank", "first", "last", "running_mean"} & tags:
        notes.append("Prueba dos registros de la misma entidad con igual fecha y distinto valor.")
    if {"join", "temporal"} & tags:
        notes.append("Reserva una clave sin coincidencia y otra con varias fechas para comprobar el cruce.")
    if "filter" in tags and application.height == 0:
        notes.append("El filtro elimina todas las filas de aplicación. Revisa los valores actuales.")
    if "divide" in tags:
        notes.append("Prueba denominadores iguales a cero o nulos.")
    if "sum" in tags and "group_by" in tags:
        notes.append("Prueba varios importes distintos de cero en cada grupo para descartar máximo o último valor.")
    return notes
