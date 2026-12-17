"""Resolve a Project to a working directory on disk.

For LOCAL projects, the working directory is just `project.local_path`.
For AZURE_DEVOPS projects we clone (or `git pull`) the repo into
`workspaces/project_<id>/` using the project's PAT (or the global one as a fallback).
"""
from __future__ import annotations

import base64
import shutil
import os
import re
import stat
import subprocess
import tempfile
import threading
import time
from pathlib import Path, PurePosixPath, PureWindowsPath
from typing import Callable, Optional
from urllib.parse import quote, urlparse, urlunparse
from weakref import WeakValueDictionary

from git import Git, GitCommandError, GitError, Repo
from sqlalchemy.orm import object_session

from ..config import settings
from ..models.project import Project, ProjectSource


LogFn = Callable[[str, str], None]   # (stream, line)
_SOURCE_LOCKS = WeakValueDictionary()
_SOURCE_LOCKS_GUARD = threading.Lock()


def project_source_lock(project_id: int):
    """Serialize changes to a project checkout and its protection setting."""
    with _SOURCE_LOCKS_GUARD:
        lock = _SOURCE_LOCKS.get(project_id)
        if lock is None:
            lock = threading.RLock()
            _SOURCE_LOCKS[project_id] = lock
        return lock


def _log(log: Optional[LogFn], stream: str, line: str) -> None:
    if log is not None:
        log(stream, line)


def authenticated_url(url: str, pat: Optional[str]) -> str:
    """Inject the PAT as basic-auth into the HTTPS URL.

    Azure DevOps is most reliable with an explicit username and the PAT as
    password. This also disables browser-style interactive auth prompts.
    """
    url = normalize_repo_url(url)
    if not pat:
        return url
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        return url
    username = quote("dagflow", safe="")
    quoted = quote(pat, safe="")
    netloc = f"{username}:{quoted}@{parsed.hostname}"
    if parsed.port:
        netloc += f":{parsed.port}"
    return urlunparse(parsed._replace(netloc=netloc))


def normalize_repo_url(url: str) -> str:
    clean = (url or "").strip().strip('"').strip("'")
    parsed = urlparse(clean)
    if parsed.scheme in {"http", "https"} and parsed.netloc:
        # A browser URL often carries query parameters that are not valid for
        # git clone. The clone URL itself is the path.
        clean = urlunparse(parsed._replace(query="", fragment=""))
    return clean


def _git_env() -> dict[str, str]:
    return {
        "GIT_TERMINAL_PROMPT": "0",
        "GCM_INTERACTIVE": "Never",
    }


def _repo_branch(raw_branch: object) -> str:
    branch = str(raw_branch or "").strip() or "master"
    if branch.startswith("origin/"):
        branch = branch[len("origin/") :]
    try:
        Git().check_ref_format("--branch", branch)
    except GitCommandError as exc:
        raise RuntimeError(f"La rama del repo no es válida: {branch}") from exc
    return branch


def _checkout_remote_branch(repo: Repo, branch: str) -> None:
    remote_ref = f"origin/{branch}"
    try:
        repo.git.rev_parse("--verify", remote_ref)
    except GitCommandError as exc:
        raise RuntimeError(f"La rama '{branch}' no existe en el remoto origin.") from exc

    repo.git.checkout("--force", "-B", branch, remote_ref)
    repo.git.reset("--hard", remote_ref)


def _sanitize_git_error(message: object, *, pat: Optional[str], auth_url: str, public_url: str) -> str:
    text = str(message)
    if pat:
        text = text.replace(pat, "***").replace(quote(pat, safe=""), "***")
    text = text.replace(auth_url, public_url)
    return text


def validate_azure_repo_url(repo_url: str) -> str:
    clean = normalize_repo_url(repo_url)
    parsed = urlparse(clean)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise RuntimeError("La URL del repo debe ser HTTPS. Copia la URL de Clone > HTTPS desde Azure DevOps.")
    if "/_git/" not in parsed.path:
        raise RuntimeError(
            "La URL no parece ser una URL de clonación de Azure DevOps. "
            "Debe contener '/_git/<repo>'. En Azure DevOps usa Repos > Clone > HTTPS."
        )
    return clean


def _project_workdir(project: Project) -> Path:
    return settings.workspaces_dir / f"project_{project.id}"


def prepare_imported_azure_source(project: Project, pat: str) -> None:
    """Prepare an imported repo using the receiver's PAT supplied for this import."""
    target = _project_workdir(project)
    has_checkout = (target / ".git").is_dir()
    public_url = validate_azure_repo_url(project.repo_url or "")
    parsed = urlparse(public_url)
    host = parsed.hostname or ""
    if (parsed.scheme != "https" or parsed.username is not None or parsed.port not in (None, 443)
            or not (host == "dev.azure.com" or host.endswith(".visualstudio.com"))):
        raise RuntimeError("Revisa la URL y usa Preparar origen para clonar este servidor desde Proyectos.")
    if not pat:
        if has_checkout and project.azure_pat:
            return
        raise RuntimeError("Agrega tu PAT de Azure DevOps y usa Preparar origen desde Proyectos.")

    branch = _repo_branch(project.repo_branch)
    credential = base64.b64encode(f"dagflow:{pat}".encode()).decode("ascii")
    env = {
        **_git_env(),
        # Ignore Git URL rewrites and send the PAT only to the validated HTTPS host.
        "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_PARAMETERS": "",
        "GIT_CONFIG_COUNT": "2",
        "GIT_CONFIG_KEY_0": f"http.https://{parsed.netloc}/.extraHeader",
        "GIT_CONFIG_VALUE_0": f"Authorization: Basic {credential}",
        "GIT_CONFIG_KEY_1": "http.followRedirects", "GIT_CONFIG_VALUE_1": "false",
    }
    if has_checkout:
        # Verify a replacement PAT without touching an existing working tree.
        _run_import_git(["ls-remote", "--exit-code", "--heads", "--", public_url, f"refs/heads/{branch}"], env)
        return
    if target.exists():
        raise RuntimeError("La carpeta de trabajo está incompleta. Usa Preparar origen desde Proyectos.")
    target.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=f".{target.name}-", dir=target.parent))
    try:
        _run_import_git(["clone", "--branch", branch, "--", public_url, str(staging)], env)
        try:
            staging.rename(target)
        except OSError:
            if not (target / ".git").is_dir():
                raise
    finally:
        _remove_tree_robust(staging)


def _run_import_git(args: list[str], env: dict[str, str]) -> None:
    try:
        result = subprocess.run(
            [Git.GIT_PYTHON_GIT_EXECUTABLE, *args], env={**os.environ, **env},
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60,
        )
    except subprocess.TimeoutExpired:
        raise RuntimeError("Se agotó el tiempo de conexión a Azure DevOps. Puedes reintentar desde Proyectos.") from None
    if result.returncode:
        raise RuntimeError("No se pudo acceder al repositorio. Revisa el PAT y la rama en Proyectos.")


def get_managed_project_workdir(project: Project) -> Optional[Path]:
    """Return Dagflow-owned source copy, if the project has one.

    Ordinary local folders belong to the user. Imported local source and Azure
    clones live in Dagflow's workspace area and can be cleaned up on deletion.
    """
    if project.source == ProjectSource.AZURE_DEVOPS:
        return _project_workdir(project)
    if project.source == ProjectSource.LOCAL and project.local_path:
        path = Path(project.local_path).expanduser().resolve()
        imported_root = (settings.workspaces_dir / "imported_projects").resolve()
        if path.parent == imported_root and path.name.startswith(f"project_{project.id}_"):
            return path
    return None


def _make_path_writable(path: str | Path) -> None:
    """Best effort chmod for Windows Git files that are often read-only."""
    target = Path(path)
    try:
        mode = target.stat().st_mode
    except OSError:
        return

    writable_mode = mode | stat.S_IREAD | stat.S_IWRITE
    if target.is_dir():
        writable_mode |= stat.S_IEXEC
    try:
        os.chmod(target, writable_mode)
    except OSError:
        return


def _rmtree_onerror(func, path, exc_info) -> None:  # type: ignore[no-untyped-def]
    """shutil.rmtree callback that clears read-only bits and retries once."""
    _make_path_writable(path)
    func(path)


def _remove_tree_robust(path: Path) -> None:
    """Remove a directory tree with Windows-friendly retries.

    Azure DevOps clones contain Git pack/index files that can be read-only or
    briefly held by antivirus/Git. A direct shutil.rmtree is too brittle on
    Windows, so we clear writable flags and retry before surfacing the error.
    """
    last_error: OSError | None = None
    for attempt in range(4):
        if not path.exists():
            return
        try:
            shutil.rmtree(path, onerror=_rmtree_onerror)
            return
        except FileNotFoundError:
            return
        except OSError as exc:
            last_error = exc
            if attempt < 3:
                time.sleep(0.25 * (attempt + 1))

    if last_error is not None:
        raise last_error


def _remove_tree_or_quarantine(path: Path, workspaces_root: Path) -> None:
    """Remove a managed tree or move it away from the active workspace.

    If Windows still has a short-lived lock after retries, renaming the clone to
    a trash folder lets the user action complete while keeping future project
    IDs from reusing a dirty workspace. Best-effort trash cleanup follows.
    """
    try:
        _remove_tree_robust(path)
        return
    except OSError as first_error:
        if not path.exists():
            return
        trash_root = workspaces_root / ".trash"
        trash_root.mkdir(parents=True, exist_ok=True)
        trash_target = trash_root / f"{path.name}.deleted-{int(time.time())}"
        try:
            path.rename(trash_target)
        except OSError:
            raise first_error
        try:
            _remove_tree_robust(trash_target)
        except OSError:
            # The active project is already gone. Keep the quarantined copy for
            # manual cleanup instead of blocking the user's delete action.
            return


def delete_managed_project_copy(project: Project) -> Optional[Path]:
    """Delete the Dagflow-managed project copy and return the removed path."""
    target = get_managed_project_workdir(project)
    if target is None or not target.exists():
        return None

    workspaces_root = settings.workspaces_dir.resolve()
    resolved_target = target.resolve()
    try:
        resolved_target.relative_to(workspaces_root)
    except ValueError:
        raise RuntimeError(f"Refusing to delete path outside Dagflow workspaces: {resolved_target}") from None

    _remove_tree_or_quarantine(resolved_target, workspaces_root)
    return resolved_target


def get_project_source_status(project: Project) -> dict[str, object]:
    """Return source availability without cloning, pulling, or touching remotes."""
    source = project.source.value if hasattr(project.source, "value") else str(project.source)

    if project.source == ProjectSource.LOCAL:
        if not project.local_path:
            return {
                "source": source,
                "prepared": False,
                "path": None,
                "error": f"Project '{project.name}' has source=local but no local_path set.",
            }
        try:
            path = _resolve_local_project_path(project.local_path)
        except RuntimeError as exc:
            return {"source": source, "prepared": False, "path": project.local_path, "error": str(exc)}
        return {"source": source, "prepared": True, "path": str(path), "error": None}

    if project.source == ProjectSource.AZURE_DEVOPS:
        target = _project_workdir(project)
        if not project.repo_url:
            return {
                "source": source,
                "prepared": False,
                "path": str(target),
                "error": f"Project '{project.name}' has source=azure_devops but no repo_url.",
            }
        try:
            public_url = validate_azure_repo_url(project.repo_url)
        except RuntimeError as exc:
            return {"source": source, "prepared": False, "path": str(target), "error": str(exc)}
        has_credentials = bool(project.azure_pat or settings.azure_devops_pat)
        prepared = target.exists() and (target / ".git").exists()
        protected = bool(project.preserve_local_source)
        return {
            "source": source,
            "prepared": prepared,
            "path": str(target),
            "repo_url": public_url,
            "branch": project.repo_branch or "master",
            "has_credentials": has_credentials,
            "preserve_local_source": protected,
            "error": None if has_credentials or (prepared and protected)
            else "Falta configurar un PAT para clonar este repositorio.",
        }

    return {
        "source": source,
        "prepared": False,
        "path": None,
        "error": f"Unsupported project source: {project.source}",
    }


def _looks_like_windows_path(value: str) -> bool:
    return bool(re.match(r"^[A-Za-z]:[\\/]", value)) or "\\" in value


def _map_local_project_path(raw_path: str) -> Optional[Path]:
    host_root = settings.local_projects_host_root
    container_root = settings.local_projects_container_root
    if not host_root or not container_root:
        return None

    try:
        if _looks_like_windows_path(raw_path) or _looks_like_windows_path(host_root):
            source = PureWindowsPath(raw_path)
            root = PureWindowsPath(host_root)
            source_parts = [part.lower() for part in source.parts]
            root_parts = [part.lower() for part in root.parts]
            if source_parts[: len(root_parts)] != root_parts:
                return None
            relative_parts = source.parts[len(root.parts) :]
            return Path(container_root).joinpath(*relative_parts)

        source = PurePosixPath(str(Path(raw_path).expanduser()))
        root = PurePosixPath(str(Path(host_root).expanduser()))
        relative = source.relative_to(root)
        return Path(container_root).joinpath(*relative.parts)
    except (TypeError, ValueError):
        return None


def _resolve_local_project_path(raw_path: str) -> Path:
    original = Path(raw_path).expanduser()
    mapped = _map_local_project_path(raw_path)
    candidates = [candidate for candidate in (mapped, original) if candidate is not None]

    for candidate in candidates:
        if candidate.exists():
            return candidate

    checked = ", ".join(str(candidate) for candidate in candidates)
    raise RuntimeError(f"Local path does not exist: {raw_path}. Checked: {checked}")


def get_project_workdir(
    project: Project,
    *,
    log: Optional[LogFn] = None,
    force_refresh: bool = False,
) -> Path:
    """Return a Path to the project source. Clone/pull if needed."""
    if project.source == ProjectSource.LOCAL:
        if not project.local_path:
            raise RuntimeError(f"Project '{project.name}' has source=local but no local_path set.")
        path = _resolve_local_project_path(project.local_path)
        _log(log, "system", f"[dagflow] Using local source: {path}")
        return path

    if project.source == ProjectSource.AZURE_DEVOPS:
        with project_source_lock(project.id):
            db = object_session(project)
            if db is not None and project.id is not None:
                db.refresh(project, attribute_names=["preserve_local_source"])
            return _azure_project_workdir(project, log=log, force_refresh=force_refresh)

    raise RuntimeError(f"Unsupported project source: {project.source}")


def _clone_workspace(target: Path, auth_url: str, branch: str) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=f".{target.name}-", dir=target.parent))
    backup = staging.with_name(f"{staging.name}-previous")
    try:
        Repo.clone_from(auth_url, str(staging), branch=branch, env=_git_env()).close()
        if target.exists():
            target.rename(backup)
        try:
            staging.rename(target)
        except OSError:
            if backup.exists():
                backup.rename(target)
            raise
        if backup.exists():
            _remove_tree_or_quarantine(backup, settings.workspaces_dir.resolve())
    finally:
        _remove_tree_robust(staging)


def _azure_project_workdir(project: Project, *, log: Optional[LogFn], force_refresh: bool) -> Path:
    target = _project_workdir(project)
    if project.preserve_local_source and target.exists():
        if not (target / ".git").exists():
            raise RuntimeError("La copia local protegida está incompleta. Revísala antes de sincronizar con Azure.")
        _log(log, "system", "[dagflow] Usando la copia local protegida del proyecto.")
        return target

    if not project.repo_url:
        raise RuntimeError(f"Project '{project.name}' has source=azure_devops but no repo_url.")
    public_url = validate_azure_repo_url(project.repo_url)
    pat = project.azure_pat or settings.azure_devops_pat
    if not pat:
        raise RuntimeError(
            f"Project '{project.name}' requires an Azure DevOps PAT "
            "(set per-project or via AZURE_DEVOPS_PAT in .env)."
        )
    branch = _repo_branch(project.repo_branch)
    auth_url = authenticated_url(public_url, pat)
    clone = force_refresh or not (target / ".git").exists()
    try:
        if clone:
            _log(log, "system", f"[dagflow] Cloning {public_url} (branch {branch}) ...")
            _clone_workspace(target, auth_url, branch)
            _log(log, "system", f"[dagflow] Clone complete: {target}")
        else:
            _log(log, "system", f"[dagflow] Updating existing clone at {target} ...")
            with Repo(str(target)) as repo:
                repo.git.update_environment(**_git_env())
                repo.remotes.origin.set_url(auth_url)
                repo.git.fetch("--all", "--prune")
                _checkout_remote_branch(repo, branch)
            _log(log, "system", f"[dagflow] Workspace updated on branch {branch}.")
    except (GitError, RuntimeError, OSError) as exc:
        msg = _sanitize_git_error(exc, pat=pat, auth_url=auth_url, public_url=public_url)
        action = "clone" if clone else "pull"
        raise RuntimeError(f"git {action} failed: {msg}") from None
    return target
