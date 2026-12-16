"""Semantic 4 objective vocabulary, shared by discovery and manual plan checks."""
from .semantic_advisor import _plain, _role, _TIME, _topics, exclusion_for_question
from .semantic_embeddings import _PRIVATE


# Revision 4 adds these outcomes without changing revision 3's vocabulary.
_OUTCOMES = {
    "Avería": {"averia", "averias", "fallo", "falla", "breakdown", "failure"},
    "Recompra": {"recompra", "recompras", "repurchase", "repeat purchase", "segunda compra"},
    "Conversión": {"conversion", "conversiones"},
    "Retraso": {"retraso", "retrasos", "delay"},
    "Rotación laboral": {"rotacion laboral", "renuncia", "resignation", "employee turnover"},
}


def _outcomes(text):
    plain = _plain(text)
    return _topics(plain) | {outcome for outcome, terms in _OUTCOMES.items()
                             if any(f" {term} " in f" {plain} " for term in terms)}


_LABELS = set().union(*_OUTCOMES.values())


def is_outcome(column, meta):
    """Require a separate outcome role for canonical names, including dated aliases."""
    return any(_TIME.sub("", _plain(name)).strip() in _LABELS for name in [column, *meta.get("aliases", [])])


def mark_outcomes(source):
    """Interpret only exact label names. Preserve original metadata for the editor."""
    metadata = source.get("metadata", {})
    additions = {}
    for column in source["schema"]:
        meta = metadata.get(column, {})
        if _role(column, meta) in ("", "feature") and is_outcome(column, meta):
            additions[column] = {**meta, "role": "exclude" if meta.get("role") == "feature" else "target"}
    return {**source, "metadata": {**metadata, **additions}} if additions else source


def restricted_predictor(column, note, target, question):
    # Editing aliases in the local dictionary can leave the original governed
    # concept outside that list. Keep it subject to the same exclusions.
    concept = note.get("concept")
    if concept and concept not in note.get("aliases", []):
        note = {**note, "aliases": [*note.get("aliases", []), concept]}
    names = [column, *note.get("aliases", []), note.get("description", "")]
    return (is_outcome(column, note) or exclusion_for_question(column, note, target, question)
            or any(_PRIVATE.intersection(_plain(name).split()) for name in names if name))
