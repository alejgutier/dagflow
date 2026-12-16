#!/usr/bin/env python3
"""Compile Dagflow's frontend and publish its prepared source via GitHub PR.

Run from the working project with ``python3 scripts/publicar_github.py``. The
only interactive input is the commit message. The existing Git clone lives in
the sibling ``dagflow-github-pr`` directory by default.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import quote, urlsplit
import webbrowser

if __package__:
    from .kadabra_fixtures import DOCUMENTED_CSV_SHA256, matches_documented_csv
else:
    from kadabra_fixtures import DOCUMENTED_CSV_SHA256, matches_documented_csv

SCRIPT_PROJECT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = (
    SCRIPT_PROJECT
    if (SCRIPT_PROJECT / "scripts" / "prepare_github_project.py").is_file()
    else SCRIPT_PROJECT.parent / "dagflow"
)
DEFAULT_CLONE = DEFAULT_SOURCE.parent / "dagflow-github-pr"
EXPECTED_REPOSITORY = "alejgutier/dagflow"
BASE_BRANCH = "main"


class PublishError(RuntimeError):
    """A recoverable publishing failure with a concise message."""


def command_env() -> dict[str, str]:
    env = os.environ.copy()
    # Git may start `less` for diff --stat when run from a real terminal.
    # That waits for a keypress even though authentication is noninteractive.
    env.update(
        GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never", GH_PROMPT_DISABLED="1",
        GIT_PAGER="cat", PAGER="cat",
    )
    return env


def run(
    command: list[str],
    cwd: Path,
    *,
    timeout: int = 120,
    capture: bool = False,
    check: bool = True,
) -> subprocess.CompletedProcess[str]:
    try:
        result = subprocess.run(
            command,
            cwd=str(cwd),
            env=command_env(),
            stdin=subprocess.DEVNULL,
            text=True,
            stdout=subprocess.PIPE if capture else None,
            stderr=subprocess.PIPE if capture else None,
            timeout=timeout,
            check=False,
        )
    except FileNotFoundError as exc:
        raise PublishError(f"No se encontró el programa {command[0]!r}.") from exc
    except subprocess.TimeoutExpired as exc:
        step = " ".join(command[:4])
        raise PublishError(f"El paso {step} tardó más de {timeout} segundos y se detuvo.") from exc
    if check and result.returncode:
        detail = ((result.stderr or "") + " " + (result.stdout or "")).strip()
        raise PublishError(
            f"Falló {command[0]} (código {result.returncode})."
            + (f" {detail[-900:]}" if detail else " Revisa el mensaje anterior en la consola.")
        )
    return result


def git(repo: Path, *args: str, capture: bool = True, timeout: int = 60,
        check: bool = True) -> subprocess.CompletedProcess[str]:
    return run(["git", "--no-pager", *args], repo,
               timeout=timeout, capture=capture, check=check)


def github_slug(remote: str) -> str:
    remote = remote.strip()
    if remote.startswith("git@github.com:"):
        path = remote.split(":", 1)[1]
    else:
        parsed = urlsplit(remote)
        if parsed.hostname != "github.com":
            return ""
        path = parsed.path.lstrip("/")
    return path.removesuffix(".git").strip("/").lower()


def validate_paths(source: Path, clone: Path, *, allow_staged_resume: bool = False) -> bool:
    if not (source / "scripts" / "prepare_github_project.py").is_file():
        raise PublishError(f"No se encontró el proyecto fuente completo en {source}.")
    if source == clone or source.is_relative_to(clone) or clone.is_relative_to(source):
        raise PublishError("El clon Git debe estar separado del proyecto de trabajo.")
    if not (clone / ".git").is_dir():
        raise PublishError(f"No se encontró un clon Git en {clone}.")
    top = Path(git(clone, "rev-parse", "--show-toplevel").stdout.strip()).resolve()
    if top != clone:
        raise PublishError(f"La carpeta Git encontrada no coincide con {clone}.")
    remote = git(clone, "remote", "get-url", "origin").stdout.strip()
    parsed_remote = urlsplit(remote)
    if parsed_remote.scheme in {"http", "https"} and (parsed_remote.username or parsed_remote.password):
        raise PublishError("El origin incluye credenciales en la URL. Configura un remoto sin secretos.")
    if github_slug(remote) != EXPECTED_REPOSITORY:
        raise PublishError(f"El origin del clon debe ser github.com/{EXPECTED_REPOSITORY}.")
    dirty = bool(git(clone, "status", "--porcelain", "--untracked-files=all").stdout.strip())
    if dirty and not allow_staged_resume:
        raise PublishError(
            f"El clon {clone} tiene cambios propios. Revísalos antes de sincronizar para no sobrescribirlos."
        )
    return dirty


def prepare_branch(clone: Path) -> str:
    print("[2/6] Actualizando referencias Git…", flush=True)
    git(clone, "fetch", "--quiet", "origin", timeout=90, capture=False)
    branch = git(clone, "branch", "--show-current").stdout.strip()
    if not branch:
        raise PublishError("El clon está en detached HEAD. Cambia a una rama antes de publicar.")
    if branch == BASE_BRANCH:
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
        branch = f"update/dagflow-{stamp}"
        git(clone, "switch", "-c", branch, f"origin/{BASE_BRANCH}", capture=False)
        return branch
    upstream = git(clone, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}",
                   check=False)
    if upstream.returncode == 0:
        remote_branch = upstream.stdout.strip()
        counts = git(clone, "rev-list", "--left-right", "--count",
                     f"HEAD...{remote_branch}").stdout.split()
        ahead, behind = (int(value) for value in counts)
        if ahead and behind:
            raise PublishError("La rama local y la remota divergen. Resuelve esa diferencia antes de publicar.")
        if behind:
            git(clone, "merge", "--ff-only", remote_branch, capture=False)
    return branch


def build_prepared_source(source: Path) -> tuple[Path, int, str]:
    if not (source / "frontend" / "node_modules").is_dir():
        print("[1/6] Instalando dependencias del frontend…", flush=True)
        npm = "npm.cmd" if os.name == "nt" else "npm"
        run([npm, "ci"], source / "frontend", timeout=600)
    print("[1/6] Compilando frontend y preparando archivos para GitHub…", flush=True)
    sys.path.insert(0, str(source))
    from scripts.prepare_github_project import prepare

    prepared = source / "exports" / "github" / "dagflow"
    count, _bytes, bundle = prepare(source, prepared)
    return prepared, count, bundle


def prepared_files(prepared: Path) -> dict[str, Path]:
    files = {
        path.relative_to(prepared).as_posix(): path
        for path in prepared.rglob("*") if path.is_file()
    }
    if not files or "CHANGELOG.md" not in files:
        raise PublishError("La copia preparada está vacía o no contiene CHANGELOG.md.")
    return files


def validate_staged_resume(clone: Path, files: dict[str, Path]) -> None:
    """Resume only a fully staged, byte-for-byte copy left by an interrupted run."""
    staged = git(clone, "diff", "--cached", "--quiet", check=False)
    unstaged = git(clone, "diff", "--quiet", check=False)
    untracked = git(clone, "ls-files", "--others", "--exclude-standard", "-z").stdout
    if staged.returncode != 1 or unstaged.returncode != 0 or untracked:
        raise PublishError(
            "El clon tiene cambios que no son una copia preparada completa. "
            "No se modificó; revísalos manualmente antes de publicar."
        )
    if clone_files(clone) != files.keys():
        raise PublishError("El clon preparado contiene archivos distintos al export filtrado; no se modificó.")
    for relative, source_file in files.items():
        target = clone / relative
        if target.is_symlink() or target.stat().st_size != source_file.stat().st_size \
                or file_digest(target) != file_digest(source_file):
            raise PublishError(f"El clon preparado difiere del export en {relative}; no se modificó.")
    validate_staged_files(clone)
    print("       Se detectó la copia filtrada ya preparada; se retomará el commit.", flush=True)


def clone_files(clone: Path) -> set[str]:
    return {
        relative.as_posix()
        for path in clone.rglob("*")
        if (path.is_file() or path.is_symlink())
        for relative in [path.relative_to(clone)]
        if ".git" not in relative.parts
    }


def file_digest(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def synchronize(clone: Path, files: dict[str, Path]) -> tuple[int, int, list[str]]:
    """Make the clone equal to the filtered copy, preserving its .git folder."""
    tracked_raw = git(clone, "ls-files", "-z").stdout
    tracked = {name for name in tracked_raw.split("\0") if name}
    extra_local = clone_files(clone) - files.keys() - tracked
    harmless_metadata = {
        name for name in extra_local
        if Path(name).name.casefold() in {".ds_store", "thumbs.db", "desktop.ini"}
    }
    unexpected = sorted(extra_local - harmless_metadata)
    if unexpected:
        raise PublishError(
            "El clon contiene archivos ajenos a la copia filtrada; no se borraron: "
            + ", ".join(unexpected[:5])
        )
    for relative in files:
        target = clone / relative
        if target.is_symlink() or any(parent.is_symlink() for parent in target.parents if parent != clone):
            raise PublishError(f"El clon contiene un enlace simbólico en {relative}.")
        if target.exists() and relative not in tracked and not target.is_file():
            raise PublishError(f"Un archivo preparado colisiona con una carpeta local: {relative}.")
        if target.exists() and relative not in tracked:
            raise PublishError(f"Un archivo local no versionado ocupa la ruta {relative}.")

    obsolete = sorted(tracked - files.keys())
    removed = 0
    for relative in [*obsolete, *sorted(harmless_metadata)]:
        target = clone / relative
        if target.is_file() or target.is_symlink():
            target.unlink()
            removed += 1
    copied = 0
    changed: list[str] = []
    for relative, source_file in files.items():
        target = clone / relative
        if (
            target.is_file()
            and target.stat().st_size == source_file.stat().st_size
            and file_digest(target) == file_digest(source_file)
        ):
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source_file, target)
        copied += 1
        changed.append(relative)
    actual = clone_files(clone)
    if actual != files.keys():
        raise PublishError("El contenido del clon no coincide con la copia filtrada después de sincronizar.")
    for relative, source_file in files.items():
        target = clone / relative
        if target.stat().st_size != source_file.stat().st_size or file_digest(target) != file_digest(source_file):
            raise PublishError(f"La copia del archivo {relative} no se pudo verificar.")
    return copied, removed, sorted(set(changed) | set(obsolete))


def stage_prepared_paths(clone: Path, paths: list[str]) -> None:
    """Stage this delivery only, never unrelated local or ignored files."""
    if not paths:
        # An interrupted publication may already have the entire prepared
        # copy staged. Keep that index intact for the pending commit.
        return
    with tempfile.TemporaryDirectory(prefix="dagflow-stage-") as temporary:
        pathspec = Path(temporary) / "paths.bin"
        pathspec.write_bytes(b"\0".join(
            (":(literal)" + path).encode("utf-8") for path in paths
        ) + b"\0")
        git(clone, "add", "-A", f"--pathspec-from-file={pathspec}",
            "--pathspec-file-nul", capture=False)


def validate_staged_files(clone: Path) -> None:
    names = git(clone, "diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z").stdout.split("\0")
    forbidden = [
        name for name in names if name and (
            Path(name).suffix.lower() in {".env", ".key", ".pem", ".p12"}
            or Path(name).name.startswith(".env")
            or (Path(name).suffix.lower() == ".csv" and (
                name not in DOCUMENTED_CSV_SHA256
                or not matches_documented_csv(name, git(clone, "show", f":{name}").stdout.encode("utf-8"))
            ))
        )
    ]
    if forbidden:
        raise PublishError("La preparación incluyó datos o secretos inesperados: " + ", ".join(forbidden[:5]))


def compare_url(branch: str) -> str:
    return f"https://github.com/{EXPECTED_REPOSITORY}/compare/{BASE_BRANCH}...{quote(branch, safe='')}?expand=1"


def create_or_find_pr(clone: Path, branch: str, message: str, bundle: str) -> str | None:
    if not shutil.which("gh"):
        return None
    auth = run(["gh", "auth", "status"], clone, timeout=12, capture=True, check=False)
    if auth.returncode:
        return None
    existing = run(
        ["gh", "pr", "list", "--head", branch, "--base", BASE_BRANCH,
         "--state", "open", "--json", "url"],
        clone, timeout=30, capture=True, check=False,
    )
    if existing.returncode == 0:
        try:
            prs = json.loads(existing.stdout or "[]")
        except json.JSONDecodeError:
            prs = []
        if prs:
            return str(prs[0]["url"])
    body = (
        f"## Resumen\n\n{message}\n\n"
        f"## Verificación\n\n- Frontend compilado y copia estática verificada.\n"
        f"- Bundle: `{bundle[:12]}`.\n"
    )
    with tempfile.TemporaryDirectory(prefix="dagflow-pr-") as temporary:
        body_file = Path(temporary) / "body.md"
        body_file.write_text(body, encoding="utf-8")
        created = run(
            ["gh", "pr", "create", "--base", BASE_BRANCH, "--head", branch,
             "--title", message, "--body-file", str(body_file)],
            clone, timeout=60, capture=True, check=False,
        )
    if created.returncode:
        detail = (created.stderr or created.stdout or "").strip()
        print(f"No se pudo crear el PR con gh: {detail[-500:] or 'sin detalle'}", flush=True)
    return created.stdout.strip() if created.returncode == 0 else None


def publish(source: Path, clone: Path, message: str) -> int:
    dirty = validate_paths(source, clone, allow_staged_resume=True)
    if dirty:
        previous = source / "exports" / "github" / "dagflow"
        if not previous.is_dir():
            raise PublishError("No existe el export anterior para verificar el clon preparado; no se modificó.")
        validate_staged_resume(clone, prepared_files(previous))
    prepared, count, bundle = build_prepared_source(source)
    files = prepared_files(prepared)
    branch = prepare_branch(clone)
    print("[3/6] Sincronizando la carpeta GitHub…", flush=True)
    copied, removed, paths = synchronize(clone, files)
    print(f"       {copied}/{count} archivos copiados; {removed} obsoletos retirados.", flush=True)
    print("[4/6] Revisando y creando el commit…", flush=True)
    stage_prepared_paths(clone, paths)
    git(clone, "diff", "--cached", "--check", capture=False)
    validate_staged_files(clone)
    changes = git(clone, "diff", "--cached", "--quiet", check=False)
    if changes.returncode not in (0, 1):
        raise PublishError("No se pudieron revisar los cambios preparados.")
    if changes.returncode == 1:
        git(clone, "diff", "--cached", "--shortstat", capture=False)
        git(clone, "commit", "-m", message, timeout=90, capture=False)
    else:
        print("       No había archivos nuevos; se continuará con cualquier commit pendiente de push.", flush=True)
    print("[5/6] Publicando la rama…", flush=True)
    git(clone, "push", "-u", "origin", "HEAD", timeout=120, capture=False)
    print("[6/6] Creando o localizando el pull request…", flush=True)
    url = create_or_find_pr(clone, branch, message, bundle)
    if url:
        print(f"\nListo. Pull request a {BASE_BRANCH}: {url}", flush=True)
        return 0
    url = compare_url(branch)
    print("\nLa rama y el commit quedaron publicados; el PR aún no se creó.", flush=True)
    print("Abre este enlace para terminarlo:", flush=True)
    print(url, flush=True)
    webbrowser.open(url)
    print("Para crear el PR automáticamente en futuras ejecuciones, configura gh auth una sola vez.", flush=True)
    return 2


def main() -> int:
    parser = argparse.ArgumentParser(description="Compila Dagflow, actualiza el clon GitHub y crea un PR a main.")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--repo", type=Path, default=DEFAULT_CLONE)
    args = parser.parse_args()
    source, clone = args.source.expanduser().resolve(), args.repo.expanduser().resolve()
    try:
        message = input("Nombre del commit: ").strip()
    except EOFError:
        print("Falta el nombre del commit.", file=sys.stderr)
        return 2
    if not message or "\n" in message or "\r" in message or re.search(r"[\x00-\x1f]", message):
        print("Escribe un nombre de commit en una sola línea.", file=sys.stderr)
        return 2
    try:
        return publish(source, clone, message)
    except (PublishError, OSError) as exc:
        print(f"\nNo se completó la publicación: {exc}", file=sys.stderr)
        print(f"El estado local puede revisarse con: git -C {clone} status", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
