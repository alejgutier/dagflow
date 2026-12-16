"""Small offline, bilingual neural retriever for the Semantic 4 pilot.

Train a shared MLP on curated intent and feature paraphrases once per process.
The normalized hidden activations embed questions and column definitions in
the same space. Match them to class centroids by cosine, then use declared
intent-to-signal links to retrieve candidates. Cosines are similarities,
never calibrated probabilities or estimates of predictive value.

No query, data row, source name or user metadata enters training or the cache.
"""
from __future__ import annotations

from functools import lru_cache
import re
from threading import Lock

from .semantic_advisor import _plain, _REQUEST, _topics, exclusion_reason


_MODEL = "Dagflow ES-EN MLP 1"
_DIMENSIONS = 48
_MAX_MATCHES = 24
_LOCK = Lock()

# The training corpus ships as text for reproducibility and review. Examples
# describe the outcome, not a SQL expression or an instruction to label data.
_INTENTS = {
    "Cancelación": "abandono|abandonar|churn|deserción|fuga|baja del servicio|dar de baja|se marcharán|cancelar suscripción|"
                   "dejar de utilizar la aplicación|dejarán de usar|dejan de comprar|no renuevan el contrato|"
                   "usuarios que se irán|perder suscriptores|se desvinculan|rescindir contrato|abandonarán la plataforma|"
                   "cancel subscription|unsubscribe|leave the platform|stop using the app|will not renew|lapse|attrition|"
                   "cancelar|no renovarán|turn away|cancelled|cancelan|cerrar su cuenta|cerrarán sus cuentas",
    "Incumplimiento": "mora|impago|morosidad|default|interrumpir pagos|atraso en cuotas|se atrasan en sus pagos|"
                      "pagar tarde las cuotas|caer en mora|dejar de pagar|dejarán de pagar|no cumplirán sus obligaciones|"
                      "no pagan el préstamo|cuotas vencidas|cartera vencida|delinquency|miss a payment|"
                      "past due installments|cannot repay loan|stop paying|late payments|miss payments|no pagarán|"
                      "riesgo crediticio|credit risk|probabilidad de impago",
    "Fraude": "fraud|transacción fraudulenta|compra no autorizada|transacciones no autorizadas|cargos no reconocidos|"
              "operación sospechosa|suplantación de identidad|movimientos sospechosos|estafa|tarjeta clonada|"
              "pagos ilícitos|account takeover|unauthorized payment|suspicious transaction|stolen cards|scam|"
              "fraudulento|fraudulent|suplantación|fraudulenta",
    "Ventas": "venta|venderemos|unidades vendidas|vender productos|facturación|valor facturado|ingresos por ventas|"
              "volumen vendido|ventas del mes|sales|revenue|units sold|sell products|gross turnover",
    "Demanda": "necesidades de abastecimiento|cuánto pedirán|unidades solicitadas|demanda esperada|pedidos recibidos|"
               "necesidades de reposición|unidades requeridas|demanda de productos|demand|quantity requested|"
               "incoming orders|replenishment needs|stock requirements|pedirán",
    "Conversión": "conversion|convertir prospectos|terminar la compra|completar el registro|adquirir una tarjeta|"
                  "contratar un producto|aceptar la oferta|aceptarán una oferta|responder a la campaña|"
                  "propensión de compra|comprarán por primera vez|pasar de visitante a comprador|"
                  "sign up|complete checkout|accept an offer|purchase propensity|become paying users|convert leads|"
                  "conversión de visitas|conversión de clientes|prospectos convertidos",
    "Recompra": "comprar nuevamente|compra recurrente|segunda compra|repetir pedido|volver a comprar|volverán a comprar|"
                "repiten compra|comprar de nuevo|reordenar|repeat purchase|repurchase|buy again|place another order",
    "Avería": "fallo|falla|mantenimiento predictivo|averías|se averiarán|falla de equipos|se dañará la máquina|"
              "fallarán los motores|interrupción por falla|quedará fuera de servicio|parada inesperada|"
              "failure|breakdown|machine breakdown|equipment failure|predictive maintenance|unplanned downtime|fallarán",
    "Retraso": "envíos tardíos|incumplir fecha de entrega|atrasos en entregas|demoras en entregas|entregas atrasadas|"
               "llegarán tarde|entrega fuera de plazo|demora logística|delivery delay|shipment delay|late deliveries|late arrival|delay",
    "Rotación laboral": "renuncia de empleados|personal que renunciará|fuga de talento|retiro de empleados|"
                        "rotación de personal|dejarán su empleo|abandonan la empresa|salida de colaboradores|"
                        "employee attrition|employee turnover|staff turnover|resignation|quit their job|renuncia|renunciar",
}
_SIGNALS = {
    "actividad": "uso|uso mensual|actividad digital|frecuencia operativa|sesiones|accesos|ingresos al portal|"
                 "días activos|interacciones|visitas|conexiones|aperturas de la app|usage|activity|sessions|"
                 "logins|engagement|visits|page views|active days|app opens|sesión|login",
    "antigüedad": "años de permanencia|meses de vinculación|tiempo como cliente|duración de la relación|"
                  "tiempo de servicio|tenure|membership age|months since signup|length of service|permanencia",
    "inactividad": "recencia|días sin uso|tiempo desde último acceso|última conexión|días sin actividad|"
                   "tiempo desde la última compra|recency|inactive days|inactivity|days since last login|last seen",
    "reclamos": "quejas|reclamaciones|peticiones|incidencias|pqrs|pqr|tickets de soporte|contactos con soporte|"
                "reclamos abiertos|complaints|support tickets|support requests|service issues",
    "satisfacción": "calificación|encuesta de satisfacción|nps|evaluación del servicio|satisfaction|review score|rating",
    "pagos": "historial de pagos|abonos|cuotas pagadas|pago mínimo|repayments|payments|paid installments|pago",
    "saldo": "dinero disponible|saldo promedio|saldo de cuenta|balance|account balance|available funds",
    "deuda": "endeudamiento|carga financiera|obligaciones pendientes|deuda vigente|debt|outstanding loans|liabilities",
    "ingresos": "salario|sueldo|nómina|renta mensual|capacidad de pago|ingresos mensuales|income|salary|payroll|wages",
    "utilización de crédito": "cupo usado|límite disponible|utilización|cupo de tarjeta|credit limit|credit utilization|cupo",
    "transacciones": "movimientos|operaciones|frecuencia transaccional|cantidad de operaciones|trx|transactions|transaction count",
    "importe": "monto|valor transacción|valor de compra|monto total|amount|transaction value|basket value",
    "dispositivos": "equipos vinculados|cambios de dispositivo|dispositivos conocidos|device changes|device count|devices|device",
    "compras": "pedidos históricos|historial de compras|frecuencia de compra|carritos|purchases|past orders|purchase frequency",
    "inventario": "existencias|stock|unidades disponibles|disponibilidad de producto|inventory|stock levels",
    "precio": "costo unitario|precio unitario|price|unit cost|price change",
    "promociones": "ofertas enviadas|descuento|promoción|cupones|publicidad|promotions|discounts|coupons|campaigns",
    "estacionalidad": "festivos|temporada|día de semana|calendario|holidays|seasonality|day of week",
    "sensores": "vibración|temperatura|presión|lecturas de sensores|temperature|vibration|pressure|sensor readings|sensor",
    "operación": "horas de funcionamiento|ciclos|tiempo operativo|horas de uso|runtime|operating hours|cycles",
    "mantenimiento": "reparaciones|inspecciones|último mantenimiento|historial de mantenimiento|repairs|maintenance history",
    "ruta": "distancia|tráfico|kilómetros|trayecto|route|distance|traffic|mileage",
    "carga": "peso|volumen de carga|paquetes|carga de trabajo|tiempo de preparación|weight|workload|handling time",
    "ausencias": "ausentismo|inasistencias|faltas|permisos|absences|absenteeism|days off",
}
_LINKS = {
    "Cancelación": ("actividad", "inactividad", "reclamos", "satisfacción", "antigüedad", "compras"),
    "Incumplimiento": ("pagos", "deuda", "ingresos", "saldo", "utilización de crédito", "antigüedad"),
    "Fraude": ("transacciones", "importe", "dispositivos", "actividad", "inactividad"),
    "Ventas": ("precio", "promociones", "inventario", "compras", "estacionalidad"),
    "Demanda": ("inventario", "precio", "promociones", "estacionalidad", "compras"),
    "Conversión": ("actividad", "compras", "promociones", "precio", "satisfacción"),
    "Recompra": ("compras", "inactividad", "promociones", "satisfacción", "importe"),
    "Avería": ("sensores", "operación", "mantenimiento", "antigüedad"),
    "Retraso": ("ruta", "carga", "estacionalidad", "inventario"),
    "Rotación laboral": ("antigüedad", "satisfacción", "ingresos", "ausencias", "carga"),
}
_STOP = set(("a al de del el la lo les las los un una en con para por e o y que quien quienes se su sus me mi "
             "quiero predecir estimar modelar saber anticipar pronosticar identificar dentro dias proximos semanas "
             "cliente clientes usuario usuarios producto productos the on an of in to their with for and a who which "
             "predict forecast model will next days weeks customers customer users product products").split())
# A negative outcome ("no renovarán") is different from declining a task
# or excluding features ("no quiero predecir", "sin saldo").
_NEGATED = re.compile(
    r"\b(?:sin|excepto|excluir|excluye|excluyendo|omit(?:e|ir)|exclud(?:e|ing)|without|except|"
    r"(?:do not|don t|not) (?:want to )?(?:use|include|predict|model|forecast|estimate)|"
    r"no (?:quiero |debes |se debe |se puede )?(?:usar|incluir|uses|incluyas|utilizar|utilices|"
    r"predecir|predigas|modelar|modeles|pronosticar|estimar|anticipar))\b"
)
_PRIVATE = frozenset("password clave token secret secreto pin ssn pasaporte passport cardnumber accountnumber "
                     "nombres apellidos documento cedula identificacion dni nit uuid correo email telefono".split())


def _words(text):
    return [w for w in _plain(text).split() if w not in _STOP and len(w) > 1 and not w.isdigit()]


def _root(word):
    # Match common inflections but keep this evidence stricter than the
    # encoder's subword features ("contratar" vs "contracargo").
    if len(word) >= 5:
        word = re.sub(r"([aei]r)(?:a|an|on|ia|ian)$", r"\1", word.removesuffix("s"))
    return word[:8]


def _tokens(text):
    words = _words(text)
    # Complement exact terms with inflection-tolerant roots and ordered pairs.
    return (words + [w[:6] + "~" for w in words if len(w) >= 6]
            + [u + ":" + v for u, v in zip(words, words[1:])])


def _unit(matrix):
    import numpy as np
    return matrix / np.maximum(np.linalg.norm(matrix, axis=1, keepdims=True), 1e-10)


class _Encoder:
    def __init__(self):
        import numpy as np
        from sklearn.feature_extraction.text import CountVectorizer
        from sklearn.neural_network import MLPClassifier

        corpus = {**_INTENTS, **_SIGNALS}
        self.labels = tuple(corpus)
        self.anchors, self.pairs = {}, {}
        phrases, labels = [], []
        for index, (name, variants) in enumerate(corpus.items()):
            self.anchors[name], self.pairs[name] = set(), set()
            for phrase in [name, *variants.split("|")]:
                phrases.append(phrase)
                labels.append(index)
                words = list(map(_root, _words(phrase)))
                if len(words) == 1:
                    self.anchors[name].add(words[0])
                else:
                    self.pairs[name].update(zip(words, words[1:]))
        self.vectorizer = CountVectorizer(analyzer=_tokens, binary=True, dtype=np.float32)
        encoded = self.vectorizer.fit_transform(phrases)
        # Only static, reviewed training data is used. The inference vectors are
        # the hidden layer of the classifier, not its discrete label predictions.
        network = MLPClassifier(hidden_layer_sizes=(_DIMENSIONS,), activation="tanh", solver="adam",
                                batch_size=64, learning_rate_init=0.025, random_state=4301,
                                max_iter=160, tol=0.0003, n_iter_no_change=6)
        network.fit(encoded, labels)
        self.weights = network.coefs_[0]
        self.bias = network.intercepts_[0]
        vectors = self.encode(phrases)
        self.centroids = _unit(np.stack([vectors[np.asarray(labels) == idx].mean(axis=0)
                                         for idx in range(len(self.labels))]))

    def encode(self, phrases):
        import numpy as np
        x = self.vectorizer.transform(phrases)
        # Center at the all-unknown activation. Unknown text embeds as zero.
        return _unit(np.tanh(x @ self.weights + self.bias) - np.tanh(self.bias))

    def nearest(self, phrases, intents_only=False):
        import numpy as np
        centers = self.centroids[:len(_INTENTS)] if intents_only else self.centroids
        scores = np.clip(self.encode(phrases) @ centers.T, -1, 1)
        order = np.argsort(-scores, axis=1, kind="stable")
        for i, (first, second) in enumerate(order[:, :2]):
            best = float(scores[i, first])
            yield self.labels[first], best, best - float(scores[i, second])

    def supported(self, text, label):
        # A shared word like "empleados" or "mes" in a long, unfamiliar
        # question must not suffice to predict attrition or sales.
        roots = set(map(_root, _words(text)))
        return bool(roots & self.anchors[label]) or any(a in roots and b in roots for a, b in self.pairs[label])

    def intent(self, text):
        label, score, margin = next(self.nearest([text], intents_only=True))
        if score >= 0.62 and margin >= 0.18 and self.supported(text, label):
            return label, score
        return "", 0.0


@lru_cache(maxsize=1)
def _encoder():
    return _Encoder()


def interpret(question: str, sources: list[dict]) -> dict:
    """Rank catalog features for human review, without modifying the supplied sources."""
    with _LOCK:
        encoder = _encoder()
    head = _REQUEST.split(question, maxsplit=1)[0]
    objective, score = encoder.intent(head)
    clauses = re.split(r"\b(?:y|o|and|or)\b|[,;]", head, flags=re.I, maxsplit=8)
    conflicts = objective and len(clauses) > 1 and any(encoder.intent(c)[0] not in ("", objective) for c in clauses)
    if conflicts or len(_topics(_plain(head))) > 1 or _NEGATED.search(_plain(question)):
        objective = ""
    result = {"model": _MODEL, "dimensions": _DIMENSIONS, "objective": objective,
              "score": round(score, 4) if objective else 0.0, "abstained": not objective, "matches": []}
    if not objective:
        return result
    matches = _rank(encoder, objective, sources)
    result["truncated"] = len(matches) > _MAX_MATCHES
    result["matches"] = matches[:_MAX_MATCHES]
    return result


def _rank(encoder, objective, sources):
    supported = ("BIGINT", "INT", "UINT", "SMALLINT", "TINYINT", "DOUBLE", "FLOAT", "STRING",
                 "VARCHAR", "CHAR", "DECIMAL", "BOOLEAN")
    pending, candidates = [], []

    def flush():
        # Bound the dense matrices even for very wide schemas.
        results = encoder.nearest([text for _, _, fields in pending for text in fields])
        for source, column, fields in pending:
            evidence = [next(results) for _ in fields]
            if any(label in _INTENTS and score >= 0.62 and encoder.supported(text, label)
                   for text, (label, score, _) in zip(fields, evidence)):
                continue
            proposed = [(score, label, kind) for (text, kind), (label, score, margin) in zip(fields.items(), evidence)
                        if label in _LINKS[objective] and score >= 0.66 and margin >= 0.16 and encoder.supported(text, label)]
            if proposed:
                score, signal, kind = max(proposed)
                candidates.append({"execution_id": source["execution_id"], "node_key": source["node_key"],
                                   "column": column, "signal": signal, "score": round(score, 4),
                                   "reason": f"El {kind} se relaciona con «{signal}», una hipótesis para {objective.lower()}."})
        pending.clear()

    for source in sources:
        for column, dtype in source["schema"].items():
            metadata = source.get("metadata", {}).get(column, {})
            if not dtype.upper().startswith(supported) or exclusion_reason(column, metadata, objective):
                continue
            fields = {column: "nombre"}
            fields.update({alias: "alias" for alias in metadata.get("aliases", ()) if alias})
            if metadata.get("description"):
                fields[metadata["description"]] = "texto descriptivo"
            if any(_PRIVATE.intersection(_plain(text).split()) for text in fields):
                continue
            pending.append((source, column, fields))
            if len(pending) == 128:
                flush()
    if pending:
        flush()
    return sorted(candidates, key=lambda item: (-item["score"], item["execution_id"], item["node_key"], item["column"]))
