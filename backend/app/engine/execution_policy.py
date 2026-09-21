"""Small SQL helpers shared by graph validation and executors."""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any


def split_sql_statements(sql: str) -> list[str]:
    statements: list[str] = []
    segment_start = 0
    mode = "normal"

    def push_segment(raw_start: int, raw_end: int) -> None:
        statement = sql[raw_start:raw_end].strip()
        if statement:
            statements.append(statement)

    index = 0
    while index < len(sql):
        char = sql[index]
        next_char = sql[index + 1] if index + 1 < len(sql) else ""

        if mode == "line-comment":
            if char == "\n":
                mode = "normal"
            index += 1
            continue
        if mode == "block-comment":
            if char == "*" and next_char == "/":
                mode = "normal"
                index += 2
            else:
                index += 1
            continue
        if mode == "single":
            if char == "'" and next_char == "'":
                index += 2
            elif char == "'":
                mode = "normal"
                index += 1
            else:
                index += 1
            continue
        if mode == "double":
            if char == '"' and next_char == '"':
                index += 2
            elif char == '"':
                mode = "normal"
                index += 1
            else:
                index += 1
            continue
        if mode == "backtick":
            if char == "`" and next_char == "`":
                index += 2
            elif char == "`":
                mode = "normal"
                index += 1
            else:
                index += 1
            continue

        if char == "-" and next_char == "-":
            mode = "line-comment"
            index += 2
            continue
        if char == "/" and next_char == "*":
            mode = "block-comment"
            index += 2
            continue
        if char == "'":
            mode = "single"
            index += 1
            continue
        if char == '"':
            mode = "double"
            index += 1
            continue
        if char == "`":
            mode = "backtick"
            index += 1
            continue
        if char == ";":
            push_segment(segment_start, index)
            segment_start = index + 1
        index += 1

    push_segment(segment_start, len(sql))
    return statements


QUERY_LZ_ALLOWED_PREFIXES = (
    "drop table",
    "drop view",
    "create table",
    "create external table",
    "create view",
    "insert into",
    "insert overwrite",
    "compute stats",
    "compute incremental stats",
)
QUERY_LZ_RESULT_PREFIXES = ("select", "with")
QUERY_LZ_NON_CACHEABLE_RESULT_PREFIXES = ("show", "describe", "desc", "explain")
QUERY_LZ_EXPLAINABLE_PREFIXES = (
    "select",
    "with",
    "insert into",
    "insert overwrite",
)


@dataclass(frozen=True)
class QueryLzPracticeRule:
    code: str
    limit: int
    title: str
    reason: str
    recommendation: str


QUERY_LZ_PRACTICE_RULES = {
    "LIMIT_SELECT_ALL": QueryLzPracticeRule(
        "LIMIT_SELECT_ALL",
        0,
        "SELECT * en consulta",
        "SELECT * fuerza lectura de columnas innecesarias y vuelve menos predecible el costo del plan.",
        "Selecciona solo las columnas requeridas y filtra temprano.",
    ),
    "LIMIT_SELECT_IN": QueryLzPracticeRule(
        "LIMIT_SELECT_IN",
        0,
        "SELECT dentro de IN()",
        "Subconsultas dentro de IN suelen generar planes costosos o poca reutilizacion de filtros.",
        "Prefiere JOIN contra una tabla/CTE filtrada o EXISTS cuando aplique.",
    ),
    "LIMIT_INSERTS": QueryLzPracticeRule(
        "LIMIT_INSERTS",
        0,
        "INSERT VALUES con SELECT",
        "Mezclar VALUES y SELECT dentro de INSERT es dificil de optimizar y revisar.",
        "Separa cargas literales y cargas derivadas en sentencias distintas.",
    ),
    "LIMIT_JOINS": QueryLzPracticeRule(
        "LIMIT_JOINS",
        5,
        "JOIN por consulta",
        "Demasiados JOIN elevan cardinalidad intermedia y costo de shuffle.",
        "Materializa pasos intermedios o reduce llaves antes de unir.",
    ),
    "LIMIT_UNIONS": QueryLzPracticeRule(
        "LIMIT_UNIONS",
        5,
        "UNION por consulta",
        "Muchos UNION hacen que el plan crezca y dificulte el pruning.",
        "Consolida fuentes antes o usa tablas staging.",
    ),
    "LIMIT_WITH": QueryLzPracticeRule(
        "LIMIT_WITH",
        5,
        "WITH por consulta",
        "Demasiados CTE vuelven el plan opaco y pueden repetirse segun el optimizador.",
        "Materializa CTE pesados o agrupa transformaciones relacionadas.",
    ),
    "LIMIT_CASE": QueryLzPracticeRule(
        "LIMIT_CASE",
        50,
        "CASE por consulta",
        "Muchos CASE incrementan CPU y complejidad de mantenimiento.",
        "Mueve reglas masivas a tablas de referencia o catálogos de reglas.",
    ),
    "LIMIT_WHEN": QueryLzPracticeRule(
        "LIMIT_WHEN",
        20,
        "WHEN por cada CASE",
        "CASE con demasiados WHEN suele esconder reglas de negocio no gobernadas.",
        "Usa tabla de mapeo o particiona la regla en expresiones mas pequeñas.",
    ),
}


def _normalize_sql(sql: str) -> str:
    text = re.sub(r"--.*?$", " ", sql, flags=re.MULTILINE)
    text = re.sub(r"/\*.*?\*/", " ", text, flags=re.DOTALL)
    return " ".join(text.lower().split())


def _strip_sql_comments_and_literals(sql: str) -> str:
    # Consume literals and comments in one pass. Comment markers inside a value
    # are data, and Impala allows backslash-escaped quotes inside string literals.
    pattern = r"'(?:\\.|''|[^'\\])*'|\"(?:\\.|\"\"|[^\"\\])*\"|`(?:``|[^`])*`|--[^\r\n]*|/\*[\s\S]*?\*/"
    return re.sub(pattern, lambda match: match[0][0] * 2 if match[0][0] in "'\"`" else " ", sql)


def validate_query_lz_non_result_sql(sql: str) -> str | None:
    statements = split_sql_statements(sql)
    if not statements:
        return "query_lz requiere al menos una sentencia SQL."
    return None


def query_lz_statement_returns_rows(statement: str) -> bool:
    return _normalize_sql(statement).startswith(QUERY_LZ_RESULT_PREFIXES)


def query_lz_statement_is_non_cacheable_result(statement: str) -> bool:
    return _normalize_sql(statement).startswith(QUERY_LZ_NON_CACHEABLE_RESULT_PREFIXES)


def query_lz_statement_is_operational(statement: str) -> bool:
    normalized = _normalize_sql(statement)
    return bool(normalized) and not normalized.startswith(
        QUERY_LZ_RESULT_PREFIXES + QUERY_LZ_NON_CACHEABLE_RESULT_PREFIXES
    )


def query_lz_result_statement_indexes(statements: list[str]) -> list[int]:
    return [
        index
        for index, statement in enumerate(statements)
        if query_lz_statement_returns_rows(statement)
    ]


def _query_lz_selected_result_index(result_indexes: list[int], raw_index: Any | None) -> int | None:
    if not result_indexes:
        return None
    try:
        selected = int(raw_index)
    except (TypeError, ValueError):
        return result_indexes[0]
    return selected if selected in result_indexes else result_indexes[0]


def validate_query_lz_executable_sql(
    sql: str,
    return_statement_index: Any | None = None,
    allow_non_cacheable_result: bool = False,
) -> str | None:
    statements = split_sql_statements(sql)
    if not statements:
        return "query_lz requiere al menos una sentencia SQL."

    result_indexes: list[int] = []
    for index, statement in enumerate(statements, start=1):
        normalized = _normalize_sql(statement)
        if normalized.startswith(QUERY_LZ_RESULT_PREFIXES):
            result_indexes.append(index)

    # SHOW/DESCRIBE/EXPLAIN return rows in Impala. The executor decides which
    # statement becomes the node output; policy only checks that SQL is present.
    del allow_non_cacheable_result

    if len(result_indexes) > 1:
        selected = _query_lz_selected_result_index(result_indexes, return_statement_index)
        if selected in result_indexes:
            return None
    return None


def query_lz_statement_is_explainable(statement: str) -> bool:
    normalized = _normalize_sql(statement)
    if normalized.startswith(QUERY_LZ_EXPLAINABLE_PREFIXES):
        return True
    return normalized.startswith(("create table", "create external table")) and re.search(
        r"\bas\s+(select|with)\b",
        normalized,
    ) is not None


def query_lz_explain_sql(statement: str) -> str:
    cleaned = statement.rstrip(";").strip()
    if cleaned.lower().startswith("explain "):
        return cleaned
    return f"EXPLAIN {cleaned}"


SQL_TOKEN_RE = re.compile(r"[A-Za-z_][\w$]*|\d+(?:\.\d+)?|<>|!=|<=|>=|==|[().,*;=<>+\-/]", re.IGNORECASE)
SQL_CLAUSE_BOUNDARIES = {
    "where",
    "group",
    "order",
    "having",
    "limit",
    "qualify",
    "distribute",
    "sort",
    "cluster",
    "window",
    "union",
    "except",
    "intersect",
}
SQL_JOIN_TYPES = {"inner", "left", "right", "full", "outer", "cross", "semi", "anti", "straight_join"}


def _sql_tokens(statement: str) -> list[str]:
    return SQL_TOKEN_RE.findall(_strip_sql_comments_and_literals(statement))


def _is_identifier(token: str) -> bool:
    return re.match(r"^[A-Za-z_][\w$]*$", token) is not None


def _matching_paren_index(tokens: list[str], open_index: int) -> int:
    depth = 0
    for index in range(open_index, len(tokens)):
        if tokens[index] == "(":
            depth += 1
        elif tokens[index] == ")":
            depth -= 1
            if depth == 0:
                return index
    return len(tokens) - 1


def _read_dotted_name(tokens: list[str], start: int) -> tuple[str | None, int]:
    if start >= len(tokens) or not _is_identifier(tokens[start]):
        return None, start
    parts = [tokens[start]]
    index = start + 1
    while index + 1 < len(tokens) and tokens[index] == "." and _is_identifier(tokens[index + 1]):
        parts.append(tokens[index + 1])
        index += 2
    return ".".join(parts), index


def _tables_after_from(tokens: list[str], from_index: int) -> list[str]:
    tables: list[str] = []
    index = from_index + 1
    expect_table = True
    depth = 0
    while index < len(tokens):
        token = tokens[index]
        lower = token.lower()
        if token == "(":
            depth += 1
            index += 1
            continue
        if token == ")":
            if depth == 0:
                break
            depth -= 1
            index += 1
            continue
        if depth == 0 and lower in SQL_CLAUSE_BOUNDARIES:
            break
        if depth == 0 and lower == ",":
            expect_table = True
            index += 1
            continue
        if depth == 0 and lower == "join":
            expect_table = True
            index += 1
            continue
        if depth == 0 and lower in SQL_JOIN_TYPES:
            index += 1
            continue
        if depth == 0 and expect_table:
            if lower in {"select", "with"}:
                expect_table = False
                index += 1
                continue
            table, next_index = _read_dotted_name(tokens, index)
            if table:
                tables.append(table)
                expect_table = False
                index = next_index
                continue
        index += 1
    return tables


def _select_wildcard_details(tokens: list[str]) -> list[str]:
    details: list[str] = []
    for select_index, token in enumerate(tokens):
        if token.lower() != "select":
            continue
        index = select_index + 1
        depth = 0
        top_level_tokens: list[tuple[int, str]] = []
        from_index: int | None = None
        while index < len(tokens):
            current = tokens[index]
            lower = current.lower()
            if current == "(":
                depth += 1
            elif current == ")":
                if depth == 0:
                    break
                depth -= 1
            elif depth == 0 and lower == "from":
                from_index = index
                break
            elif depth == 0:
                top_level_tokens.append((index, current))
            index += 1
        if from_index is None:
            continue
        has_wildcard = False
        for position, current in enumerate(top_level_tokens):
            if current[1] != "*":
                continue
            previous = top_level_tokens[position - 1][1] if position > 0 else None
            next_token = top_level_tokens[position + 1][1].lower() if position + 1 < len(top_level_tokens) else "from"
            previous_previous = top_level_tokens[position - 2][1] if position > 1 else None
            if previous == "." and previous_previous and _is_identifier(previous_previous):
                has_wildcard = True
                break
            if previous in {None, ",", "distinct", "all"} and next_token in {",", "from"}:
                has_wildcard = True
                break
        if has_wildcard:
            tables = _tables_after_from(tokens, from_index)
            if tables:
                details.extend(tables[:4])
            else:
                details.append("tabla no inferida")
    return details


def _count_contextual_joins(tokens: list[str]) -> int:
    count = 0
    in_from_scope = False
    depth = 0
    for token in tokens:
        lower = token.lower()
        if token == "(":
            depth += 1
            continue
        if token == ")":
            depth = max(0, depth - 1)
            continue
        if lower == "from":
            in_from_scope = True
            continue
        if depth == 0 and lower in SQL_CLAUSE_BOUNDARIES:
            in_from_scope = False
        if in_from_scope and lower == "join":
            count += 1
    return count


def _count_contextual_unions(tokens: list[str]) -> int:
    count = 0
    for index, token in enumerate(tokens):
        if token.lower() != "union":
            continue
        next_token = tokens[index + 1].lower() if index + 1 < len(tokens) else ""
        if next_token in {"", "all", "distinct", "select", "with"}:
            count += 1
    return count


def _count_ctes(tokens: list[str]) -> int:
    count = 0
    for index, token in enumerate(tokens):
        if token.lower() != "with":
            continue
        previous = tokens[index - 1].lower() if index > 0 else ""
        if previous not in {"", "(", "union", "all", "distinct"}:
            continue
        cursor = index + 1
        if cursor < len(tokens) and tokens[cursor].lower() == "recursive":
            cursor += 1
        while cursor + 2 < len(tokens):
            if not _is_identifier(tokens[cursor]):
                break
            if tokens[cursor + 1].lower() != "as" or tokens[cursor + 2] != "(":
                break
            count += 1
            cursor = _matching_paren_index(tokens, cursor + 2) + 1
            if cursor < len(tokens) and tokens[cursor] == ",":
                cursor += 1
                continue
            break
    return count


def query_lz_practice_issues(sql: str) -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    for statement_index, statement in enumerate(split_sql_statements(sql), start=1):
        tokens = _sql_tokens(statement)
        normalized = _normalize_sql(" ".join(tokens))

        select_all_tables = _select_wildcard_details(tokens)
        if select_all_tables:
            rule = QUERY_LZ_PRACTICE_RULES["LIMIT_SELECT_ALL"]
            heavy_tables = [
                table
                for table in select_all_tables
                if "resultados" in table.lower() or table.split(".")[-1].lower().startswith("s_")
            ]
            detail = f"Tablas detectadas: {', '.join(select_all_tables[:4])}."
            if heavy_tables:
                detail += " Incluye tablas de resultados o datos crudos."
            issues.append({
                **rule.__dict__,
                "severity": "error",
                "count": len(select_all_tables),
                "statement": statement_index,
                "detail": detail,
            })

        if re.search(r"\bin\s*\(\s*(select|with)\b", normalized, flags=re.IGNORECASE):
            rule = QUERY_LZ_PRACTICE_RULES["LIMIT_SELECT_IN"]
            issues.append({**rule.__dict__, "severity": "error", "count": 1, "statement": statement_index})

        if re.search(r"\binsert\b", normalized) and re.search(r"\bvalues\b", normalized) and re.search(r"\bselect\b", normalized):
            rule = QUERY_LZ_PRACTICE_RULES["LIMIT_INSERTS"]
            issues.append({**rule.__dict__, "severity": "error", "count": 1, "statement": statement_index})

        counters = {
            "LIMIT_JOINS": _count_contextual_joins(tokens),
            "LIMIT_UNIONS": _count_contextual_unions(tokens),
            "LIMIT_WITH": _count_ctes(tokens),
            "LIMIT_CASE": len(re.findall(r"\bcase\b", normalized)),
        }
        for code, count in counters.items():
            rule = QUERY_LZ_PRACTICE_RULES[code]
            if count > rule.limit:
                issues.append({
                    **rule.__dict__,
                    "severity": "warning",
                    "count": count,
                    "statement": statement_index,
                    "detail": f"Conteo detectado: {count}; límite recomendado: {rule.limit}.",
                })

        case_blocks = re.findall(r"\bcase\b(.*?)\bend\b", normalized, flags=re.IGNORECASE | re.DOTALL)
        max_when = max((len(re.findall(r"\bwhen\b", block)) for block in case_blocks), default=0)
        when_rule = QUERY_LZ_PRACTICE_RULES["LIMIT_WHEN"]
        if max_when > when_rule.limit:
            issues.append({
                **when_rule.__dict__,
                "severity": "warning",
                "count": max_when,
                "statement": statement_index,
                "detail": f"CASE más grande: {max_when} WHEN; límite recomendado: {when_rule.limit}.",
            })

    return issues


def summarize_impala_explain(lines: list[str]) -> dict[str, Any]:
    text = "\n".join(lines)
    lower = text.lower()
    tables = sorted(set(re.findall(r"scan\s+\w+\s+\[?([A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)*)\]?", text, flags=re.IGNORECASE)))
    byte_matches = re.findall(r"([\d,.]+)\s*(KB|MB|GB|TB|B)\b", text, flags=re.IGNORECASE)
    multiplier = {"B": 1, "KB": 1024, "MB": 1024**2, "GB": 1024**3, "TB": 1024**4}
    estimated_bytes = 0
    for raw, unit in byte_matches:
        try:
            estimated_bytes += int(float(raw.replace(",", "")) * multiplier[unit.upper()])
        except ValueError:
            continue
    cardinalities = []
    for raw in re.findall(r"(?:cardinality|rows?)\s*[=:]\s*([\d,.]+)\b", text, flags=re.IGNORECASE):
        try:
            cardinalities.append(int(float(raw.replace(",", ""))))
        except ValueError:
            continue
    return {
        "line_count": len(lines),
        "tables": tables,
        "scan_count": len(re.findall(r"\bscan\b", lower)),
        "join_count": len(re.findall(r"\bjoin\b", lower)),
        "exchange_count": len(re.findall(r"\bexchange\b", lower)),
        "aggregate_count": len(re.findall(r"\baggregate\b", lower)),
        "estimated_bytes": estimated_bytes or None,
        "estimated_rows": max(cardinalities) if cardinalities else None,
    }
