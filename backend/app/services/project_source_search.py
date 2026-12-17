"""Search and replace text in the project Workbench."""
from __future__ import annotations

import json
import logging
import os
import re
import time
import zlib
from bisect import bisect_left
from dataclasses import dataclass
from io import StringIO
from itertools import islice
from pathlib import Path
from typing import Callable, Iterable
from uuid import uuid4

import regex
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from ..models.project import Project, ProjectReplaceHistory, ProjectSource
from ..schemas.project_orchestrator import (
    ProjectSourceFileMatches,
    ProjectSourceMatch,
    ProjectSourceMatchPageRequest,
    ProjectSourceReplaceRequest,
    ProjectSourceReplaceResult,
    ProjectSourceSearchRequest,
    ProjectSourceSearchResult,
    ProjectSourceUndoInfo,
    ProjectSourceUndoRequest,
)
from . import project_orchestrator, project_orchestrator_studio as studio
from .project_search_patterns import ProjectSearchPattern

MAX_MATCHED_FILES = 1_000
INITIAL_MATCHES = 4
MATCH_PAGE_SIZE = 40
MAX_BATCH_BYTES = 64 * 1024 * 1024
REGEX_SCAN_SECONDS = 5
BINARY_BYTES = re.compile(rb"[\x00-\x08\x0b\x0e-\x1f]")


@dataclass(frozen=True)
class FileChange:
    path: Path
    relative_path: str
    before: str
    after: str
    count: int


def _read_editable(path: Path) -> str | None:
    try:
        if path.stat().st_size > studio.MAX_SOURCE_BYTES:
            return None
        with path.open("rb") as file:
            raw = file.read(studio.MAX_SOURCE_BYTES + 1)
        if len(raw) > studio.MAX_SOURCE_BYTES or BINARY_BYTES.search(raw):
            return None
        return raw.decode("utf-8")
    except (OSError, UnicodeError):
        return None


def _utf16_length(value: str) -> int:
    return len(value.encode("utf-16-le")) // 2


def _editor_text(content: str) -> str:
    return content.replace("\r\n", "\n").replace("\r", "\n")


def _previews(
    content: str, matches: Iterable[regex.Match], pattern: ProjectSearchPattern, offset: int = 0,
) -> list[ProjectSourceMatch]:
    examples = []
    previous = 0
    line = 1
    for index, match in enumerate(matches, start=offset):
        start, end = match.span()
        line += content.count("\n", previous, start)
        previous = start
        line_start = content.rfind("\n", 0, start) + 1
        left = max(line_start, start - 18)
        line_end = content.find("\n", end)
        right = min(len(content) if line_end == -1 else line_end, end + 100)
        prefix = ("…" if left > line_start else "") + content[left:start]
        visible = content[start:min(end, start + 160)]
        suffix = ("…" if end > start + 160 else "") + content[end:right]
        if line_end > right or (line_end == -1 and right < len(content)):
            suffix += "…"
        replacement = pattern.expansion(match, 160, preview=True)
        examples.append(ProjectSourceMatch(
            index=index, line=line, column=_utf16_length(content[line_start:start]) + 1,
            length=_utf16_length(content[start:end]), preview_start=_utf16_length(prefix),
            preview_length=_utf16_length(visible), replacement_preview=replacement,
            before=prefix + visible + suffix, after=prefix + replacement + suffix,
        ))
    return examples


def search_project_source(project: Project, request: ProjectSourceSearchRequest) -> ProjectSourceSearchResult:
    root = project_orchestrator._resolve_layout(project).root.resolve()
    venv = (root / project.venv_path).resolve() if project.venv_path else None
    pattern = ProjectSearchPattern(request)
    deadline = time.monotonic() + REGEX_SCAN_SECONDS
    files: list[ProjectSourceFileMatches] = []
    skipped = 0
    for directory, subdirs, names in os.walk(root, followlinks=False):
        parent = Path(directory)
        subdirs[:] = sorted(
            name for name in subdirs
            if not studio._tree_export_entry_hidden(child := parent / name)
            and child.resolve() == child
            and child != venv
            and not (child / "pyvenv.cfg").is_file()
        )
        for name in sorted(names):
            if request.regex and time.monotonic() >= deadline:
                raise HTTPException(status_code=422, detail="La búsqueda con regex tardó demasiado. Limita las rutas o ajusta la expresión.")
            path = parent / name
            if name.casefold() in studio.TREE_IGNORED_DIRS or studio._tree_export_entry_hidden(path) or not path.is_file():
                continue
            relative = path.relative_to(root).as_posix()
            if not pattern.allows(relative):
                continue
            content = _read_editable(path)
            if content is None:
                skipped += 1
                continue
            editor_text = _editor_text(content)
            matches = pattern.matches(editor_text)
            examples = _previews(editor_text, islice(matches, INITIAL_MATCHES), pattern)
            count = len(examples) + sum(1 for _ in matches)
            if count:
                files.append(ProjectSourceFileMatches(
                    path=relative, sha256=studio._sha256(content), count=count, examples=examples,
                ))
                if len(files) > MAX_MATCHED_FILES:
                    raise HTTPException(status_code=413, detail="Hay coincidencias en más de 1000 archivos. Afina la búsqueda.")
    return ProjectSourceSearchResult(files=files, skipped_files=skipped)


def _checked_content(path: Path, relative: str, expected_sha256: str) -> str:
    content = _read_editable(path)
    if content is None or studio._sha256(content) != expected_sha256:
        raise HTTPException(status_code=409, detail=f"'{relative}' cambió. Actualiza la búsqueda.")
    return content


def _matched_path(root: Path, relative: str, pattern: ProjectSearchPattern) -> Path:
    path = studio._tree_file_path(root, relative)
    if not pattern.allows(path.relative_to(root).as_posix()):
        raise HTTPException(status_code=422, detail=f"'{relative}' queda fuera del filtro de rutas.")
    return path


def page_project_source_matches(project: Project, request: ProjectSourceMatchPageRequest) -> list[ProjectSourceMatch]:
    root = project_orchestrator._resolve_layout(project).root.resolve()
    pattern = ProjectSearchPattern(request)
    path = _matched_path(root, request.path, pattern)
    editor = _editor_text(_checked_content(path, request.path, request.sha256))
    page = islice(pattern.matches(editor), request.offset, request.offset + MATCH_PAGE_SIZE)
    return _previews(editor, page, pattern, request.offset)


def _replaced_content(
    content: str, pattern: ProjectSearchPattern, match_index: int | None,
) -> tuple[str, int]:
    editor = _editor_text(content)
    matches = pattern.matches(editor)
    if match_index is not None:
        match = next(islice(matches, match_index, match_index + 1), None)
        if match is None:
            raise HTTPException(status_code=409, detail="La coincidencia ya no existe. Actualiza la búsqueda.")
        matches = iter((match,))

    crlf = [match.start() - index for index, match in enumerate(re.finditer("\r\n", content))]
    newline = re.search(r"\r\n?|\n", content)
    separator = newline.group() if newline else "\n"
    output = StringIO()
    count = cursor = 0
    for match in matches:
        start, end = match.span()
        first = start + bisect_left(crlf, start)
        last = end + bisect_left(crlf, end)
        replacement = pattern.expansion(match, studio.MAX_SOURCE_BYTES)
        if replacement == match.group():
            continue
        replacement = _editor_text(replacement).replace("\n", separator)
        if output.tell() + first - cursor + len(replacement) > studio.MAX_SOURCE_BYTES:
            raise HTTPException(status_code=413, detail="El reemplazo supera el límite de 5 MB por archivo.")
        output.write(content[cursor:first])
        output.write(replacement)
        cursor = last
        count += 1
    if not count:
        return content, 0
    output.write(content[cursor:])
    return output.getvalue(), count


def _protect_source(project: Project, preserve: bool, db: Session) -> None:
    if preserve and project.source == ProjectSource.AZURE_DEVOPS and not project.preserve_local_source:
        project.preserve_local_source = True
        db.commit()


def _write_changes(root: Path, changes: list[FileChange], finish: Callable[[], None], db: Session) -> None:
    written: list[FileChange] = []
    try:
        for change in changes:
            path = studio._tree_file_path(root, change.relative_path)
            if path != change.path or _read_editable(path) != change.before:
                raise HTTPException(status_code=409, detail=f"'{change.relative_path}' cambió. Actualiza la búsqueda.")
            studio._atomic_write(path, change.after, preserve_newlines=True)
            written.append(change)
        finish()
    except (OSError, HTTPException, SQLAlchemyError) as exc:
        db.rollback()
        rollback_failed = []
        for change in reversed(written):
            try:
                path = studio._tree_file_path(root, change.relative_path)
                if path != change.path or _read_editable(path) != change.after:
                    rollback_failed.append(change.relative_path)
                    continue
                studio._atomic_write(path, change.before, preserve_newlines=True)
            except (OSError, HTTPException):
                rollback_failed.append(change.relative_path)
                logging.getLogger(__name__).warning("Could not restore %s after project edit", change.relative_path, exc_info=True)
        if rollback_failed:
            raise HTTPException(status_code=500, detail="Revisa estos archivos que cambiaron durante la operación: " + ", ".join(rollback_failed)) from exc
        if isinstance(exc, HTTPException):
            raise
        raise HTTPException(status_code=409, detail="No se pudo guardar la operación. Se restauraron los archivos del lote.") from exc
    finally:
        studio._invalidate_project_tree_cache_root(root)


def _undo_info(row) -> ProjectSourceUndoInfo | None:
    return ProjectSourceUndoInfo(token=row.token, file_count=row.file_count) if row is not None else None


def read_project_source_undo(project: Project, db: Session) -> ProjectSourceUndoInfo | None:
    row = db.execute(select(ProjectReplaceHistory.token, ProjectReplaceHistory.file_count)
                     .where(ProjectReplaceHistory.project_id == project.id)).one_or_none()
    return _undo_info(row)


def replace_project_source(
    project: Project, request: ProjectSourceReplaceRequest, db: Session,
) -> ProjectSourceReplaceResult:
    if request.match_index is not None and len(request.files) != 1:
        raise HTTPException(status_code=422, detail="Selecciona un solo archivo para reemplazar una coincidencia.")
    root = project_orchestrator._resolve_layout(project).root.resolve()
    pattern = ProjectSearchPattern(request)
    changes = []
    seen: set[Path] = set()
    batch_bytes = 0
    deadline = time.monotonic() + REGEX_SCAN_SECONDS
    for revision in request.files:
        if request.regex and time.monotonic() >= deadline:
            raise HTTPException(status_code=422, detail="El reemplazo con regex tardó demasiado. Selecciona menos archivos.")
        path = _matched_path(root, revision.path, pattern)
        if path in seen:
            raise HTTPException(status_code=422, detail="La selección contiene archivos duplicados.")
        seen.add(path)
        content = _checked_content(path, revision.path, revision.sha256)
        updated, count = _replaced_content(content, pattern, request.match_index)
        if not count:
            continue
        validation = studio.validate_tree_file(revision.path, updated.removeprefix("\ufeff"))
        if not validation.ok:
            location = f", línea {validation.line}" if validation.line is not None else ""
            raise HTTPException(status_code=422, detail=f"'{revision.path}'{location}: {validation.message}")
        batch_bytes += len(content.encode("utf-8")) + len(updated.encode("utf-8"))
        if batch_bytes > MAX_BATCH_BYTES:
            raise HTTPException(status_code=413, detail="El reemplazo es demasiado grande. Selecciona menos archivos.")
        changes.append(FileChange(path, revision.path, content, updated, count))
    if not changes:
        return ProjectSourceReplaceResult(
            files=[], replacements=0, preserve_local_source=bool(project.preserve_local_source),
            undo=read_project_source_undo(project, db),
        )

    _protect_source(project, request.preserve_local_source, db)
    snapshot = zlib.compress(json.dumps([
        [change.relative_path, change.before, studio._sha256(change.after), change.count] for change in changes
    ], ensure_ascii=False).encode("utf-8"))
    entry = ProjectReplaceHistory(project_id=project.id, token=uuid4().hex, root=str(root),
                                  file_count=len(changes), snapshot=snapshot)
    undo = _undo_info(entry)

    def remember() -> None:
        db.merge(entry)
        db.commit()

    _write_changes(root, changes, remember, db)
    return ProjectSourceReplaceResult(
        files=[change.relative_path for change in changes],
        replacements=sum(change.count for change in changes),
        preserve_local_source=bool(project.preserve_local_source), undo=undo,
    )


def undo_project_source_replace(
    project: Project, request: ProjectSourceUndoRequest, db: Session,
) -> ProjectSourceReplaceResult:
    entry = db.get(ProjectReplaceHistory, project.id)
    root = project_orchestrator._resolve_layout(project).root.resolve()
    if entry is None or entry.token != request.token or entry.root != str(root):
        raise HTTPException(status_code=409, detail="El último reemplazo cambió o ya fue deshecho.")
    changes = []
    for relative, original, expected, count in json.loads(zlib.decompress(entry.snapshot)):
        path = studio._tree_file_path(root, relative)
        current = _checked_content(path, relative, expected)
        changes.append(FileChange(path, relative, current, original, count))

    def consume_history() -> None:
        db.delete(entry)
        db.commit()

    _write_changes(root, changes, consume_history, db)
    return ProjectSourceReplaceResult(
        files=[change.relative_path for change in changes],
        replacements=sum(change.count for change in changes),
        preserve_local_source=bool(project.preserve_local_source),
    )
