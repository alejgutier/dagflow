"""Patterns shared by project search, previews and replacements."""
from __future__ import annotations

import re
from typing import Iterator

import regex
from fastapi import HTTPException

from ..schemas.project_orchestrator import ProjectSourceSearchRequest


_CAPTURE = re.compile(r"\$\$|\$(\d+)|\$\{([A-Za-z_]\w*)\}")
_GLOB_TOKEN = re.compile(r"\*\*/|\*\*|\*|\?|[^*?]+")
_GLOB_EXPRESSIONS = {"**/": "(?:.*/)?", "**": ".*", "*": "[^/]*", "?": "[^/]"}


def _compile_globs(value: str) -> list[regex.Pattern]:
    patterns = []
    for entry in re.split(r"[,\n]", value):
        entry = entry.strip().replace("\\", "/").removeprefix("./").strip("/")
        if not entry:
            continue
        wildcard = "*" in entry or "?" in entry
        prefix = "(?:.*/)?" if "/" not in entry else ""
        suffix = "(?:/.*)?" if not wildcard else ""
        expression = "".join(_GLOB_EXPRESSIONS.get(part, regex.escape(part)) for part in _GLOB_TOKEN.findall(entry))
        patterns.append(regex.compile(prefix + expression + suffix, regex.IGNORECASE))
    return patterns


class ProjectSearchPattern:
    def __init__(self, request: ProjectSourceSearchRequest):
        self.is_regex = request.regex
        expression = request.query if request.regex else regex.escape(request.query.replace("\r\n", "\n").replace("\r", "\n"))
        if request.whole_word:
            expression = rf"(?<!\w)(?:{expression})(?!\w)"
        flags = regex.MULTILINE if request.regex else 0
        if not request.case_sensitive:
            flags |= regex.IGNORECASE
        try:
            self.pattern = regex.compile(expression, flags)
        except (regex.error, OverflowError, RecursionError) as exc:
            raise HTTPException(status_code=422, detail=f"Expresión regular inválida: {exc}") from exc
        self.include = _compile_globs(request.include)
        self.exclude = _compile_globs(request.exclude)
        self.parts = self._replacement_parts(request.replacement)

    def _replacement_parts(self, template: str) -> list[str | int]:
        if not self.is_regex:
            return [template]
        parts = []
        cursor = 0
        for reference in _CAPTURE.finditer(template):
            parts.append(template[cursor:reference.start()])
            if reference.group() == "$$":
                parts.append("$")
            else:
                index = int(reference[1]) if reference[1] else self.pattern.groupindex.get(reference[2], -1)
                if not 0 <= index <= self.pattern.groups:
                    raise HTTPException(status_code=422, detail=f"La expresión no contiene el grupo {reference.group()}.")
                parts.append(index)
            cursor = reference.end()
        parts.append(template[cursor:])
        return parts

    def allows(self, path: str) -> bool:
        try:
            included = not self.include or any(pattern.fullmatch(path, timeout=0.025) for pattern in self.include)
            return included and not any(pattern.fullmatch(path, timeout=0.025) for pattern in self.exclude)
        except TimeoutError as exc:
            raise HTTPException(status_code=422, detail="El filtro de rutas es demasiado complejo. Usa un patrón más específico.") from exc

    def matches(self, content: str) -> Iterator[regex.Match]:
        try:
            yield from self.pattern.finditer(content, timeout=0.25 if self.is_regex else None)
        except TimeoutError as exc:
            raise HTTPException(status_code=422, detail="La expresión regular tardó demasiado. Acota el patrón o limita las rutas.") from exc

    def expansion(self, match: regex.Match, limit: int, *, preview: bool = False) -> str:
        output = []
        for part in self.parts:
            if isinstance(part, str):
                size = len(part)
                piece = part[:limit]
            else:
                start, end = match.span(part)
                size = end - start
                piece = match.string[start:start + min(size, limit)]
            if size > limit:
                if preview:
                    output.append(piece + "…")
                    break
                raise HTTPException(status_code=413, detail="El reemplazo supera el límite de 5 MB por archivo.")
            output.append(piece)
            limit -= size
        return "".join(output)
