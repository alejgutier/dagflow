from __future__ import annotations

import platform
import shutil
import subprocess
import sys
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from ..auth import get_current_user
from ..models.user import User
from ..schemas.atlas_yaml import (
    AtlasDesktopLaunchRequest,
    AtlasDesktopSessionResponse,
    AtlasYamlInspectRequest,
    AtlasYamlInspectResponse,
    AtlasYamlOverwriteRequest,
    AtlasYamlOverwriteResponse,
    AtlasYamlPickFileResponse,
    AtlasYamlRenderRequest,
    AtlasYamlRenderResponse,
)
from ..services import atlas_desktop, atlas_yaml
from ..services.atlas_desktop import AtlasDesktopError
from ..services.atlas_yaml import AtlasYamlError
from ..services.local_resource_policy import assert_server_local_resource_allowed
from ..services.native_dialog import (
    can_spawn_python_tk_dialog,
    hidden_window_subprocess_kwargs,
    is_native_dialog_cancelled,
    native_dialog_initial_directory,
    windows_dialog_environment,
    windows_owned_dialog_script,
)

router = APIRouter(prefix="/api/atlas-yaml", tags=["atlas-yaml"])


@router.post("/desktop/launch", response_model=AtlasDesktopSessionResponse)
def launch_atlas_desktop(
    payload: AtlasDesktopLaunchRequest,
    request: Request,
    user: User = Depends(get_current_user),
):
    """Launch Atlas in its own external Python/PyQt6 process."""
    assert_server_local_resource_allowed(
        user,
        request,
        action="abrir la interfaz local de Atlas Generator",
    )
    try:
        return atlas_desktop.launch_atlas_desktop(
            owner_id=user.id,
            python_executable=payload.python_executable,
            yaml_path=payload.yaml_path,
            workspace_directory=payload.workspace_directory,
        )
    except AtlasDesktopError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/desktop/{session_id}", response_model=AtlasDesktopSessionResponse)
def get_atlas_desktop_status(
    session_id: str,
    request: Request,
    user: User = Depends(get_current_user),
):
    assert_server_local_resource_allowed(
        user,
        request,
        action="consultar la interfaz local de Atlas Generator",
    )
    try:
        return atlas_desktop.atlas_desktop_status(session_id, owner_id=user.id)
    except AtlasDesktopError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/inspect", response_model=AtlasYamlInspectResponse)
def inspect_yaml(
    payload: AtlasYamlInspectRequest,
    request: Request,
    user: User = Depends(get_current_user),
):
    if payload.yaml_path and payload.yaml_text is None:
        assert_server_local_resource_allowed(
            user,
            request,
            action="leer YAML local de Atlas desde el servidor",
        )
    try:
        return atlas_yaml.inspect_atlas_yaml(
            yaml_path=payload.yaml_path,
            yaml_text=payload.yaml_text,
        )
    except AtlasYamlError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/render", response_model=AtlasYamlRenderResponse)
def render_yaml(
    payload: AtlasYamlRenderRequest,
    request: Request,
    user: User = Depends(get_current_user),
):
    if payload.yaml_path and payload.yaml_text is None:
        assert_server_local_resource_allowed(
            user,
            request,
            action="renderizar YAML local de Atlas desde el servidor",
        )
    try:
        return atlas_yaml.render_runtime_yaml(
            yaml_path=payload.yaml_path,
            yaml_text=payload.yaml_text,
            selected_modules=payload.selected_modules,
            selected_features=payload.selected_features,
            feature_overrides=payload.feature_overrides,
        )
    except AtlasYamlError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/overwrite", response_model=AtlasYamlOverwriteResponse)
def overwrite_yaml(
    payload: AtlasYamlOverwriteRequest,
    request: Request,
    user: User = Depends(get_current_user),
):
    assert_server_local_resource_allowed(
        user,
        request,
        action="sobrescribir YAML local de Atlas en el servidor",
    )
    try:
        return atlas_yaml.overwrite_yaml(payload.yaml_path, payload.yaml_text)
    except AtlasYamlError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/pick-file", response_model=AtlasYamlPickFileResponse)
def pick_yaml_file(
    request: Request,
    initial_path: str | None = Query(default=None),
    user: User = Depends(get_current_user),
):
    """Open the native OS file picker and return a local YAML path."""
    assert_server_local_resource_allowed(
        user,
        request,
        action="abrir selector de YAML en el servidor",
    )
    initial_arg = native_dialog_initial_directory(initial_path)
    system = platform.system().lower()
    prompt = "Selecciona un YAML de Atlas Generator"

    tk_script = r"""
import sys
import tkinter as tk
from tkinter import filedialog

initial = sys.argv[1] if len(sys.argv) > 1 else ""
root = tk.Tk()
root.withdraw()
root.attributes("-topmost", True)
selected = filedialog.askopenfilename(
    title="Selecciona un YAML de Atlas Generator",
    initialdir=initial or None,
    filetypes=[("YAML files", "*.yaml *.yml"), ("All files", "*.*")],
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
    set chosenFile to choose file with prompt thePrompt default location (POSIX file initialPath) of type {"yaml", "yml"}
  else
    set chosenFile to choose file with prompt thePrompt of type {"yaml", "yml"}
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
$dialog.Title = "Selecciona un YAML de Atlas Generator"
$dialog.Filter = "YAML files (*.yaml;*.yml)|*.yaml;*.yml|All files (*.*)|*.*"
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
                "--file-filter=YAML files | *.yaml *.yml",
            ]
            if initial_arg:
                cmd.append(f"--filename={initial_arg}")
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=300, check=False)
        elif shutil.which("kdialog"):
            result = subprocess.run(
                ["kdialog", "--getopenfilename", initial_arg or str(Path.home()), "*.yaml *.yml"],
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
