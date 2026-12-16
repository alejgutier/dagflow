"""Contextual, aggregate-only diagnostics for the selected host node."""
from __future__ import annotations


def hints(context, route, frames, dates, previous):
    n = frames[0].height
    matched = route["matched"]
    target = route["target"] + 1
    steps = route["steps"]
    from .nexo_engine import _DESCRIPTIVE, _slug

    advice = []
    if any(_DESCRIPTIVE.search(_slug(k)) for step in steps for k in (*step["left_on"], *step["right_on"])):
        advice.append("La ruta usa texto descriptivo como llave. Una coincidencia de nombre no prueba identidad.")
    if previous:
        delta = (route["coverage"] - previous["coverage"]) * 100
        if abs(delta) >= 0.01:
            advice.append(f"La cobertura cambió {delta:+.2f} puntos porcentuales frente a tu decisión anterior.")
        if previous["cardinality"] != [step["cardinality"] for step in steps]:
            advice.append("Cambió la cardinalidad desde tu última revisión. Comprueba las llaves.")
        if previous["safe"] and not route["safe"]:
            advice.append("La relación antes era viable. La evidencia actual impide reutilizarla.")
    for edge in steps:
        i = edge["right"] + 1
        keys = ", ".join(edge["right_on"])
        if edge["right_duplicates"]:
            action = "Resuelve los empates de disponibilidad" if edge["temporal"] else "Agrega o desduplica"
            advice.append(f"{action} en t{i} por {keys}. Hay {edge['right_duplicates']} filas adicionales "
                          f"con llave repetida. En ese cruce se añadirían {edge['expanded']} filas.")
    if not route["safe"]:
        return advice or list(route["reasons"])
    if matched != n:
        advice.append(f"Se mantienen las {n} filas de t1. {n-matched} quedan sin correspondencia en t{target}.")
    if dates[0]:
        fixed = [str(edge["right"]+1) for edge in steps if not edge["temporal"]]
        if fixed:
            advice.append("Se asumen estáticas las fuentes sin fecha t" + ", t".join(fixed) + ".")
    if context == "semantic":
        if any(step["temporal"] for step in steps):
            advice.append(f"Para cada observación usa {dates[0]} como corte inclusivo. Comprueba que la "
                          "fecha de cada histórico represente la disponibilidad real del dato.")
        else:
            advice.append("Esta ruta no prueba la disponibilidad histórica. Antes de modelar, define el corte "
                          "por observación y la fecha de disponibilidad de las características.")
        advice.append(f"Los campos enriquecidos de t{target} llevan el prefijo t{target}__. Excluye los "
                      "identificadores y las variables calculadas después de la decisión.")
    elif context == "mimic":
        advice.append("Combina las entradas del ejemplo en este orden · " + " → ".join(
            ["t1", *(f"t{edge['right']+1}" for edge in steps)]) + ". "
            "Reserva un lote independiente para validar la regla aprendida.")
    elif context == "paradox":
        advice.append(f"Un cruce interno descartaría {n-matched} de {n} filas de la población original. "
                      "Revisa la cobertura antes de comparar el AUC de ambos conjuntos.")
    elif context == "etl_group_by":
        advice.append("Para conservar el nivel de detalle actual de la base, comprueba primero la agrupación por "
                      + ", ".join(steps[0]["left_on"]) + ".")
    elif context == "etl_data_quality_profile":
        advice.append(f"En t{target}, mide las llaves nulas y las filas sin correspondencia "
                      f"por separado. Hoy hay {steps[-1]['right_nulls']} llaves nulas en el destino.")
    elif context == "query_lz":
        advice.append("Usa los alias t1, t2 y siguientes para mapear la plantilla a las tablas autorizadas. "
                      "Comprueba tipos y filtros antes de ejecutar en Impala.")
    elif context in ("python_script", "etl_join"):
        advice.append("Mantén una relación de muchos a uno con la derecha y un cruce izquierdo si necesitas "
                      f"conservar las {n} filas de t1.")
    return advice


def alternatives(frames, dates, route, routes):
    """Compare identities by target-row position on the exact same publications.

    The same coverage can hide assignment to different customers. Do not
    expose the positions, business keys or payloads to the client.
    """
    from .nexo_engine import offsets

    others = [r for r in routes if r["id"] != route["id"] and r["target"] == route["target"]
              and r["safe"] and r["memory"] != "rejected"]
    if not others:
        return []
    selected = offsets(frames, route, dates=dates)
    advice = []
    for other in others[:3]:
        alt = offsets(frames, other, dates=dates)
        changes = int((selected != alt).fill_null(False).sum())
        new = int((selected.is_null() & alt.is_not_null()).sum())
        lost = int((selected.is_not_null() & alt.is_null()).sum())
        key_path = " → ".join(f"t{e['right']+1}({', '.join(e['right_on'])})" for e in other["steps"])
        advice.append(f"Al cambiar a {key_path} ({other['id'][:8]}) se ganarían {new} coincidencias, "
                      f"se perderían {lost} y {changes} filas de la base apuntarían a otro registro de destino.")
    return advice
