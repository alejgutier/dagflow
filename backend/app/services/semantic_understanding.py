"""Semantic 6. Local retrieval over the current owner's definitions and schemas.

No global index, embeddings of private records, or generated column identifiers.
Approximate goal matches are choices for review, never automatic label bindings.
"""
from __future__ import annotations

from collections import defaultdict
import re

from .semantic_advisor import (_ENTITIES, _entity, _metadata, _periods, _plain, _ref,
                               _role, _terms, _TIME, _WORDS, entity_key)
from .semantic_embeddings import _PRIVATE, _STOP, interpret
from .semantic_objectives import _outcomes, restricted_predictor


_MAX_DOCUMENTS = 512
_FILLER = _STOP | set(("como cual cuales cuantos cuantas donde cuando cuanto voy va van hay habra "
                       "puede pueden podrian sucedera ocurrira tener tendran riesgo probabilidad "
                       "necesito conocer deseo evaluar busco encontrar generar dias semanas sin "
                       "ultimos ultimas siguientes anteriores previos proxima siguiente proximas proximo "
                       "utilizar usando incluyendo variables historial historico datos informacion "
                       "the who what when how likely would want need happen have past last previous weeks "
                       "day tomorrow week period model using features historical data risk of").split())
_REQUEST = re.compile(
    r"\b(?:usando|utilizando|considerando|incluyendo|con base en|a partir de|teniendo en cuenta|"
    r"variables|predictores|features|(?<!stop )using|including|based on|with the help of)\b")
_DENY = re.compile(r"\b(?:no (?:quiero |debes |se debe )?(?:predecir|predigas|modelar|modeles|estimar|pronosticar|anticipar)"
                   r"|(?:do not|don t|not) (?:want to )?(?:predict|estimate|forecast|model))\b")
_OMIT = re.compile(r"\b(?:sin(?: usar| utilizar| considerar| incluir| emplear| tener en cuenta)?|excepto|excluir|excluye|excluyendo|omite|omitir|"
                   r"no (?:quiero |debes |se debe )?(?:usar|utilizar|incluir|uses|incluyas|utilices)|"
                   r"excluding|exclude|except|without(?: using)?|(?:do not|don t|not) (?:want to )?(?:use|include))\b")
_NUMBERS = dict(zip("uno dos tres cuatro cinco seis siete ocho nueve diez".split(), range(1, 11)))
_NUMBERS.update(zip("one two three four five six seven eight nine ten".split(), range(1, 11)))
_NUMBERS.update(un=1, una=1)


def _text(value):
    """Words for the local index. Preserve exact identifiers separately."""
    parts = []
    for token in _plain(value).split():
        if len(token) <= 1 or token in _FILLER or token.isdigit():
            continue
        if token in _WORDS:
            token = _plain(_WORDS[token])
        elif len(token) >= 5:
            token = token.removesuffix("s")
        parts.append(token)
    return " ".join(parts)


def _contains(text, item):
    return bool(item) and f" {item} " in f" {text} "


def _intervals(text):
    unit = r"(?:dias?|days?|d|semanas?|weeks?)"
    text = re.sub(rf"\b({'|'.join(_NUMBERS)}) (?={unit}\b)", lambda m: str(_NUMBERS[m[1]]), text)
    text = re.sub(rf"\b(\d+) (y|o|and|or|a|to) (\d+) ({unit})\b", r"\1 \4 \2 \3 \4", text)
    head, *request = _REQUEST.split(text, maxsplit=1)
    future, past = set(), set()
    for history, clause in enumerate([head, *request]):
        previous, offset = "", 0
        for match, (days, kind) in zip(_TIME.finditer(clause), _periods(clause)):
            prefix = clause[offset:match.start()]
            if kind == "unspecified" and previous and prefix.strip() in ("y", "o", "and", "or", "a", "to"):
                kind = previous
            if kind == "future" or (kind == "unspecified" and not history):
                future.add(days)
            else:
                past.add(days)
            previous = kind
            offset = match.end()
    horizon = next(iter(future)) if len(future) == 1 else 0
    return horizon if 1 <= horizon <= 3650 else None, sorted(x for x in past if 1 <= x <= 3650)


def _clauses(question):
    text = _plain(re.sub("[,;]", " separador ", question))
    # "Se quedarán sin existencias" describes an outcome. "Sin usar saldo" excludes a predictor.
    text = re.sub(r"\b(qued\w*|termin\w*|lleg\w*) sin (?!usar |utilizar |incluir |considerar )", r"\1 sincondicion ", text)
    parts = _OMIT.split(text)
    keep, excluded = [parts[0]], []
    for part in parts[1:]:
        pieces = re.split(r"\b(?=usando |utilizando |incluyendo |using |con base en |predecir |predict |"
                          r"en los proximos |en las proximas |in the next )", part, maxsplit=1)
        for item in re.split(r"\b(?:separador|y|o|ni|and|or|nor)\b", pieces[0]):
            cleaned = " ".join(w for w in _TIME.sub("", item).split() if w not in {"los", "las", "el", "la", "the"})
            if cleaned:
                excluded.append(cleaned[:160])
        keep.extend(pieces[1:])
    clean = " ".join(keep).replace("sincondicion", "sin").replace("separador", " ")
    head, *request = _REQUEST.split(_plain(clean), maxsplit=1)
    return head.strip(), request[0].strip() if request else "", list(dict.fromkeys(excluded))


def _similarities(query, documents):
    """Sparse word and subword cosines plus a small, request-local latent semantic space."""
    import numpy as np
    from sklearn.decomposition import TruncatedSVD
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.preprocessing import normalize

    if not query or not documents or not any(documents):
        return [0.0] * len(documents), False
    corpus = [*documents, query]
    words = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, max_features=12000).fit_transform(corpus)
    chars = TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), max_features=18000).fit_transform(corpus)
    def cosine(matrix):
        return (matrix[:-1] @ matrix[-1].T).toarray().ravel()
    scores = 0.58 * cosine(words) + 0.42 * cosine(chars)
    components = min(16, len(documents) // 3, words.shape[1] - 1)
    if components >= 2 and len(set(documents)) >= 6:
        model = TruncatedSVD(n_components=components, n_iter=4, random_state=42)
        vectors = normalize(model.fit_transform(words))
        scores = 0.85 * scores + 0.15 * np.maximum(0.0, vectors[:-1] @ vectors[-1])
        return scores.tolist(), True
    return scores.tolist(), False


def _local_metadata(sources, terms):
    """An unbound business term cannot acquire an execution by a textual coincidence."""
    bindings = defaultdict(dict)
    for item in terms:
        if item.get("bound") and item.get("workflow_id") and item.get("source") and item.get("column"):
            bindings[item["workflow_id"], item["source"]][item["column"]] = item
    for source in sources:
        if source.get("execution_id", 0) <= 0 or source.get("impala"):
            continue
        notes = source.get("metadata", {}).copy()
        for field, term in bindings.get((source.get("workflow_id"), source["node_key"]), {}).items():
            if field not in source["schema"]:
                continue
            note = notes.get(field, {})
            role = _role(field, note)
            if term.get("role") == "exclude" or role == "exclude":
                notes[field] = {"role": "exclude"}
            elif not role or not term.get("role") or role == term["role"]:
                notes[field] = {**term, **note, "role": role or term.get("role", "")}
        yield {**source, "metadata": notes}


def _definitions(terms, sources):
    """Catalog text can supply context. Stale bindings, controls and exclusions cannot."""
    physical = {(s.get("workflow_id"), s["node_key"]): s for s in sources}
    for term in terms:
        column = term.get("column", "")
        if term.get("bound"):
            source = physical.get((term.get("workflow_id"), term.get("source")))
            if not source or column not in source["schema"]:
                continue
            current = _metadata(source, column)
            if current.get("concept") != term["concept"] or current.get("role") == "exclude":
                continue
            term = {**term, **current}
        role = term.get("role", "")
        if role in ("target", "event_at"):
            yield term
        elif role in ("", "feature") and not restricted_predictor(column or term["concept"], term, "", ""):
            yield term


def _neighbors(terms):
    """A single explicit concept edge adds context, never authority to join two sources."""
    groups, links = defaultdict(list), defaultdict(set)
    for item in terms:
        groups[_plain(item["concept"])].append(item)
    index = {key: entries[0] for key, entries in groups.items() if key and len(entries) == 1}
    for key, item in index.items():
        for name in item.get("related", []):
            other = _plain(name)
            if other != key and other in index:
                links[key].add(other)
                links[other].add(key)
    return index, links


def _profiles(terms, sources):
    """Only explicit associations connect a business outcome to catalog predictors."""
    goals, aliases = {}, defaultdict(set)
    def add(name, item, label):
        key = _plain(name)
        if not key or set(key.split()) & _PRIVATE:
            return
        group = goals.setdefault(key, {"name": name, "labels": set(), "context": set(), "entities": set(),
                                      "seeds": set(), "related": {}})
        group["seeds"].add(_plain(item["concept"]))
        aliases[key].add(key)
        if label:
            for alias in [item.get("concept", ""), *item.get("aliases", [])]:
                if alias:
                    aliases[_plain(alias)].add(key)
                    group["labels"].add(alias)
        if item.get("description"):
            group["labels" if label else "context"].add(item["description"])
        if not label and item.get("concept"):
            group["context"].add(item["concept"])
        return group

    definitions = list(_definitions(terms, sources))
    index, links = _neighbors(definitions)
    for term in definitions:
        label = term.get("role") in ("target", "event_at")
        if label and term.get("concept"):
            add(term["concept"], term, True)
        for name in term.get("objectives", []):
            add(name, term, label)
    entities = defaultdict(set)
    for source in sources:
        labels, names = [], set()
        for column in source["schema"]:
            note = _metadata(source, column)
            role = _role(column, note)
            if role == "entity":
                name = _entity(source, column)
                if name:
                    names.add(name)
                    for alias in [name, note.get("concept", ""), *note.get("aliases", [])]:
                        if alias:
                            word = _plain(alias)
                            entities[word].add(name)
                            if word and " " not in word and not word.endswith("s"):
                                entities[word + "s"].add(name)
            elif role in ("target", "event_at") and note.get("concept"):
                labels.append(note)
        for term in labels:
            group = add(term["concept"], term, True)
            if group:
                group["entities"].update(names)
    for key, group in goals.items():
        for anchor in sorted(group["seeds"]):
            for related in sorted(links.get(anchor, ())):
                neighbor = index[related]
                scopes = {_plain(v) for v in neighbor.get("objectives", [])}
                if neighbor.get("role") not in ("", "feature") or (scopes and key not in scopes):
                    continue
                group["related"][related] = index[anchor]["concept"]
                group["context"].add(neighbor["concept"])
    return goals, aliases, entities


def _direct(text, phrases):
    hits = {alias for alias in phrases if _contains(text, alias)}
    longest = {alias for alias in hits if not any(alias != other and _contains(other, alias) for other in hits)}
    return {key: phrase for phrase in sorted(longest) for key in sorted(phrases[phrase])}


def _rank_goals(head, goals, aliases):
    exact = _direct(head, aliases)
    hits = []
    remainder = f" {head} "
    for key, alias in sorted(exact.items()):
        remainder = remainder.replace(f" {alias} ", " ")
        reason = "El concepto coincide con la pregunta." if alias == key else f"Coincide con el alias «{alias}» del catálogo."
        hits.append({"name": goals[key]["name"], "score": 1.0, "reason": reason})
    builtin = _outcomes(remainder)
    if not hits:
        encoded = interpret(head, [])
        if encoded["objective"]:
            builtin.add(encoded["objective"])
    for name in sorted(builtin):
        if _plain(name) not in exact:
            hits.append({"name": name, "score": 1.0 if _outcomes(remainder) == {name} else 0.85,
                         "reason": "Coincide con una familia de objetivos del modelo local."})
    if hits:
        return hits[:5], True, False, len(hits) > 5

    query = _text(head)
    words = set(query.split())
    candidates = []
    for key, goal in sorted(goals.items()):
        doc = _text(key + " " + " ".join(sorted(goal["labels"]))[:2000])
        context = _text(" ".join(sorted(goal["context"]))[:1600])
        shared = words & set(doc.split())
        indirect = words & set(context.split())
        if shared or indirect or any(len(w) > 4 and w[:5] in doc for w in words):
            candidates.append((len(shared) + len(indirect) / 2, key, doc, context, shared, indirect))
    candidates.sort(key=lambda item: (-item[0], item[1]))
    partial = len(candidates) > _MAX_DOCUMENTS
    candidates = candidates[:_MAX_DOCUMENTS]
    scores, latent = _similarities(query, [row[i] for row in candidates for i in (2, 3)])
    for i, (_, key, _, _, shared, indirect) in enumerate(candidates):
        direct = .7 * scores[2 * i] + .3 * len(shared) / max(1, len(words))
        associated = .35 * scores[2 * i + 1] + .15 * len(indirect) / max(1, len(words))
        score = max(direct, associated)
        if score < 0.12 or (not shared and not indirect and score < 0.27):
            continue
        evidence = ", ".join(sorted(shared or indirect)[:4])
        reason = (f"Concepto y definiciones relacionadas comparten «{evidence}» con la pregunta."
                  if evidence else "La redacción se parece a la de una definición del catálogo.")
        hits.append({"name": goals[key]["name"], "score": round(min(score, 0.99), 4), "reason": reason})
    hits.sort(key=lambda item: (-item["score"], item["name"]))
    if hits:
        hits = [h for h in hits if h["score"] >= hits[0]["score"] * 0.55]
    return hits[:5], False, latent, partial or len(hits) > 5


def _rank_features(head, request, exclusions, goal, profile, sources, aliases, entity):
    key = _plain(goal)
    labels = " ".join(sorted(profile.get("labels", [])))[:1600]
    context = " ".join(sorted(profile.get("context", [])))[:1800]
    query = _text(f"{request} {request} {head} {labels} {context}")
    words = set(query.split())
    denied = [set(_text(x).split()) for x in exclusions]
    choices = []
    for source in sources:
        schema = source["schema"]
        domains = {_entity(source, c) for c in schema if _role(c, _metadata(source, c)) == "entity"} - {""}
        if entity and domains and entity not in domains:
            continue
        if any(_role(c, _metadata(source, c)) in ("target", "event_at", "event_type") for c in schema):
            continue
        for column, dtype in schema.items():
            note = _metadata(source, column)
            if (not dtype.startswith(("Int", "UInt", "Float", "Decimal", "String", "Boolean"))
                    or _role(column, note) not in ("", "feature") or _role(column, {})):
                continue
            goals = {_plain(name) for name in note.get("objectives", [])}
            if goals and key not in goals:
                continue
            concept = note.get("concept") or column
            names = {_plain(name) for name in [column, concept, *note.get("aliases", [])] if name}
            if any(n in aliases or _contains(n, key) or _outcomes(n) for n in names):
                continue
            doc = _text(" ".join(sorted(names)) + " " + (note.get("description") or ""))[:1200]
            material = set(doc.split())
            shared = words & material
            linked = key in goals
            related = profile.get("related", {}).get(_plain(concept))
            named = any(_contains(request, name) for name in names)
            if not (named or linked or related or shared):
                continue
            if (any(terms and terms <= material for terms in denied)
                    or any(_contains(name, ex) for name in names for ex in exclusions)
                    or restricted_predictor(column, note, goal, goal)):
                continue
            choices.append((named, linked, len(shared), source, column, concept, doc, shared, related))
    choices.sort(key=lambda c: (-c[0], -c[1], not c[8], -c[2], c[3]["execution_id"], c[3]["node_key"], c[4]))
    partial = len(choices) > _MAX_DOCUMENTS
    choices = choices[:_MAX_DOCUMENTS]
    scores, latent = _similarities(query, [item[6] for item in choices])
    matches = []
    for score, (named, linked, _, source, column, concept, _, shared, related) in zip(scores, choices):
        if named:
            score, reason = 1.0, "La columna o un alias figura en las variables solicitadas."
        elif linked:
            score, reason = 0.86 + 0.12 * score, f"El catálogo vincula «{concept}» con «{goal}»."
        elif related:
            score, reason = 0.76 + 0.09 * score, f"El catálogo relaciona «{concept}» con «{related}». Confirma la granularidad."
        elif score >= 0.14:
            evidence = ", ".join(sorted(shared)[:4])
            reason = f"La pregunta y las definiciones relacionadas comparten «{evidence}» con esta variable."
        else:
            continue
        matches.append({**_ref(source), "column": column, "signal": concept,
                        "score": round(min(score, 1.0), 4), "reason": reason})
    matches.sort(key=lambda item: (-item["score"], item["execution_id"], item["node_key"], item["column"]))
    return matches[:24], latent, partial or len(matches) > 24


def understand(question, sources, terms, *, objective=""):
    """Review local evidence. Selecting a candidate rechecks the current owner's vocabulary."""
    if not question.strip():
        raise ValueError("Describe qué quieres modelar.")
    local = list(_local_metadata(sources, terms))
    head, request, exclusions = _clauses(question)
    days, windows = _intervals(_plain(question))
    goals, aliases, entities = _profiles(terms, local)
    selected = _direct(head, entities)
    for phrase in selected.values():
        head = f" {head} ".replace(f" {phrase} ", " ").strip()
    population = set(selected) | {entity_key(name) for name in _terms(head) & _ENTITIES.keys()}
    denied = bool(_DENY.search(_plain(question)))
    options, exact, latent, partial = ([], False, False, False) if denied else _rank_goals(head, goals, aliases)
    questions, matches = [], []
    if objective:
        if objective not in {item["name"] for item in options}:
            raise ValueError("El objetivo ya no está entre las opciones disponibles. Vuelve a consultar.")
    elif exact and len(options) == 1:
        objective = options[0]["name"]
    elif denied:
        questions.append("Indica el objetivo que sí quieres predecir.")
    elif options:
        questions.append("¿Qué resultado del catálogo quieres predecir? Confirma una opción para revisar sus variables.")
    else:
        questions.append("¿Qué resultado observarás? Añade su definición o un alias al catálogo.")
    profile = goals.get(_plain(objective), {})
    if not population:
        population = profile.get("entities", set())
    entity = next(iter(population)) if len(population) == 1 else ""
    if not entity:
        questions.append("¿Qué representa una fila del dataset? Confirma una única entidad.")
    if not days:
        questions.append("¿A cuántos días del corte quieres predecir el resultado?")
    ambiguous = not objective or len(population) > 1
    if not ambiguous:
        # When choosing between goals, do not use the other descriptions as search terms.
        if len(options) > 1:
            head = _plain(objective)
        matches, extra, clipped = _rank_features(head, request, exclusions, objective, profile, local, aliases, entity)
        latent, partial = latent or extra, partial or clipped
    return {"objective": objective, "objectives": options, "entity": entity, "horizon_days": days,
            "windows": windows, "exclusions": exclusions, "ambiguous": ambiguous, "questions": questions,
            "matches": matches, "truncated": partial, "model": "TF-IDF + LSA" if latent else "TF-IDF"}
