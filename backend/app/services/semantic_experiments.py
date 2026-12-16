"""Bounded, out-of-time comparisons for the private Semantic 5 pilot.

The unit of validation is a Bogotá day. Refit preprocessing, the full tree
and feature selection using only labels mature before that day. Compare
policies (their selected columns can change between folds), not a winner
selected on the holdout. Only aggregate diagnostics leave this module.
"""
from __future__ import annotations

import math
from statistics import mean, pstdev

from ..config import APP_TIME_ZONE
from .semantic_dataset import _instant, _key
from .semantic_outcomes import _numbers, _prepare_feature, _target


_MAX_DAYS = 3
_MAX_TRAIN = 6000
_MAX_TEST = 2000
_MAX_PREDICTORS = 128
_MAX_WIDTH = 256
_REPEATS = 3
_MIN_TRAIN = 20
_MIN_TEST = 10
_MAX_PAIRS = 24


def _rounded(value):
    # Keep the pinned report insensitive to numerical noise at machine precision.
    return float(format(float(value), ".12g"))


def _calendar(frame, plan):
    import polars as pl

    obs = plan.observations
    schema = frame.collect_schema()
    controls = {obs.entity_column, obs.cutoff_column, obs.observed_through_column, obs.target_column}
    # Derived columns belong to the evaluated dataset, not necessarily to a
    # history. Map names to internal slots to avoid collisions with controls.
    outputs = [name for name in schema if name not in controls]
    slots = {f"v{i}": name for i, name in enumerate(outputs[:_MAX_PREDICTORS])}
    for name in slots.values():
        _key(name)
    data = frame.select(
        pl.col(obs.entity_column).alias("entity"), _instant(pl, schema, obs.cutoff_column).alias("cutoff"),
        pl.col(obs.target_column).alias("target"), *(pl.col(name).alias(slot) for slot, name in slots.items()),
    ).with_columns(pl.col("cutoff").dt.convert_time_zone(APP_TIME_ZONE).dt.date().alias("day"))
    days = (data.group_by("day").len().sort("day")
            .with_columns(pl.col("len").cum_sum().shift(1, fill_value=0).alias("before"))
            .tail(_MAX_DAYS).collect())
    return data, slots, days, len(outputs) > len(slots)


def _samples(data, slots, day, horizon_days):
    import polars as pl

    start = (pl.lit(day).cast(pl.Datetime("ns")).dt.replace_time_zone(APP_TIME_ZONE)
             .dt.convert_time_zone("UTC"))
    maturity = pl.col("cutoff") + pl.duration(days=horizon_days, time_unit="ns")
    eligible = (maturity > pl.col("cutoff")) & (maturity < start)
    order = ["priority", "entity", "cutoff"]

    def sample(mask, limit):
        # Sampling happens after purging. Stable entity/cutoff tie-breakers
        # make results independent of physical file order.
        return (data.filter(mask).with_columns(pl.len().alias("population"),
                pl.struct("entity", "cutoff").hash(seed=42).alias("priority"))
                .bottom_k(limit, by=order).sort(order).select("population", "target", *slots))

    return pl.collect_all([sample(eligible, _MAX_TRAIN), sample(pl.col("day") == day, _MAX_TEST)])


def _encode(train, test, labels):
    """Apply revision 4 preprocessing without using holdout coverage to select inputs."""
    import polars as pl

    numeric = _numbers(train) is not None
    note = ""
    if numeric and test.dtype == pl.String and _numbers(test) is None:
        # A numerical source can start returning unparseable text. Treat these
        # cells as missing rather than choosing a new vocabulary on test data.
        values = test.str.strip_chars().cast(pl.Float64, strict=False)
        test = values.set(~values.is_finite().fill_null(False), None).cast(pl.String)
        note = "La prueba contiene texto no numérico. Se trató como faltante."
    length = len(test)
    if not test.count() and train.count():
        # The shared helper requires at least one observation on each side.
        # Append a training value purely for encoding, discard it before scoring.
        test = pl.concat([test, train.drop_nulls().head(1)])
        note = (note + " Todos los valores de prueba faltan. Se usó la codificación de entrenamiento.").strip()
    x, future, warning = _prepare_feature(train, test, labels)
    return x, future[:length], numeric, note or warning


def _design(training, testing, slots, notices):
    import numpy as np

    matrices, holdouts, groups, numerical = [], [], {}, {}
    width = 0
    for slot, name in slots.items():
        try:
            x, test, numeric, warning = _encode(training[slot], testing[slot], training["target"])
        except ValueError as exc:
            # Only the fixed messages from the shared feature validation reach the report.
            notices[name].add(str(exc))
            continue
        if width + x.shape[1] > _MAX_WIDTH:
            notices[name].add("Se alcanzó el límite de columnas codificadas del diagnóstico.")
            continue
        if warning:
            notices[name].add(warning)
        groups[name] = slice(width, width + x.shape[1])
        width += x.shape[1]
        if numeric:
            numerical[name] = x[:, 0]  # Training values after training-median imputation.
        matrices.append(x.astype(np.float32, copy=False))
        holdouts.append(test.astype(np.float32, copy=False))
    if not groups:
        return None
    return np.column_stack(matrices), np.column_stack(holdouts), groups, numerical


def _correlations(numerical):
    """Pearson correlation of training values only. Include inverse associations."""
    import numpy as np

    names = list(numerical)
    if len(names) < 2:
        return []
    with np.errstate(divide="ignore", invalid="ignore"):
        values = np.corrcoef(np.column_stack(list(numerical.values())), rowvar=False)
    pairs = []
    for i, left in enumerate(names):
        for j in range(i + 1, len(names)):
            corr = _rounded(values[i, j])
            if math.isfinite(corr) and abs(corr) >= 0.95:
                pairs.append({"left": left, "right": names[j], "correlation": corr})
    return sorted(pairs, key=lambda p: (-abs(p["correlation"]), p["left"], p["right"]))


def _shortlists(tree, groups, pairs):
    """Rank original features, summing the contributions of all their encoded columns."""
    weights = tree.feature_importances_
    credit = {name: float(weights[block].sum()) for name, block in groups.items()}
    ranking = sorted(groups, key=lambda name: (-credit[name], name))
    redundant = {frozenset((p["left"], p["right"])) for p in pairs}
    compact = []
    for name in ranking:
        if not any(frozenset((name, selected)) in redundant for selected in compact):
            compact.append(name)
        if len(compact) == 5:
            break
    return {"compact": compact, "single": ranking[:1]}


def _fit(classification, x, labels, cost):
    from sklearn.tree import DecisionTreeClassifier, DecisionTreeRegressor

    kwargs = {"max_depth": 4, "min_samples_leaf": max(2, len(labels) // 100), "random_state": 42}
    model = (DecisionTreeClassifier(class_weight="balanced", **kwargs) if classification
             else DecisionTreeRegressor(**kwargs))
    scale = 1.0 if classification else float(max(abs(labels.min()), abs(labels.max())))
    model.fit(x, labels if classification else labels / scale)
    cost["fits"] += 1
    return model, scale


def _score(model, scale, x, labels, classification):
    import numpy as np

    predicted = model.predict(x)
    if classification:
        # _target guarantees encoded classes 0..k-1 are all present in the test set.
        counts = np.bincount(labels)
        return float((np.bincount(labels[predicted == labels], minlength=len(counts)) / counts).mean())
    with np.errstate(over="ignore"):
        result = float(np.mean(np.abs(labels - predicted * scale)))
    if not math.isfinite(result):
        raise ArithmeticError("non-finite score")
    return result


def _compare(design, classification, labels, future, baseline, cost):
    import numpy as np

    x, test, groups, numerical = design
    cost["peak_matrix_bytes"] = max(cost["peak_matrix_bytes"], x.nbytes + test.nbytes)
    sign = 1 if classification else -1
    pairs = _correlations(numerical)
    model, scale = _fit(classification, x, labels, cost)
    full = _score(model, scale, test, future, classification)
    # Reuse an identical subset instead of fitting another model with permuted
    # column order. This also makes comparisons with one predictor well-defined.
    scores = {frozenset(groups): full}
    policies = {"all": list(groups), **_shortlists(model, groups, pairs)}
    comparisons = {}
    for policy, names in policies.items():
        key = frozenset(names)
        if key not in scores:
            indices = [i for name, block in groups.items() if name in key for i in range(block.start, block.stop)]
            subset, factor = _fit(classification, x[:, indices], labels, cost)
            scores[key] = _score(subset, factor, test[:, indices], future, classification)
        score = scores[key]
        comparisons[policy] = {"outputs": names, "score": score, "gain": (score - baseline) * sign}

    # Permute one original predictor at a time. Its missingness flag or all
    # dummy columns travel together, so a category cannot become two categories.
    rng = np.random.default_rng(42)
    permutations = [rng.permutation(len(test)) for _ in range(_REPEATS)]
    scratch = test.copy()
    importance = {}
    for name, block in groups.items():
        drops = []
        for order in permutations:
            scratch[:, block] = test[order, block]
            changed = _score(model, scale, scratch, future, classification)
            drops.append((full - changed) * sign)
            cost["permutations"] += 1
        scratch[:, block] = test[:, block]
        importance[name] = mean(drops)
    return comparisons, importance, pairs


def _summary(name, results):
    gains = [run["gain"] for run in results]
    return {
        "name": name, "outputs": results[-1]["outputs"], "folds": len(results),
        "score": _rounded(mean(run["score"] for run in results)), "gain": _rounded(mean(gains)),
        "stability": _rounded(pstdev(gains)) if len(gains) > 1 else None,
        "deterioration": _rounded(gains[0] - gains[-1]) if len(gains) > 1 else None,
    }


def experiment(frame, plan, task="auto") -> dict:
    """Compare selection policies on up to three expanding-window temporal folds.

    An incomplete experiment is reported as insufficient, allowing an otherwise
    valid dataset to be published. No rows, category labels or models are stored.
    """
    import polars as pl

    if task == "auto":
        task = getattr(plan, "task", "auto")
    if task not in ("auto", "classification", "regression"):
        raise ValueError("La tarea debe ser clasificación, regresión o automática.")
    result = {
        "status": "insufficient", "reason": "", "task": task, "metric": "", "sampled": False,
        "valid_folds": 0, "folds": [], "combinations": [], "features": [], "redundancy": [], "warnings": [],
        "cost": {"fits": 0, "permutations": 0, "peak_matrix_bytes": 0},
    }
    data, slots, days, clipped = _calendar(frame, plan)
    if not slots or not days.height or days["day"].null_count():
        result["reason"] = "Se requieren variables y fechas de corte válidas para el diagnóstico temporal."
        return result
    if clipped:
        result["warnings"].append(f"El diagnóstico considera las primeras {_MAX_PREDICTORS} variables.")
    outputs = list(slots.values())
    notices = {name: set() for name in outputs}
    importance = {name: [] for name in outputs}
    comparisons = []
    for day, count, before in days.iter_rows():
        training, testing = _samples(data, slots, day, plan.horizon_days)
        n_train, n_test = training.height, testing.height
        population = int(training["population"][0]) if n_train else 0
        result["sampled"] |= population > n_train or count > n_test
        fold = {"holdout_date": day.isoformat(), "train_rows": n_train, "test_rows": n_test,
                "gap_rows": before - population, "train_population": population, "test_population": count,
                "baseline": None, "score": None, "gain": None, "reason": ""}
        result["folds"].append(fold)
        if n_train < _MIN_TRAIN or n_test < _MIN_TEST:
            fold["reason"] = "Se requieren 20 filas maduras de entrenamiento y 10 de prueba por corte."
            continue
        try:
            detected, y, future, baseline = _target(training["target"], testing["target"], result["task"])
        except ValueError as exc:
            fold["reason"] = str(exc)
            continue
        design = _design(training, testing, slots, notices)
        if not design:
            fold["reason"] = "Sin variables utilizables en el entrenamiento de este corte."
            continue
        classification = detected == "classification"
        try:
            policies, drops, pairs = _compare(design, classification, y, future, baseline, result["cost"])
        except (ArithmeticError, ValueError, pl.exceptions.PolarsError):
            fold["reason"] = "No se pudo puntuar este corte. Revisa los tipos y escalas de las variables."
            continue
        # Once inferred, keep the same task across folds to avoid mixing metrics.
        result.update(status="ok", task=detected, metric="balanced_accuracy" if classification else "mae")
        for name, drop in drops.items():
            importance[name].append(drop)
        fold.update(baseline=_rounded(baseline), score=_rounded(policies["all"]["score"]),
                    gain=_rounded(policies["all"]["gain"]))
        comparisons.append(policies)
        result["redundancy"] = pairs[:_MAX_PAIRS]
        result["valid_folds"] += 1

    for name, values in importance.items():
        result["features"].append({"output": name, "importance": _rounded(mean(values)) if values else None,
                                   "folds": len(values), "warning": " ".join(sorted(notices[name]))})
    if not comparisons:
        result["reason"] = "Ningún corte fue evaluable. Revisa los avisos por fecha y por variable."
        return result
    seen = set()
    for policy in ("all", "compact", "single"):
        runs = [fold[policy] for fold in comparisons]
        key = tuple(frozenset(run["outputs"]) for run in runs)
        if key not in seen:
            result["combinations"].append(_summary(policy, runs))
            seen.add(key)
    if len(comparisons) == 1:
        result["warnings"].append("Solo hay un corte válido. La estabilidad temporal requiere dos o más.")
    if any(fold["score"] == (1.0 if result["task"] == "classification" else 0.0) for fold in result["folds"]):
        result["warnings"].append("Resultado perfecto en un corte. Revisa posibles fugas de información.")
    if (result["combinations"][0]["deterioration"] or 0) > 0:
        result["warnings"].append("La ganancia del conjunto completo cayó entre el primer y el último corte válido.")
    if len(pairs) > _MAX_PAIRS:
        result["warnings"].append(f"Solo se muestran los {_MAX_PAIRS} pares más correlacionados del último corte válido.")
    return result
