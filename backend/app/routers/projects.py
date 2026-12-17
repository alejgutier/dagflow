from __future__ import annotations

import io
import json
import logging
import platform
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..auth import get_current_user
from .. import crud
from ..crud import projects as crud_projects
from ..database import get_db
from ..models.project import ProjectSource
from ..models.user import User
from ..schemas.project_orchestrator import (
    ProjectOrchestratorFileRead,
    ProjectOrchestratorFileValidate,
    ProjectOrchestratorFileWrite,
    ProjectOrchestratorRead,
    ProjectOrchestratorSourceRead,
    ProjectOrchestratorSourceValidate,
    ProjectOrchestratorSourceValidation,
    ProjectOrchestratorSourceWrite,
    ProjectOrchestratorSqlFragment,
    ProjectOrchestratorSqlWrite,
    ProjectOrchestratorStudio,
    ProjectOrchestratorTreeCreateFile,
    ProjectOrchestratorTreeEntryPath,
    ProjectOrchestratorTreeFileRead,
    ProjectOrchestratorTreeMutationRead,
    ProjectOrchestratorTreeRead,
    ProjectOrchestratorTreeReveal,
    ProjectOrchestratorTreeRenameEntry,
    ProjectOrchestratorUpdate,
    ProjectSourceReplaceRequest,
    ProjectSourceReplaceResult,
    ProjectSourceMatch,
    ProjectSourceMatchPageRequest,
    ProjectSourceSearchRequest,
    ProjectSourceSearchResult,
    ProjectSourceUndoInfo,
    ProjectSourceUndoRequest,
)
from ..schemas.project import ProjectCreate, ProjectRead, ProjectUpdate
from ..services import project_orchestrator, project_orchestrator_studio, project_source_search
from ..services.local_resource_policy import (
    assert_server_local_resource_allowed,
    can_use_server_local_resources,
    remote_project_source_status,
)
from ..services.native_dialog import (
    can_spawn_python_tk_dialog,
    hidden_window_subprocess_kwargs,
    is_native_dialog_cancelled,
    native_dialog_initial_directory,
    windows_dialog_environment,
    windows_owned_dialog_script,
)
from ..engine import source_manager
from ..engine.external_python import resolve_python
from ..services.python_script_runtime import prepare_python_script_source

router = APIRouter(prefix="/api/projects", tags=["projects"])

PYTHON_SCRIPT_EDITOR_MAX_BYTES = 5 * 1024 * 1024


class LocalPythonFileRead(BaseModel):
    path: str
    content: str
    encoding: str = "utf-8"
    bytes: int
    modified_at: float | None = None


class LocalPythonFileSave(BaseModel):
    path: str = Field(min_length=1)
    content: str = Field(default="")


class LocalPythonCompile(BaseModel):
    path: str = Field(default="")
    content: str = Field(default="")


class LocalPythonCompileResult(BaseModel):
    ok: bool
    path: str
    output: str
    line: int | None = None
    column: int | None = None
    message: str | None = None
    checked_at: float


class PythonPackageInstall(BaseModel):
    packages: list[str] = Field(default_factory=list)
    upgrade: bool = False


class PythonPackageInstallResult(BaseModel):
    ok: bool
    packages: list[str]
    return_code: int
    command: list[str]
    output: str
    installed_at: float


class PythonInstalledPackage(BaseModel):
    name: str
    version: str


class PythonPackageListResult(BaseModel):
    ok: bool
    packages: list[PythonInstalledPackage]
    return_code: int
    command: list[str]
    output: str
    listed_at: float


PYTHON_PACKAGE_SPEC_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.\-\[\],<>=!~]*$")


def _default_documents_dir() -> Path:
    documents = Path.home() / "Documents"
    return documents if documents.exists() and documents.is_dir() else Path.home()


def _python_editor_path(raw_path: str, *, must_exist: bool, create_parent: bool = False) -> Path:
    text = str(raw_path or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Debes indicar la ruta del archivo .py.")
    requested = Path(text).expanduser()
    if not requested.is_absolute():
        requested = _default_documents_dir() / requested
    try:
        resolved = requested.resolve()
    except OSError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if resolved.suffix.lower() != ".py":
        raise HTTPException(status_code=400, detail="El editor Python solo permite archivos .py.")
    if must_exist:
        if not resolved.is_file():
            raise HTTPException(status_code=404, detail=f"No existe el archivo .py: {resolved}")
    else:
        if resolved.exists() and not resolved.is_file():
            raise HTTPException(status_code=400, detail=f"La ruta no apunta a un archivo: {resolved}")
        if create_parent:
            try:
                resolved.parent.mkdir(parents=True, exist_ok=True)
            except OSError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
        if not resolved.parent.exists() or not resolved.parent.is_dir():
            raise HTTPException(status_code=400, detail=f"La carpeta destino no existe: {resolved.parent}")
    return resolved


def _clean_python_package_specs(packages: list[str]) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in packages:
        for part in str(raw or "").replace("\n", ",").split(","):
            text = part.strip()
            if not text:
                continue
            if len(text) > 160 or not PYTHON_PACKAGE_SPEC_RE.match(text):
                raise HTTPException(
                    status_code=400,
                    detail=(
                        "Paquete no permitido. Usa nombres/versiones simples, por ejemplo "
                        "pandas, openpyxl o scikit-learn==1.3.2."
                    ),
                )
            key = text.lower()
            if key in seen:
                continue
            seen.add(key)
            cleaned.append(text)
    if len(cleaned) > 20:
        raise HTTPException(status_code=400, detail="Instala máximo 20 paquetes por solicitud.")
    return cleaned


def _python_file_response(path: Path, content: str) -> LocalPythonFileRead:
    try:
        stat = path.stat()
    except OSError:
        stat = None
    return LocalPythonFileRead(
        path=str(path),
        content=content,
        bytes=len(content.encode("utf-8")),
        modified_at=stat.st_mtime if stat else None,
    )


@router.get("", response_model=list[ProjectRead])
def list_projects(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    return crud_projects.list_projects(db, owner_id=user.id)


@router.get("/overview")
def project_overview(
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not can_use_server_local_resources(user, request):
        return {}
    overview = {}
    for project in crud_projects.list_projects(db, owner_id=user.id):
        source = None
        orchestrator = None
        error = None
        try:
            source = source_manager.get_project_source_status(project)
            if source.get("prepared"):
                orchestrator = project_orchestrator.read_orchestrator_overview(project, source)
        except (HTTPException, OSError, ValueError, RuntimeError):
            logging.getLogger(__name__).warning("Could not read project %s overview", project.id, exc_info=True)
            error = "No se pudo comprobar el estado del proyecto."
        overview[project.id] = {
            "source": {key: source.get(key) for key in ("prepared", "error")} if source is not None else None,
            "orchestrator": orchestrator,
            "error": error,
        }
    return overview


@router.post("", response_model=ProjectRead, status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if crud_projects.get_project_by_name(db, payload.name, owner_id=user.id):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A project named '{payload.name}' already exists.",
        )
    return crud_projects.create_project(db, payload, owner_id=user.id)


@router.get("/browse-directories")
def browse_directories(
    request: Request,
    path: str | None = Query(default=None),
    user: User = Depends(get_current_user),
):
    """Browse local directories from the machine running Dagflow.

    Browsers do not expose absolute filesystem paths reliably, so the app uses
    this local backend explorer to select project folders.
    """
    assert_server_local_resource_allowed(
        user,
        request,
        action="explorar carpetas locales del servidor",
    )
    requested = Path(path or str(Path.home())).expanduser()
    try:
        current = requested.resolve()
    except OSError:
        current = Path.home().resolve()
    if not current.exists() or not current.is_dir():
        current = Path.home().resolve()

    entries = []
    error = None
    try:
        for item in current.iterdir():
            try:
                if not item.is_dir():
                    continue
                entries.append(
                    {
                        "name": item.name,
                        "path": str(item.resolve()),
                        "hidden": item.name.startswith("."),
                    }
                )
            except OSError:
                continue
    except OSError as exc:
        error = str(exc)

    entries.sort(key=lambda entry: (entry["hidden"], entry["name"].lower()))
    parent = current.parent if current.parent != current else None
    home = Path.home().resolve()
    return {
        "current_path": str(current),
        "parent_path": str(parent) if parent else None,
        "home_path": str(home),
        "entries": entries,
        "error": error,
    }


@router.post("/pick-directory")
def pick_directory(
    request: Request,
    initial_path: str | None = None,
    user: User = Depends(get_current_user),
):
    """Open the native OS folder picker and return the selected local path."""
    assert_server_local_resource_allowed(
        user,
        request,
        action="abrir selector de carpetas en el servidor",
    )
    initial_arg = native_dialog_initial_directory(initial_path)
    system = platform.system().lower()
    prompt = "Selecciona la carpeta del proyecto"

    tk_script = r"""
import sys
import tkinter as tk
from tkinter import filedialog

initial = sys.argv[1] if len(sys.argv) > 1 else ""
root = tk.Tk()
root.withdraw()
root.attributes("-topmost", True)
selected = filedialog.askdirectory(
    title="Selecciona la carpeta del proyecto",
    initialdir=initial or None,
    mustexist=True,
)
root.destroy()
if selected:
    print(selected)
    sys.exit(0)
sys.exit(2)
"""

    try:
        if can_spawn_python_tk_dialog():
            result = subprocess.run(
                [sys.executable, "-c", tk_script, initial_arg],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
                **hidden_window_subprocess_kwargs(),
            )
            if result.returncode == 0 and (result.stdout or "").strip():
                return {
                    "path": (result.stdout or "").strip(),
                    "cancelled": False,
                    "error": None,
                }
            if result.returncode == 2:
                return {"path": None, "cancelled": True, "error": None}

        if system == "darwin":
            script = """
on run argv
  set thePrompt to item 1 of argv
  set initialPath to item 2 of argv
  if initialPath is not "" then
    set chosenFolder to choose folder with prompt thePrompt default location (POSIX file initialPath)
  else
    set chosenFolder to choose folder with prompt thePrompt
  end if
  return POSIX path of chosenFolder
end run
"""
            result = subprocess.run(
                ["osascript", "-e", script, prompt, initial_arg],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
            )
        elif system == "windows":
            script = windows_owned_dialog_script(r"""
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = "Selecciona la carpeta del proyecto"
$dialog.CheckFileExists = $false
$dialog.CheckPathExists = $true
$dialog.ValidateNames = $false
$dialog.AddExtension = $false
$dialog.Multiselect = $false
$dialog.AutoUpgradeEnabled = $true
$dialog.FileName = "Seleccionar esta carpeta"
$dialog.Filter = "Carpetas|*.dagflow-folder"
if ($env:DAGFLOW_DIALOG_INITIAL_DIRECTORY -and (Test-Path -LiteralPath $env:DAGFLOW_DIALOG_INITIAL_DIRECTORY -PathType Container)) {
  $dialog.InitialDirectory = $env:DAGFLOW_DIALOG_INITIAL_DIRECTORY
}
$result = Show-DagflowNativeDialog $dialog
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  $selectedPath = $dialog.FileName
  if (-not (Test-Path -LiteralPath $selectedPath -PathType Container)) {
    $selectedPath = Split-Path -Parent $selectedPath
  }
  if ($selectedPath -and (Test-Path -LiteralPath $selectedPath -PathType Container)) {
    Write-Output $selectedPath
    exit 0
  }
}
exit 2
""")
            powershell = shutil.which("powershell") or shutil.which("powershell.exe") or shutil.which("pwsh")
            if not powershell:
                return {
                    "path": None,
                    "cancelled": False,
                    "error": "No se encontró PowerShell para abrir el selector de carpetas.",
                }
            result = subprocess.run(
                [powershell, "-NoProfile", "-STA", "-Command", script],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
                env=windows_dialog_environment(initial_directory=initial_arg),
                **hidden_window_subprocess_kwargs(),
            )
        elif shutil.which("zenity"):
            cmd = ["zenity", "--file-selection", "--directory", f"--title={prompt}"]
            if initial_arg:
                cmd.append(f"--filename={initial_arg.rstrip('/')}/")
            result = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
            )
        elif shutil.which("kdialog"):
            cmd = ["kdialog", "--getexistingdirectory", initial_arg or str(Path.home())]
            result = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
            )
        else:
            return {
                "path": None,
                "cancelled": False,
                "error": "No hay un selector nativo disponible en este sistema.",
            }
    except subprocess.TimeoutExpired:
        return {"path": None, "cancelled": True, "error": "Selección cancelada por timeout."}
    except OSError as exc:
        return {"path": None, "cancelled": False, "error": str(exc)}

    selected = (result.stdout or "").strip()
    if result.returncode == 0 and selected:
        return {"path": selected, "cancelled": False, "error": None}
    if is_native_dialog_cancelled(
        result.returncode,
        system=system,
        stderr=result.stderr or "",
    ):
        return {"path": None, "cancelled": True, "error": None}
    return {
        "path": None,
        "cancelled": False,
        "error": (result.stderr or result.stdout or "No se pudo abrir el selector.").strip(),
    }


@router.post("/pick-python-file")
def pick_python_file(
    request: Request,
    initial_path: str | None = Query(default=None),
    user: User = Depends(get_current_user),
):
    """Open the native OS file picker and return a local Python script path."""
    assert_server_local_resource_allowed(
        user,
        request,
        action="abrir selector de scripts Python en el servidor",
    )
    initial_arg = native_dialog_initial_directory(initial_path)
    system = platform.system().lower()
    prompt = "Selecciona un script Python"

    tk_script = r"""
import sys
import tkinter as tk
from tkinter import filedialog

initial = sys.argv[1] if len(sys.argv) > 1 else ""
root = tk.Tk()
root.withdraw()
root.attributes("-topmost", True)
selected = filedialog.askopenfilename(
    title="Selecciona un script Python",
    initialdir=initial or None,
    filetypes=[("Python files", "*.py"), ("All files", "*.*")],
)
root.destroy()
if selected:
    print(selected)
    sys.exit(0)
sys.exit(2)
"""

    try:
        if can_spawn_python_tk_dialog():
            result = subprocess.run(
                [sys.executable, "-c", tk_script, initial_arg],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
                **hidden_window_subprocess_kwargs(),
            )
            if result.returncode == 0 and (result.stdout or "").strip():
                return {"path": result.stdout.strip(), "cancelled": False, "error": None}
            if result.returncode == 2:
                return {"path": None, "cancelled": True, "error": None}

        if system == "darwin":
            script = """
on run argv
  set thePrompt to item 1 of argv
  set initialPath to item 2 of argv
  if initialPath is not "" then
    set chosenFile to choose file with prompt thePrompt default location (POSIX file initialPath) of type {"py"}
  else
    set chosenFile to choose file with prompt thePrompt of type {"py"}
  end if
  return POSIX path of chosenFile
end run
"""
            result = subprocess.run(
                ["osascript", "-e", script, prompt, initial_arg],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
            )
        elif system == "windows":
            script = windows_owned_dialog_script(r"""
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = "Selecciona un script Python"
$dialog.Filter = "Python files (*.py)|*.py|All files (*.*)|*.*"
$dialog.AutoUpgradeEnabled = $true
if ($env:DAGFLOW_DIALOG_INITIAL_DIRECTORY -and (Test-Path -LiteralPath $env:DAGFLOW_DIALOG_INITIAL_DIRECTORY)) {
  $path = Get-Item -LiteralPath $env:DAGFLOW_DIALOG_INITIAL_DIRECTORY
  if ($path.PSIsContainer) { $dialog.InitialDirectory = $path.FullName }
  else { $dialog.InitialDirectory = $path.DirectoryName }
}
$result = Show-DagflowNativeDialog $dialog
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  Write-Output $dialog.FileName
  exit 0
}
exit 2
""")
            powershell = shutil.which("powershell") or shutil.which("powershell.exe") or shutil.which("pwsh")
            if not powershell:
                return {
                    "path": None,
                    "cancelled": False,
                    "error": "No se encontró PowerShell para abrir el selector de archivos.",
                }
            result = subprocess.run(
                [powershell, "-NoProfile", "-STA", "-Command", script],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
                env=windows_dialog_environment(initial_directory=initial_arg),
                **hidden_window_subprocess_kwargs(),
            )
        elif shutil.which("zenity"):
            cmd = [
                "zenity",
                "--file-selection",
                f"--title={prompt}",
                "--file-filter=Python files | *.py",
            ]
            if initial_arg:
                cmd.append(f"--filename={initial_arg}")
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=300, check=False)
        elif shutil.which("kdialog"):
            result = subprocess.run(
                ["kdialog", "--getopenfilename", initial_arg or str(Path.home()), "*.py"],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
            )
        else:
            return {
                "path": None,
                "cancelled": False,
                "error": "No hay un selector nativo disponible en este sistema.",
            }
    except subprocess.TimeoutExpired:
        return {"path": None, "cancelled": True, "error": "Selección cancelada por timeout."}
    except OSError as exc:
        return {"path": None, "cancelled": False, "error": str(exc)}

    selected = (result.stdout or "").strip()
    if result.returncode == 0 and selected:
        return {"path": selected, "cancelled": False, "error": None}
    if is_native_dialog_cancelled(
        result.returncode,
        system=system,
        stderr=result.stderr or "",
    ):
        return {"path": None, "cancelled": True, "error": None}
    return {
        "path": None,
        "cancelled": False,
        "error": (result.stderr or result.stdout or "No se pudo abrir el selector.").strip(),
    }


@router.post("/pick-file")
def pick_file(
    request: Request,
    initial_path: str | None = Query(default=None),
    extensions: str | None = Query(default=None),
    multiple: bool = False,
    user: User = Depends(get_current_user),
):
    """Open the native OS file picker and return a local file path."""
    assert_server_local_resource_allowed(
        user,
        request,
        action="abrir selector de archivos en el servidor",
    )
    allowed = [
        item.strip().lower().lstrip(".")
        for item in (extensions or "").split(",")
        if item.strip()
    ]
    initial_arg = native_dialog_initial_directory(initial_path)
    system = platform.system().lower()
    prompt = "Selecciona un archivo"
    # An empty pattern means truly unrestricted. In particular, macOS native
    # dialogs may interpret both ``*.*`` and ``*`` as file-type identifiers
    # instead of wildcards and render valid files disabled.
    patterns = " ".join(f"*.{ext}" for ext in allowed) if allowed else ""
    label = "Data files" if allowed else "All files"

    def selection(output: str) -> dict:
        if multiple:
            paths = output.strip("\r\n").splitlines()
            return {"path": paths[0], "paths": paths, "cancelled": False, "error": None}
        return {"path": output.strip(), "cancelled": False, "error": None}

    tk_script = r"""
import sys
import tkinter as tk
from tkinter import filedialog

initial = sys.argv[1] if len(sys.argv) > 1 else ""
label = sys.argv[2] if len(sys.argv) > 2 else "All files"
patterns = sys.argv[3] if len(sys.argv) > 3 else ""
root = tk.Tk()
root.withdraw()
root.attributes("-topmost", True)
options = dict(
    title="Selecciona un archivo",
    initialdir=initial or None,
)
if patterns:
    options["filetypes"] = [(label, patterns), ("All files", "*")]
multiple = sys.argv[4] == "1"
selected = filedialog.askopenfilenames(**options) if multiple else filedialog.askopenfilename(**options)
root.destroy()
if selected:
    print("\n".join(selected) if multiple else selected)
    sys.exit(0)
sys.exit(2)
"""

    try:
        # AppleScript's choose-file panel is the reliable unrestricted picker
        # on macOS. Do not route this generic action through Tk there.
        if can_spawn_python_tk_dialog() and system != "darwin":
            result = subprocess.run(
                [sys.executable, "-c", tk_script, initial_arg, label, patterns, "1" if multiple else "0"],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
                **hidden_window_subprocess_kwargs(),
            )
            if result.returncode == 0 and (result.stdout or "").strip():
                return selection(result.stdout)
            if result.returncode == 2:
                return {"path": None, "cancelled": True, "error": None}

        if system == "darwin":
            type_clause = ""
            if allowed:
                quoted = ", ".join(f'"{ext}"' for ext in allowed)
                type_clause = f" of type {{{quoted}}}"
            multiple_clause = " with multiple selections allowed" if multiple else ""
            format_selection = """
  set pathLines to {}
  repeat with selectedItem in chosenFile
    set end of pathLines to POSIX path of selectedItem
  end repeat
  set AppleScript's text item delimiters to ASCII character 10
  return pathLines as text
""" if multiple else "return POSIX path of chosenFile"
            script = f"""
on run argv
  set thePrompt to item 1 of argv
  set initialPath to item 2 of argv
  if initialPath is not "" then
    set chosenFile to choose file with prompt thePrompt default location (POSIX file initialPath){type_clause}{multiple_clause}
  else
    set chosenFile to choose file with prompt thePrompt{type_clause}{multiple_clause}
  end if
  {format_selection}
end run
"""
            result = subprocess.run(
                ["osascript", "-e", script, prompt, initial_arg],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
            )
        elif system == "windows":
            filter_text = "All files (*.*)|*.*"
            if allowed:
                win_patterns = ";".join(f"*.{ext}" for ext in allowed)
                filter_text = f"Data files ({win_patterns})|{win_patterns}|All files (*.*)|*.*"
            script = windows_owned_dialog_script(r"""
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = "Selecciona un archivo"
$dialog.Filter = $env:DAGFLOW_DIALOG_FILTER
$dialog.AutoUpgradeEnabled = $true
$dialog.Multiselect = $env:DAGFLOW_DIALOG_MULTIPLE -eq "1"
if ($env:DAGFLOW_DIALOG_INITIAL_DIRECTORY -and (Test-Path -LiteralPath $env:DAGFLOW_DIALOG_INITIAL_DIRECTORY -PathType Container)) {
  $dialog.InitialDirectory = $env:DAGFLOW_DIALOG_INITIAL_DIRECTORY
}
$result = Show-DagflowNativeDialog $dialog
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  if ($dialog.Multiselect) {
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    Write-Output $dialog.FileNames
  } else {
    Write-Output $dialog.FileName
  }
  exit 0
}
exit 2
""")
            powershell = shutil.which("powershell") or shutil.which("powershell.exe") or shutil.which("pwsh")
            if not powershell:
                return {"path": None, "cancelled": False, "error": "No se encontró PowerShell para abrir el selector."}
            result = subprocess.run(
                [powershell, "-NoProfile", "-STA", "-Command", script],
                capture_output=True,
                text=True,
                **({"encoding": "utf-8"} if multiple else {}),
                timeout=300,
                check=False,
                env=windows_dialog_environment(
                    initial_directory=initial_arg,
                    filter=filter_text,
                    multiple="1" if multiple else "",
                ),
                **hidden_window_subprocess_kwargs(),
            )
        elif shutil.which("zenity"):
            cmd = ["zenity", "--file-selection", f"--title={prompt}"]
            if multiple:
                cmd.extend(["--multiple", "--separator=\n"])
            if initial_arg:
                cmd.append(f"--filename={initial_arg}")
            if allowed:
                cmd.append(f"--file-filter={label} | {patterns}")
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=300, check=False)
        elif shutil.which("kdialog"):
            result = subprocess.run(
                ["kdialog", "--getopenfilename", initial_arg or str(Path.home()), patterns or "*", *(["--multiple", "--separate-output"] if multiple else [])],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
            )
        else:
            return {"path": None, "cancelled": False, "error": "No hay un selector nativo disponible en este sistema."}
    except subprocess.TimeoutExpired:
        return {"path": None, "cancelled": True, "error": "Selección cancelada por timeout."}
    except OSError as exc:
        return {"path": None, "cancelled": False, "error": str(exc)}

    selected = (result.stdout or "").strip()
    if result.returncode == 0 and selected:
        return selection(result.stdout)
    if is_native_dialog_cancelled(
        result.returncode,
        system=system,
        stderr=result.stderr or "",
    ):
        return {"path": None, "cancelled": True, "error": None}
    return {
        "path": None,
        "cancelled": False,
        "error": (result.stderr or result.stdout or "No se pudo abrir el selector.").strip(),
    }


@router.get("/pick-save-file")
@router.post("/pick-save-file")
def pick_save_file(
    request: Request,
    initial_path: str | None = Query(default=None),
    extension: str | None = Query(default=None),
    user: User = Depends(get_current_user),
):
    """Open the native OS save dialog and return the chosen local file path."""
    assert_server_local_resource_allowed(
        user,
        request,
        action="abrir selector de guardado en el servidor",
    )
    ext = (extension or "").strip().lower().lstrip(".")
    default_dir = _default_documents_dir()
    if initial_path:
        initial = Path(initial_path).expanduser()
        if not initial.is_absolute():
            initial = default_dir / initial
    else:
        initial = default_dir / (f"output.{ext}" if ext else "output")
    initial_dir = initial.parent if initial.parent.exists() else default_dir
    initial_file = initial.name
    system = platform.system().lower()
    prompt = "Guardar archivo Python" if ext == "py" else "Guardar archivo ETL"

    tk_script = r"""
import sys
import tkinter as tk
from tkinter import filedialog

initial_dir = sys.argv[1] if len(sys.argv) > 1 else ""
initial_file = sys.argv[2] if len(sys.argv) > 2 else "output"
ext = sys.argv[3] if len(sys.argv) > 3 else ""
root = tk.Tk()
root.withdraw()
root.attributes("-topmost", True)
selected = filedialog.asksaveasfilename(
    title=sys.argv[4] if len(sys.argv) > 4 else "Guardar archivo ETL",
    initialdir=initial_dir or None,
    initialfile=initial_file or None,
    defaultextension=f".{ext}" if ext else "",
    filetypes=[(f"{ext.upper()} files", f"*.{ext}"), ("All files", "*.*")] if ext else [("All files", "*.*")],
)
root.destroy()
if selected:
    print(selected)
    sys.exit(0)
sys.exit(2)
"""

    try:
        if can_spawn_python_tk_dialog():
            result = subprocess.run(
                [sys.executable, "-c", tk_script, str(initial_dir), initial_file, ext, prompt],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
                **hidden_window_subprocess_kwargs(),
            )
            if result.returncode == 0 and (result.stdout or "").strip():
                return {"path": (result.stdout or "").strip(), "cancelled": False, "error": None}
            if result.returncode == 2:
                return {"path": None, "cancelled": True, "error": None}

        if system == "darwin":
            default_name = initial_file
            script = """
on run argv
  set thePrompt to item 1 of argv
  set defaultName to item 2 of argv
  set initialDir to item 3 of argv
  if initialDir is not "" then
    set chosenFile to choose file name with prompt thePrompt default name defaultName default location (POSIX file initialDir)
  else
    set chosenFile to choose file name with prompt thePrompt default name defaultName
  end if
  return POSIX path of chosenFile
end run
"""
            result = subprocess.run(
                ["osascript", "-e", script, prompt, default_name, str(initial_dir)],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
            )
        elif system == "windows":
            filter_text = "All files (*.*)|*.*"
            if ext:
                filter_text = f"{ext.upper()} files (*.{ext})|*.{ext}|All files (*.*)|*.*"
            script = windows_owned_dialog_script(r"""
$dialog = New-Object System.Windows.Forms.SaveFileDialog
$dialog.Title = $env:DAGFLOW_DIALOG_TITLE
$dialog.Filter = $env:DAGFLOW_DIALOG_FILTER
$dialog.FileName = $env:DAGFLOW_DIALOG_FILE_NAME
$dialog.AutoUpgradeEnabled = $true
if ($env:DAGFLOW_DIALOG_INITIAL_DIRECTORY -and (Test-Path -LiteralPath $env:DAGFLOW_DIALOG_INITIAL_DIRECTORY -PathType Container)) {
  $dialog.InitialDirectory = $env:DAGFLOW_DIALOG_INITIAL_DIRECTORY
}
$result = Show-DagflowNativeDialog $dialog
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  Write-Output $dialog.FileName
  exit 0
}
exit 2
""")
            powershell = shutil.which("powershell") or shutil.which("powershell.exe") or shutil.which("pwsh")
            if not powershell:
                return {"path": None, "cancelled": False, "error": "No se encontró PowerShell para abrir el selector."}
            result = subprocess.run(
                [powershell, "-NoProfile", "-STA", "-Command", script],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
                env=windows_dialog_environment(
                    initial_directory=str(initial_dir),
                    file_name=initial_file,
                    filter=filter_text,
                    title=prompt,
                ),
                **hidden_window_subprocess_kwargs(),
            )
        elif shutil.which("zenity"):
            result = subprocess.run(
                ["zenity", "--file-selection", "--save", "--confirm-overwrite", f"--title={prompt}", f"--filename={initial}"],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
            )
        elif shutil.which("kdialog"):
            result = subprocess.run(
                ["kdialog", "--getsavefilename", str(initial)],
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
            )
        else:
            return {"path": None, "cancelled": False, "error": "No hay un selector nativo disponible en este sistema."}
    except subprocess.TimeoutExpired:
        return {"path": None, "cancelled": True, "error": "Selección cancelada por timeout."}
    except OSError as exc:
        return {"path": None, "cancelled": False, "error": str(exc)}

    selected = (result.stdout or "").strip()
    if result.returncode == 0 and selected:
        final_path = selected
        if ext and "." not in Path(final_path).name:
            final_path = f"{final_path}.{ext}"
        return {"path": final_path, "cancelled": False, "error": None}
    if is_native_dialog_cancelled(
        result.returncode,
        system=system,
        stderr=result.stderr or "",
    ):
        return {"path": None, "cancelled": True, "error": None}
    return {
        "path": None,
        "cancelled": False,
        "error": (result.stderr or result.stdout or "No se pudo abrir el selector de guardado.").strip(),
    }


@router.get("/python-file", response_model=LocalPythonFileRead)
def read_python_file(
    request: Request,
    path: str = Query(..., min_length=1),
    user: User = Depends(get_current_user),
):
    """Read a local Python script that is allowed to run in Dagflow."""
    assert_server_local_resource_allowed(
        user,
        request,
        action="leer un script Python local",
    )
    resolved = _python_editor_path(path, must_exist=True)
    try:
        size = resolved.stat().st_size
    except OSError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if size > PYTHON_SCRIPT_EDITOR_MAX_BYTES:
        raise HTTPException(
            status_code=413,
            detail="El archivo .py es demasiado grande para editarlo desde Dagflow.",
        )
    try:
        content = resolved.read_text(encoding="utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(
            status_code=400,
            detail="El editor Python solo puede abrir archivos UTF-8.",
        ) from exc
    except OSError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _python_file_response(resolved, content)


@router.put("/python-file", response_model=LocalPythonFileRead)
def save_python_file(
    payload: LocalPythonFileSave,
    request: Request,
    user: User = Depends(get_current_user),
):
    """Create or overwrite a local Python script that is allowed to run in Dagflow."""
    assert_server_local_resource_allowed(
        user,
        request,
        action="guardar un script Python local",
    )
    content = payload.content or ""
    if len(content.encode("utf-8")) > PYTHON_SCRIPT_EDITOR_MAX_BYTES:
        raise HTTPException(
            status_code=413,
            detail="El contenido del .py es demasiado grande para guardarlo desde Dagflow.",
        )
    resolved = _python_editor_path(payload.path, must_exist=False, create_parent=True)
    try:
        resolved.write_text(content, encoding="utf-8")
    except OSError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _python_file_response(resolved, content)


@router.post("/python-file/compile", response_model=LocalPythonCompileResult)
def compile_python_file(
    payload: LocalPythonCompile,
    request: Request,
    user: User = Depends(get_current_user),
):
    """Validate Python syntax for editor content without executing it."""
    assert_server_local_resource_allowed(
        user,
        request,
        action="compilar un script Python local",
    )
    content = payload.content or ""
    if len(content.encode("utf-8")) > PYTHON_SCRIPT_EDITOR_MAX_BYTES:
        raise HTTPException(
            status_code=413,
            detail="El contenido del .py es demasiado grande para compilarlo desde Dagflow.",
        )
    filename = "<dagflow-python-editor>"
    if payload.path.strip():
        filename = str(_python_editor_path(payload.path, must_exist=False, create_parent=False))
    try:
        compile(prepare_python_script_source(content), filename, "exec")
    except SyntaxError as exc:
        line_text = (exc.text or "").rstrip("\n")
        pointer = ""
        if exc.offset and exc.offset > 0:
            pointer = f"\n    {' ' * max(0, exc.offset - 1)}^"
        location = f'  File "{filename}", line {exc.lineno or 0}'
        output = f"SyntaxError: {exc.msg}\n{location}"
        if line_text:
            output += f"\n    {line_text}{pointer}"
        return LocalPythonCompileResult(
            ok=False,
            path=filename,
            output=output,
            line=exc.lineno,
            column=exc.offset,
            message=exc.msg,
            checked_at=time.time(),
        )
    return LocalPythonCompileResult(
        ok=True,
        path=filename,
        output=f"[dagflow] py_compile OK: {filename}",
        checked_at=time.time(),
    )


@router.post("/python-packages/install", response_model=PythonPackageInstallResult)
def install_python_packages(
    payload: PythonPackageInstall,
    request: Request,
    user: User = Depends(get_current_user),
):
    """Install Python packages into the local Dagflow runtime on demand."""
    assert_server_local_resource_allowed(
        user,
        request,
        action="instalar librerías Python en el entorno local de Dagflow",
    )
    packages = _clean_python_package_specs(payload.packages)
    if not packages:
        raise HTTPException(status_code=400, detail="Indica al menos una librería para instalar.")

    try:
        package_python = resolve_python()
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    command = [
        package_python,
        "-m",
        "pip",
        "install",
        "--disable-pip-version-check",
    ]
    if payload.upgrade:
        command.append("--upgrade")
    command.extend(packages)
    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=900,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        output = ((exc.stdout or "") + "\n" + (exc.stderr or "")).strip()
        return PythonPackageInstallResult(
            ok=False,
            packages=packages,
            return_code=124,
            command=command,
            output=(output or "pip tardó demasiado instalando las librerías.").strip()[-12000:],
            installed_at=time.time(),
        )
    output = ((result.stdout or "") + "\n" + (result.stderr or "")).strip()
    return PythonPackageInstallResult(
        ok=result.returncode == 0,
        packages=packages,
        return_code=result.returncode,
        command=command,
        output=(output or "pip no produjo salida.").strip()[-12000:],
        installed_at=time.time(),
    )


@router.get("/python-packages", response_model=PythonPackageListResult)
def list_python_packages(
    request: Request,
    user: User = Depends(get_current_user),
):
    """List packages installed in the local Dagflow Python runtime."""
    assert_server_local_resource_allowed(
        user,
        request,
        action="listar librerías Python instaladas en el entorno local de Dagflow",
    )
    try:
        package_python = resolve_python()
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    command = [
        package_python,
        "-m",
        "pip",
        "--disable-pip-version-check",
        "list",
        "--format=json",
    ]
    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        output = ((exc.stdout or "") + "\n" + (exc.stderr or "")).strip()
        return PythonPackageListResult(
            ok=False,
            packages=[],
            return_code=124,
            command=command,
            output=(output or "pip list tardó demasiado.").strip()[-12000:],
            listed_at=time.time(),
        )
    output = ((result.stdout or "") + "\n" + (result.stderr or "")).strip()
    packages: list[PythonInstalledPackage] = []
    if result.returncode == 0:
        try:
            raw_packages = json.loads(result.stdout or "[]")
            packages = sorted(
                (
                    PythonInstalledPackage(
                        name=str(package.get("name", "")).strip(),
                        version=str(package.get("version", "")).strip(),
                    )
                    for package in raw_packages
                    if str(package.get("name", "")).strip()
                ),
                key=lambda package: package.name.lower(),
            )
        except (TypeError, ValueError, json.JSONDecodeError) as exc:
            return PythonPackageListResult(
                ok=False,
                packages=[],
                return_code=1,
                command=command,
                output=f"No se pudo interpretar la salida de pip list: {exc}\n{output}".strip()[-12000:],
                listed_at=time.time(),
            )
    return PythonPackageListResult(
        ok=result.returncode == 0,
        packages=packages,
        return_code=result.returncode,
        command=command,
        output=(output or "pip list no produjo salida.").strip()[-12000:],
        listed_at=time.time(),
    )


@router.get("/{project_id}", response_model=ProjectRead)
def get_project(
    project_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


@router.get("/{project_id}/source-status")
def get_project_source_status(
    project_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if not can_use_server_local_resources(user, request):
        return remote_project_source_status(project)
    return source_manager.get_project_source_status(project)


@router.post("/{project_id}/prepare-source")
def prepare_project_source(
    project_id: int,
    request: Request,
    force_refresh: bool = Query(default=False),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    assert_server_local_resource_allowed(
        user,
        request,
        action="preparar, clonar o actualizar fuentes del proyecto en el servidor",
    )
    messages: list[dict[str, str]] = []
    with source_manager.project_source_lock(project_id):
        project = crud_projects.get_project(db, project_id, owner_id=user.id)
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")
        if project.source == ProjectSource.AZURE_DEVOPS and project.preserve_local_source:
            if source_manager.get_project_source_status(project)["prepared"]:
                raise HTTPException(status_code=409, detail="La copia local está protegida. Activa la actualización desde Azure en la configuración del proyecto.")
        try:
            path = source_manager.get_project_workdir(
                project,
                force_refresh=force_refresh,
                log=lambda stream, line: messages.append({"stream": stream, "line": line}),
            )
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        project_orchestrator_studio._invalidate_project_tree_cache_root(path)
    return {
        "ok": True,
        "path": str(path),
        "source": project.source.value if hasattr(project.source, "value") else str(project.source),
        "preserve_local_source": project.preserve_local_source,
        "messages": messages,
    }


@router.get("/{project_id}/orchestrator", response_model=ProjectOrchestratorRead)
def get_project_orchestrator(
    project_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="leer estructura orquestadora desde el filesystem del servidor",
    )
    return project_orchestrator.read_orchestrator(project)


@router.put("/{project_id}/orchestrator", response_model=ProjectOrchestratorRead)
def update_project_orchestrator(
    project_id: int,
    payload: ProjectOrchestratorUpdate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="actualizar archivos del orquestador en el servidor",
    )
    with source_manager.project_source_lock(project_id):
        return project_orchestrator.update_orchestrator(project, payload)


@router.post("/{project_id}/orchestrator/tree/search", response_model=ProjectSourceSearchResult)
def search_project_tree(
    project_id: int,
    payload: ProjectSourceSearchRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    assert_server_local_resource_allowed(user, request, action="buscar en los archivos del proyecto")
    with source_manager.project_source_lock(project_id):
        project = crud_projects.get_project(db, project_id, owner_id=user.id)
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")
        return project_source_search.search_project_source(project, payload)


@router.post("/{project_id}/orchestrator/tree/search-matches", response_model=list[ProjectSourceMatch])
def page_project_tree_search(
    project_id: int,
    payload: ProjectSourceMatchPageRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    assert_server_local_resource_allowed(user, request, action="buscar en los archivos del proyecto")
    with source_manager.project_source_lock(project_id):
        project = crud_projects.get_project(db, project_id, owner_id=user.id)
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")
        return project_source_search.page_project_source_matches(project, payload)


@router.post("/{project_id}/orchestrator/tree/replace", response_model=ProjectSourceReplaceResult)
def replace_project_tree(
    project_id: int,
    payload: ProjectSourceReplaceRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    assert_server_local_resource_allowed(user, request, action="reemplazar texto en los archivos del proyecto")
    with source_manager.project_source_lock(project_id):
        project = crud_projects.get_project(db, project_id, owner_id=user.id)
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")
        return project_source_search.replace_project_source(project, payload, db)


@router.get("/{project_id}/orchestrator/tree/replace-undo", response_model=Optional[ProjectSourceUndoInfo])
def get_project_tree_replace_undo(
    project_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    assert_server_local_resource_allowed(user, request, action="consultar el último reemplazo del proyecto")
    with source_manager.project_source_lock(project_id):
        project = crud_projects.get_project(db, project_id, owner_id=user.id)
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")
        return project_source_search.read_project_source_undo(project, db)


@router.post("/{project_id}/orchestrator/tree/replace-undo", response_model=ProjectSourceReplaceResult)
def undo_project_tree_replace(
    project_id: int,
    payload: ProjectSourceUndoRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    assert_server_local_resource_allowed(user, request, action="deshacer el último reemplazo del proyecto")
    with source_manager.project_source_lock(project_id):
        project = crud_projects.get_project(db, project_id, owner_id=user.id)
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")
        return project_source_search.undo_project_source_replace(project, payload, db)


@router.get("/{project_id}/orchestrator/studio", response_model=ProjectOrchestratorStudio)
def get_project_orchestrator_studio(
    project_id: int,
    request: Request,
    args_override: str | None = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="analizar el orquestador y sus fuentes en el servidor",
    )
    return project_orchestrator_studio.read_studio(
        project,
        db,
        user.id,
        args_override=args_override,
    )


@router.get(
    "/{project_id}/orchestrator/tree",
    response_model=ProjectOrchestratorTreeRead,
)
def get_project_orchestrator_tree(
    project_id: int,
    request: Request,
    refresh: bool = Query(default=False),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="explorar archivos del proyecto en el servidor",
    )
    return project_orchestrator_studio.read_project_tree(
        project,
        force_refresh=refresh,
    )


@router.get(
    "/{project_id}/orchestrator/tree/file",
    response_model=ProjectOrchestratorTreeFileRead,
)
def get_project_orchestrator_tree_file(
    project_id: int,
    request: Request,
    path: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="leer un archivo del proyecto en el servidor",
    )
    return project_orchestrator_studio.read_project_tree_file(project, path)


@router.post(
    "/{project_id}/orchestrator/tree/file",
    response_model=ProjectOrchestratorTreeMutationRead,
)
def create_project_orchestrator_tree_file(
    project_id: int,
    payload: ProjectOrchestratorTreeCreateFile,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="crear un archivo del proyecto en el servidor",
    )
    with source_manager.project_source_lock(project_id):
        return project_orchestrator_studio.create_project_tree_file(project, payload.directory, payload.name)


@router.post(
    "/{project_id}/orchestrator/tree/entry/rename",
    response_model=ProjectOrchestratorTreeMutationRead,
)
def rename_project_orchestrator_tree_entry(
    project_id: int,
    payload: ProjectOrchestratorTreeRenameEntry,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="renombrar un recurso del proyecto en el servidor",
    )
    with source_manager.project_source_lock(project_id):
        return project_orchestrator_studio.rename_project_tree_entry(project, payload.path, payload.name)


@router.post(
    "/{project_id}/orchestrator/tree/entry/duplicate",
    response_model=ProjectOrchestratorTreeMutationRead,
)
def duplicate_project_orchestrator_tree_entry(
    project_id: int,
    payload: ProjectOrchestratorTreeEntryPath,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="duplicar un recurso del proyecto en el servidor",
    )
    with source_manager.project_source_lock(project_id):
        return project_orchestrator_studio.duplicate_project_tree_entry(project, payload.path)


@router.delete(
    "/{project_id}/orchestrator/tree/entry",
    response_model=ProjectOrchestratorTreeMutationRead,
)
def delete_project_orchestrator_tree_entry(
    project_id: int,
    request: Request,
    path: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="eliminar un recurso del proyecto en el servidor",
    )
    with source_manager.project_source_lock(project_id):
        return project_orchestrator_studio.delete_project_tree_entry(project, path)


@router.post(
    "/{project_id}/orchestrator/tree/entry/reveal",
    status_code=status.HTTP_204_NO_CONTENT,
)
def reveal_project_orchestrator_tree_entry(
    project_id: int,
    payload: ProjectOrchestratorTreeReveal,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="abrir un recurso del proyecto en el explorador del sistema",
    )
    project_orchestrator_studio.reveal_project_tree_entry(project, payload.path)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{project_id}/orchestrator/export")
def export_project_orchestrator_source(
    project_id: int,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="exportar el proyecto fuente desde el servidor",
    )
    archive, filename = project_orchestrator_studio.build_project_source_zip(project)
    return StreamingResponse(
        io.BytesIO(archive),
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post(
    "/{project_id}/orchestrator/tree/file/validate",
    response_model=ProjectOrchestratorSourceValidation,
)
def validate_project_orchestrator_tree_file(
    project_id: int,
    payload: ProjectOrchestratorFileValidate,
    request: Request,
    path: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="validar un archivo del proyecto en el servidor",
    )
    project_orchestrator_studio.read_project_tree_file(project, path)
    return project_orchestrator_studio.validate_tree_file(path, payload.content)


@router.put(
    "/{project_id}/orchestrator/tree/file",
    response_model=ProjectOrchestratorTreeFileRead,
)
def update_project_orchestrator_tree_file(
    project_id: int,
    payload: ProjectOrchestratorFileWrite,
    request: Request,
    path: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="guardar un archivo del proyecto en el servidor",
    )
    with source_manager.project_source_lock(project_id):
        return project_orchestrator_studio.save_project_tree_file(project, path, payload.content, payload.expected_sha256)


@router.get(
    "/{project_id}/orchestrator/steps/{step_name}/source",
    response_model=ProjectOrchestratorSourceRead,
)
def get_project_orchestrator_step_source(
    project_id: int,
    step_name: str,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="leer código Python del proyecto en el servidor",
    )
    return project_orchestrator_studio.read_step_source(project, step_name)


@router.get(
    "/{project_id}/orchestrator/files/{file_key}",
    response_model=ProjectOrchestratorFileRead,
)
def get_project_orchestrator_file(
    project_id: int,
    file_key: str,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="leer archivo del orquestador en el servidor",
    )
    return project_orchestrator_studio.read_project_file(project, file_key)


@router.post(
    "/{project_id}/orchestrator/files/{file_key}/validate",
    response_model=ProjectOrchestratorSourceValidation,
)
def validate_project_orchestrator_file(
    project_id: int,
    file_key: str,
    payload: ProjectOrchestratorFileValidate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="validar archivo del orquestador en el servidor",
    )
    project_orchestrator_studio.read_project_file(project, file_key)
    return project_orchestrator_studio.validate_project_file(file_key, payload.content)


@router.put(
    "/{project_id}/orchestrator/files/{file_key}",
    response_model=ProjectOrchestratorFileRead,
)
def update_project_orchestrator_file(
    project_id: int,
    file_key: str,
    payload: ProjectOrchestratorFileWrite,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="guardar archivo del orquestador en el servidor",
    )
    with source_manager.project_source_lock(project_id):
        return project_orchestrator_studio.save_project_file(project, file_key, payload.content, payload.expected_sha256)


@router.post(
    "/{project_id}/orchestrator/steps/{step_name}/source/validate",
    response_model=ProjectOrchestratorSourceValidation,
)
def validate_project_orchestrator_step_source(
    project_id: int,
    step_name: str,
    payload: ProjectOrchestratorSourceValidate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="validar código Python del proyecto en el servidor",
    )
    project_orchestrator_studio.read_step_source(project, step_name)
    return project_orchestrator_studio.validate_python(payload.content)


@router.put(
    "/{project_id}/orchestrator/steps/{step_name}/source",
    response_model=ProjectOrchestratorSourceRead,
)
def update_project_orchestrator_step_source(
    project_id: int,
    step_name: str,
    payload: ProjectOrchestratorSourceWrite,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="guardar código Python del proyecto en el servidor",
    )
    with source_manager.project_source_lock(project_id):
        return project_orchestrator_studio.save_step_source(project, step_name, payload.content, payload.expected_sha256)


@router.put(
    "/{project_id}/orchestrator/sql/{fragment_id}",
    response_model=ProjectOrchestratorSqlFragment,
)
def update_project_orchestrator_sql(
    project_id: int,
    fragment_id: str,
    payload: ProjectOrchestratorSqlWrite,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    assert_server_local_resource_allowed(
        user,
        request,
        action="guardar SQL del proyecto en el servidor",
    )
    return project_orchestrator_studio.save_sql_fragment(
        project,
        fragment_id,
        payload.content,
        payload.expected_sha256,
    )


@router.patch("/{project_id}", response_model=ProjectRead)
def update_project(
    project_id: int,
    payload: ProjectUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    with source_manager.project_source_lock(project_id):
        project = crud_projects.get_project(db, project_id, owner_id=user.id)
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")
        data = payload.model_dump(exclude_unset=True)
        if (
            project.source == ProjectSource.AZURE_DEVOPS
            and project.preserve_local_source
            and data.get("preserve_local_source", True)
            and data.get("source", project.source) == ProjectSource.AZURE_DEVOPS
        ):
            current_url = source_manager.normalize_repo_url(project.repo_url or "")
            requested_url = source_manager.normalize_repo_url(data.get("repo_url", project.repo_url) or "")
            current_branch = (project.repo_branch or "master").strip().removeprefix("origin/")
            requested_branch = (data.get("repo_branch", project.repo_branch) or "master").strip().removeprefix("origin/")
            if current_url != requested_url or current_branch != requested_branch:
                raise HTTPException(status_code=409, detail="Activa la actualización desde Azure antes de cambiar la URL o la rama del repositorio protegido.")
        return crud_projects.update_project(db, project, payload)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(
    project_id: int,
    request: Request,
    confirmation: str = Query(default=""),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if confirmation.strip().lower() != "eliminar":
        raise HTTPException(
            status_code=400,
            detail="Para eliminar el proyecto debes confirmar escribiendo la palabra 'eliminar'.",
        )
    project = crud_projects.get_project(db, project_id, owner_id=user.id)
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    if can_use_server_local_resources(user, request):
        try:
            source_manager.delete_managed_project_copy(project)
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except OSError as exc:
            raise HTTPException(
                status_code=500,
                detail=f"No se pudo eliminar la copia local administrada por Dagflow: {exc}",
            ) from exc
    crud_projects.delete_project(db, project)
    return None
