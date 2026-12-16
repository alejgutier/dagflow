"""Interpreter launch contracts shared by the canvas and portable projects."""
from __future__ import annotations

import base64
import os
import re
import shlex
import shutil
import subprocess
from contextlib import ExitStack, contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Iterator, Mapping, Any

from .external_python import candidate_is_safe, resolve as resolve_external_python

SHELL_MODES = ("protected", "cmd", "powershell", "bash", "batch")
MAX_BATCH_FILES = 25

_CONDA_COMMAND = re.compile(r"(?im)^[ \t]*@?conda(?:\.exe|\.bat|\.cmd)?[ \t]+(?:activate|deactivate)\b")
_CMD_TOOL = re.compile(r"(?i)^(?P<prefix>[ \t]*@?[ \t]*)(?P<name>conda|az|gcloud|spark-submit|find|py|pip)(?P<args>[ \t]+.*)$")
_FIND_FILTER = r"-(?:name|iname|type|path|ipath|mtime|maxdepth|mindepth|print0)"

_POWERSHELL_TOOLS = r'''
foreach ($name in 'curl', 'wget', 'sort') {
    $alias = Get-Alias -Name $name -ErrorAction SilentlyContinue
    if ($alias -and $alias.Definition -in 'Invoke-WebRequest', 'Sort-Object') {
        $binary = Get-Command "$name.exe" -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($binary) { Set-Alias -Name $name -Value $binary.Path }
    }
}
if ($env:DAGFLOW_GNU_FIND) {
    function find {
        $binary = if ($args -match '^__FIND_FILTER__$') { $env:DAGFLOW_GNU_FIND } else { 'find.exe' }
        if ($MyInvocation.ExpectingInput) { $input | & $binary @args } else { & $binary @args }
    }
}
'''.replace('__FIND_FILTER__', _FIND_FILTER)

_POWERSHELL_PYTHON_TOOLS = r'''
if (-not (Get-Command py -ErrorAction SilentlyContinue)) { function py { python @args } }
if (-not (Get-Command pip -ErrorAction SilentlyContinue)) { function pip { python -m pip @args } }
'''

_BASH_TOOLS = r'''
if ! command -v py >/dev/null 2>&1; then py() { python "$@"; }; fi
if ! command -v pip >/dev/null 2>&1; then pip() { python -m pip "$@"; }; fi
if ! command -v call >/dev/null 2>&1; then
  call() {
    if [ "$#" -eq 0 ]; then printf 'call requiere la ruta de un script.\n' >&2; return 2; fi
    case "$1" in
      *.sh|*/activate)
        local script="$1"
        shift
        case "$script" in /*) ;; *) script="./$script" ;; esac
        . "$script" "$@" ;;
      *) "$@" ;;
    esac
  }
fi
'''

_POWERSHELL_CALL = r'''
function Read-DagflowBatchEnvironment($file) {
    $values = @{}
    foreach ($line in [IO.File]::ReadAllLines($file, [Text.Encoding]::Unicode)) {
        $split = $line.IndexOf('=')
        if ($split -gt 0) { $values[$line.Substring(0, $split)] = $line.Substring($split + 1) }
    }
    return $values
}

function call([string] $target) {
    if (-not $target) { throw 'call requiere la ruta de un script.' }
    $file = Get-Item -LiteralPath $target -ErrorAction SilentlyContinue
    if (-not $file -and -not [IO.Path]::GetExtension($target)) {
        $file = Get-Item -LiteralPath "$target.bat", "$target.cmd", "$target.ps1" -ErrorAction SilentlyContinue |
            Select-Object -First 1
    }
    if ($file -isnot [IO.FileInfo]) {
        $file = Get-Command -Name $target -CommandType Application, ExternalScript -ErrorAction Stop |
            Select-Object -First 1
    }
    $path = if ($file -is [IO.FileInfo]) { $file.FullName } else { $file.Path }
    if ([IO.Path]::GetExtension($path) -notin '.bat', '.cmd') {
        & $path @args
        return
    }
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
        throw 'Los archivos .bat y .cmd requieren Windows.'
    }

    $directory = Join-Path (Split-Path -Parent $env:DAGFLOW_POWERSHELL_SCRIPT) ([guid]::NewGuid().ToString('N'))
    [IO.Directory]::CreateDirectory($directory) | Out-Null
    try {
        $wrapper = Join-Path $directory 'call.cmd'
        $before = Join-Path $directory 'before.txt'
        $after = Join-Path $directory 'after.txt'
        $process = [Diagnostics.ProcessStartInfo]::new()
        $process.FileName = Join-Path ([Environment]::SystemDirectory) 'cmd.exe'
        $process.Arguments = '/D /V:OFF /S /C ""%_DAGFLOW_CALL_WRAPPER%""'
        $process.WorkingDirectory = $ExecutionContext.SessionState.Path.CurrentFileSystemLocation.ProviderPath
        $process.UseShellExecute = $false
        $process.CreateNoWindow = $true
        $process.EnvironmentVariables['_DAGFLOW_CALL_EXE'] = $process.FileName
        $process.EnvironmentVariables['_DAGFLOW_CALL_WRAPPER'] = $wrapper
        $process.EnvironmentVariables['_DAGFLOW_CALL_TARGET'] = $path
        $process.EnvironmentVariables['_DAGFLOW_CALL_BEFORE'] = $before
        $process.EnvironmentVariables['_DAGFLOW_CALL_AFTER'] = $after

        $quotedArguments = for ($i = 0; $i -lt $args.Count; $i++) {
            $value = [string] $args[$i]
            if ($value -match '["\r\n\x00]') { throw 'call admite argumentos sin comillas dobles internas ni saltos de línea.' }
            $name = '_DAGFLOW_CALL_ARG_' + $i
            $process.EnvironmentVariables[$name] = $value
            '"%%{0}%%"' -f $name
        }
        # CALL expands the variable names on its second parse, keeping the first parse independent of the arguments.
        $lines = @(
            '@echo off'
            '@"%_DAGFLOW_CALL_EXE%" /D /U /C set > "%_DAGFLOW_CALL_BEFORE%"'
            ('@call "%%_DAGFLOW_CALL_TARGET%%" ' + ($quotedArguments -join ' '))
            '@set "_DAGFLOW_CALL_EXIT=%ERRORLEVEL%"'
            '@"%_DAGFLOW_CALL_EXE%" /D /U /C set > "%_DAGFLOW_CALL_AFTER%"'
            '@exit /b %_DAGFLOW_CALL_EXIT%'
        )
        [IO.File]::WriteAllLines($wrapper, $lines, [Text.Encoding]::ASCII)

        $child = [Diagnostics.Process]::Start($process)
        try {
            $child.WaitForExit()
            $global:LASTEXITCODE = $child.ExitCode
        } finally {
            $child.Dispose()
        }
        if ([IO.File]::Exists($before) -and [IO.File]::Exists($after)) {
            # Apply the batch's environment changes to this PowerShell process only.
            $previous = Read-DagflowBatchEnvironment $before
            $current = Read-DagflowBatchEnvironment $after
            foreach ($entry in $current.GetEnumerator()) {
                if ($entry.Key -notlike '_DAGFLOW_CALL_*' -and $previous[$entry.Key] -cne $entry.Value) {
                    [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value)
                }
            }
            foreach ($entry in $previous.GetEnumerator()) {
                if ($entry.Key -notlike '_DAGFLOW_CALL_*' -and -not $current.ContainsKey($entry.Key)) {
                    Remove-Item -LiteralPath "Env:$($entry.Key)" -ErrorAction SilentlyContinue
                }
            }
        }
    } finally {
        Remove-Item -LiteralPath $directory -Recurse -Force -ErrorAction SilentlyContinue
    }
}
'''


def shell_mode(config: Mapping[str, Any]) -> str:
    mode = config.get("shell_mode", "protected")
    if mode not in SHELL_MODES:
        raise ValueError("Modo de ejecución Shell no válido.")
    return mode


def batch_file_names(config: Mapping[str, Any]) -> list[str]:
    files = config.get("batch_files")
    if not isinstance(files, list) or not files or len(files) > MAX_BATCH_FILES:
        raise ValueError(f"Selecciona entre 1 y {MAX_BATCH_FILES} archivos .bat.")
    if any(not isinstance(path, str) or Path(path).suffix.casefold() != ".bat" for path in files):
        raise ValueError("La lista solo admite rutas a archivos .bat.")
    return files


def shell_interpreter(mode: str) -> Path:
    if os.name == "nt":
        system = Path(os.environ.get("SystemRoot") or r"C:\Windows") / "System32"
        if mode in {"cmd", "batch"}:
            candidates = [system / "cmd.exe"]
        elif mode == "powershell":
            candidates = [system / "WindowsPowerShell/v1.0/powershell.exe"]
            programs = os.environ.get("ProgramW6432") or os.environ.get("ProgramFiles")
            if programs:
                candidates.insert(0, Path(programs) / "PowerShell/7/pwsh.exe")
        else:
            candidates = []
    elif mode == "bash":
        candidates = [Path("/bin/bash"), Path("/usr/bin/bash")]
    elif mode == "powershell":
        candidates = [Path(directory) / "pwsh" for directory in
                      ("/usr/bin", "/usr/local/bin", "/opt/homebrew/bin", "/opt/microsoft/powershell/7")]
    else:
        candidates = []
    for path in candidates:
        if path.is_absolute() and path.is_file() and os.access(path, os.X_OK):
            return path
    raise ValueError(f"El intérprete para {mode} no está disponible en el equipo ejecutor.")


def _python_from_windows_launcher(launcher: Path) -> Path | None:
    # Listing installed runtimes does not trigger an installation when Python is absent.
    result = subprocess.run(
        [str(launcher), "-0p"],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        check=True,
        timeout=3,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    try:
        listing = result.stdout.decode("utf-8")
    except UnicodeDecodeError:
        listing = result.stdout.decode("mbcs", errors="replace")
    first = None
    for line in listing.splitlines():
        fields = line.split(maxsplit=1)
        if len(fields) < 2:
            continue
        path = fields[1]
        candidate = Path(path.removeprefix("*").strip().strip('"'))
        if candidate.is_absolute() and candidate.name.casefold() == "python.exe" and candidate_is_safe(candidate) and candidate.is_file():
            if path.startswith("*"):
                return candidate
            if first is None:
                first = candidate
    return first


def _registered_windows_path() -> list[str]:
    import winreg

    paths = []
    for hive, name in (
        (winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
        (winreg.HKEY_CURRENT_USER, "Environment"),
    ):
        try:
            with winreg.OpenKey(hive, name) as key:
                value, _ = winreg.QueryValueEx(key, "Path")
                if isinstance(value, str):
                    paths.extend(value.split(os.pathsep))
        except OSError:
            continue
    return paths


def _installed_tool_paths() -> list[Path]:
    home = Path.home()
    paths = [home / ".local/bin"]
    conda_bases = [home]
    for variable in ("SPARK_HOME", "JAVA_HOME", "VIRTUAL_ENV", "CONDA_PREFIX", "PIPX_BIN_DIR"):
        if value := os.environ.get(variable):
            prefix = Path(value)
            paths.append(prefix if variable == "PIPX_BIN_DIR" else prefix / "bin")
            if os.name == "nt" and variable in {"VIRTUAL_ENV", "CONDA_PREFIX"}:
                paths.append(prefix / "Scripts")
    if os.name == "nt":
        paths.extend(Path(os.path.expandvars(path.strip(' \t"'))) for path in _registered_windows_path() if path.strip())
        program_roots = [Path(value) for key in ("ProgramW6432", "ProgramFiles", "ProgramFiles(x86)") if (value := os.environ.get(key))]
        if local := os.environ.get("LOCALAPPDATA"):
            program_roots.append(Path(local) / "Programs")
            conda_bases.append(Path(local))
            paths.extend((Path(local) / "Google/Cloud SDK/google-cloud-sdk/bin", Path(local) / "Microsoft/WinGet/Links"))
        if shared := os.environ.get("ProgramData"):
            conda_bases.append(Path(shared))
        for root in dict.fromkeys(program_roots):
            paths.extend(root / suffix for suffix in (
                "Git/cmd", "Git/usr/bin", "Amazon/AWSCLIV2", "Docker/Docker/resources/bin",
                "Microsoft SDKs/Azure/CLI2/wbin", "Google/Cloud SDK/google-cloud-sdk/bin",
            ))
            paths.extend(sorted(root.glob("PostgreSQL/*/bin"), reverse=True))
            paths.extend(sorted(root.glob("Microsoft SQL Server/Client SDK/ODBC/*/Tools/Binn"), reverse=True))
    else:
        paths.extend((Path("/opt/homebrew/bin"), Path("/usr/local/bin")))
        conda_bases.append(Path("/opt"))
    paths.extend(base / distribution / "condabin" for base in conda_bases for distribution in ("miniconda3", "anaconda3", "miniforge3"))
    return paths


def _extend_search_path(path: str, *directories: Path, first: bool = False) -> str:
    existing = path.split(os.pathsep) if path else []
    previous = {os.path.normcase(item.strip('"')) for item in existing}
    known = set() if first else previous
    extra = []
    for directory in directories:
        name = os.path.normcase(str(directory))
        if name not in known and directory.is_absolute() and directory.is_dir():
            known.add(name)
            extra.append(str(directory))
    if first:
        existing = [item for item in existing if os.path.normcase(item.strip('"')) not in known]
        return os.pathsep.join([*extra, *existing])
    return os.pathsep.join([*existing, *extra])


def _shell_python_path(stack: ExitStack, path: str) -> str:
    # Keep an existing Python on PATH so the user's activation and selection win.
    existing = shutil.which("python", path=path)
    if candidate_is_safe(existing):
        return _extend_search_path(path, Path(existing).parent / "Scripts") if os.name == "nt" else path
    try:
        python = Path(resolve_external_python())
    except RuntimeError:
        if os.name != "nt":
            return path
        # The system launcher may be installed even if this process has a stale PATH.
        launcher = shutil.which("py.exe", path=path)
        python = Path(launcher) if launcher else Path(os.environ.get("SystemRoot") or r"C:\Windows") / "py.exe"
    if not python.is_absolute() or not candidate_is_safe(python) or not python.is_file():
        return path
    if os.name == "nt" and python.name.casefold() == "py.exe":
        try:
            python = _python_from_windows_launcher(python)
        except (OSError, subprocess.SubprocessError):
            return path
        if python is None:
            return path

    directory = python.parent
    name = "python.exe" if os.name == "nt" else "python"
    sibling = directory / name
    if not sibling.is_file() or not os.access(sibling, os.X_OK):
        if os.name == "nt":
            return path
        # A launcher preserves the real interpreter's path and virtualenv.
        directory = Path(stack.enter_context(TemporaryDirectory(prefix="dagflow-shell-python-")))
        launcher = directory / name
        launcher.write_text(f'#!/bin/sh\nexec {shlex.quote(str(python))} "$@"\n', encoding="utf-8")
        launcher.chmod(0o700)
    directories = (directory, directory / "Scripts") if os.name == "nt" else (directory,)
    return _extend_search_path(path, *directories, first=True)


def _conda_hook_executable(path: str) -> str | None:
    if os.name != "nt":
        return shutil.which("conda", path=path)
    if executable := shutil.which("conda.exe", path=path):
        return executable
    if batch := shutil.which("conda.bat", path=path):
        executable = Path(batch).parent.parent / "Scripts/conda.exe"
        if executable.is_file():
            return str(executable)
    return None


def _prepare_cmd_source(command: str, path: str, gnu_find: str | None) -> str:
    lines = command.splitlines(keepends=True)
    for index, line in enumerate(lines):
        if index and lines[index - 1].rstrip("\r\n").endswith("^"):
            continue  # A continuation belongs to the preceding command.
        match = _CMD_TOOL.match(line.rstrip("\r\n"))
        if not match:
            continue
        name = match["name"].lower()
        if name in {"py", "pip"}:
            if not shutil.which(name, path=path) and candidate_is_safe(shutil.which("python", path=path)):
                target = "python" if name == "py" else "python -m pip"
                lines[index] = match["prefix"] + target + line[match.end("name"):]
            continue
        if name == "find":
            if gnu_find and re.search(rf"\s{_FIND_FILTER}(?=\s|$)", match["args"], re.IGNORECASE):
                lines[index] = match["prefix"] + '"%DAGFLOW_GNU_FIND%"' + line[match.end("name"):]
            continue
        tool = shutil.which("conda.bat" if name == "conda" else name, path=path)
        if tool and Path(tool).suffix.lower() in {".bat", ".cmd"}:
            target = '"%DAGFLOW_CONDA_BATCH%"' if name == "conda" else match["name"]
            lines[index] = match["prefix"] + "call " + target + line[match.end("name"):]
    return "".join(lines)


def native_shell_result_code(mode: str, command: str, code: int) -> int:
    # Robocopy reports successful copies with a bitmask. Preserve native codes in larger scripts.
    if (os.name == "nt" and mode in {"powershell", "cmd"} and 0 < code < 8
            and re.fullmatch(r"@?robocopy(?:\.exe)?[ \t]+[^\r\n&|;<>]+", command.strip(), re.IGNORECASE)):
        return 0
    return code


@contextmanager
def interpreter_command(
    mode: str,
    executable: Path,
    *,
    command: str = "",
    batch_file: Path | None = None,
) -> Iterator[tuple[list[str] | str, dict[str, str]]]:
    with ExitStack() as stack:
        original_path = os.environ.get("PATH", os.defpath)
        installed = _installed_tool_paths()
        path = _shell_python_path(stack, _extend_search_path(original_path, *installed))
        env = {"PATH": path} if path != original_path else {}
        gnu_find = None
        if os.name == "nt":
            gnu_find = next((str(directory / "find.exe") for directory in installed
                             if directory.is_absolute() and tuple(part.lower() for part in directory.parts[-3:]) == ("git", "usr", "bin")
                             and (directory / "find.exe").is_file()), None)
            if gnu_find:
                env["DAGFLOW_GNU_FIND"] = gnu_find
        conda = _conda_hook_executable(path) if mode in {"powershell", "bash"} and _CONDA_COMMAND.search(command) else None
        if conda:
            env.update(DAGFLOW_CONDA_EXE=conda, CONDA_AUTO_ACTIVATE="false", CONDA_AUTO_ACTIVATE_BASE="false")
        if mode == "powershell":
            # Keep multiline input out of Windows' command-line length limit.
            tools_setup = _POWERSHELL_TOOLS if os.name == "nt" else ""
            conda_setup = (
                '$hook = & $env:DAGFLOW_CONDA_EXE shell.powershell hook | Out-String\n'
                'if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }\n'
                'Invoke-Expression $hook\n'
            ) if conda else ""
            bootstrap = (
                "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n"
                "$ErrorActionPreference = 'Stop'\n"
                f"{_POWERSHELL_CALL}\n"
                f"{tools_setup}\n{_POWERSHELL_PYTHON_TOOLS}\n{conda_setup}"
                "$source = [IO.File]::ReadAllText($env:DAGFLOW_POWERSHELL_SCRIPT)\n"
                "& ([ScriptBlock]::Create($source))\n"
                "if ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }\n"
            )
            encoded = base64.b64encode(bootstrap.encode("utf-16-le")).decode("ascii")
            script_path = Path(stack.enter_context(TemporaryDirectory(prefix="dagflow-powershell-"))) / "commands.ps1"
            script_path.write_text(command, encoding="utf-8")
            env["DAGFLOW_POWERSHELL_SCRIPT"] = str(script_path)
            yield [str(executable), "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], env
        elif mode == "bash":
            env["BASH_ENV"] = ""
            if conda:
                command = 'dagflow_hook=$("$DAGFLOW_CONDA_EXE" shell.bash hook) || exit $?\neval "$dagflow_hook" || exit $?\n' + command
            yield [str(executable), "--noprofile", "--norc", "-c", _BASH_TOOLS + command], env
        elif mode in {"cmd", "batch"}:
            # cmd.exe uses its own quoting rules. Expand the path from the
            # environment inside quotes, independently of the script's content.
            launcher = subprocess.list2cmdline([str(executable), "/D", "/V:OFF", "/S", "/C"])
            if batch_file is None:
                if conda_batch := shutil.which("conda.bat", path=path):
                    env["DAGFLOW_CONDA_BATCH"] = conda_batch
                command = _prepare_cmd_source(command, path, gnu_find)
                batch_file = Path(stack.enter_context(TemporaryDirectory(prefix="dagflow-cmd-"))) / "commands.cmd"
                batch_file.write_bytes(("@echo off\nchcp 65001 >nul\n" + command.replace("\r\n", "\n") + "\n")
                                       .replace("\n", "\r\n").encode("utf-8"))
            env["DAGFLOW_CMD_SCRIPT"] = str(batch_file)
            yield launcher + ' ""%DAGFLOW_CMD_SCRIPT%""', env
        else:
            raise ValueError("Selecciona un intérprete Shell para ejecutar sentencias.")
