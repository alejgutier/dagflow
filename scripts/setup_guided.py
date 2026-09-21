from __future__ import annotations

import base64
import os
import secrets
import subprocess
import sys
from datetime import datetime
from getpass import getpass
from pathlib import Path
from typing import Optional
from urllib.parse import quote


ROOT = Path(__file__).resolve().parents[1]


def read_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.exists():
        return values
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key.strip()] = value.strip()
    return values


def first_existing(*values: Optional[str], default: str = "") -> str:
    for value in values:
        if value:
            return value
    return default


def prompt(label: str, default: str = "") -> str:
    suffix = f" [{default}]" if default else ""
    value = input(f"{label}{suffix}: ").strip()
    return value or default


def yes_no(label: str, default: bool = True) -> bool:
    marker = "S/n" if default else "s/N"
    value = input(f"{label} ({marker}): ").strip().lower()
    if not value:
        return default
    return value in {"s", "si", "sí", "y", "yes"}


def secret_prompt(label: str, generated_value: str, existing_value: Optional[str] = None) -> str:
    if existing_value:
        message = f"{label} (Enter para mantener el existente): "
    else:
        message = f"{label} (Enter para generar uno seguro): "
    if sys.stdin.isatty():
        value = getpass(message).strip()
    else:
        value = input(message).strip()
    if value:
        return value
    return existing_value or generated_value


def fernet_key() -> str:
    key = base64.urlsafe_b64encode(os.urandom(32))
    return key.decode("ascii")


def token_urlsafe(length: int = 48) -> str:
    return secrets.token_urlsafe(length)


def postgres_url(*, user: str, password: str, host: str, port: str, database: str) -> str:
    safe_user = quote(user, safe="")
    safe_password = quote(password, safe="")
    safe_database = quote(database, safe="")
    return f"postgresql+psycopg://{safe_user}:{safe_password}@{host}:{port}/{safe_database}"


def docker_available() -> bool:
    try:
        subprocess.run(
            ["docker", "version"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=6,
        )
        return True
    except Exception:
        return False


def write_file(path: Path, content: str, *, overwrite: bool) -> tuple[bool, Optional[Path]]:
    if path.exists() and not overwrite:
        return False, None
    backup_path = None
    if path.exists():
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        backup_path = path.with_name(f"{path.name}.backup-{stamp}")
        backup_path.write_text(path.read_text(encoding="utf-8"), encoding="utf-8")
    path.write_text(content, encoding="utf-8")
    return True, backup_path


def root_env_content(
    *,
    postgres_db: str,
    postgres_user: str,
    postgres_password: str,
    postgres_port: str,
    jwt_secret: str,
    vault_key: str,
    timezone: str,
    azure_devops_pat: str,
    local_projects_root: str,
) -> str:
    database_url = postgres_url(
        user=postgres_user,
        password=postgres_password,
        host="postgres",
        port="5432",
        database=postgres_db,
    )
    return f"""# Dagflow guided setup
TIMEZONE={timezone}
AZURE_DEVOPS_PAT={azure_devops_pat}
DAGFLOW_LOCAL_PROJECTS_ROOT={local_projects_root}

POSTGRES_DB={postgres_db}
POSTGRES_USER={postgres_user}
POSTGRES_PASSWORD={postgres_password}
POSTGRES_PORT={postgres_port}
DATABASE_URL={database_url}
DB_POOL_SIZE=5
DB_MAX_OVERFLOW=10
DB_POOL_RECYCLE_SECONDS=1800

JWT_SECRET={jwt_secret}
SECRET_VAULT_KEYS={vault_key}
SECRET_VAULT_ALLOW_LEGACY_DECRYPT=true
"""


def backend_env_content(
    *,
    postgres_db: str,
    postgres_user: str,
    postgres_password: str,
    postgres_port: str,
    jwt_secret: str,
    vault_key: str,
    timezone: str,
    azure_devops_pat: str,
) -> str:
    database_url = postgres_url(
        user=postgres_user,
        password=postgres_password,
        host="localhost",
        port=postgres_port,
        database=postgres_db,
    )
    return f"""# Dagflow backend local development setup
APP_NAME=Dagflow
DEBUG=true

DATABASE_URL={database_url}
DB_POOL_SIZE=5
DB_MAX_OVERFLOW=10
DB_POOL_RECYCLE_SECONDS=1800

WORKSPACES_DIR=./workspaces
LOGS_DIR=./logs
DEFAULT_PYTHON=python3

JWT_SECRET={jwt_secret}
JWT_ALGORITHM=HS256
JWT_EXPIRE_MINUTES=1440

SECRET_VAULT_KEYS={vault_key}
SECRET_VAULT_ALLOW_LEGACY_DECRYPT=true

SSO_ENABLED=false
ENTRA_TENANT_ID=
ENTRA_CLIENT_ID=
ENTRA_CLIENT_SECRET=
ENTRA_REDIRECT_URI=http://localhost:5173/sso/callback
SSO_ALLOWED_DOMAINS=
SSO_AUTO_CREATE_USERS=true
SSO_DEFAULT_ADMINS=

EXECUTION_ENABLE_SHELL_COMMANDS=true
EXECUTION_SHELL_ALLOWED_COMMANDS=hostname,whoami,uname,id,true,false,where,ipconfig,systeminfo,tasklist,aws
EXECUTION_SHELL_BLOCKED_COMMANDS=rm,shred,dd,mkfs,shutdown,reboot,halt,poweroff,sudo,su,sh,bash,zsh,fish,cmd,powershell,pwsh,python,python3,node,perl,ruby,php,curl,wget,ssh,scp,sftp,nc,ncat,telnet,ftp,env,xargs,find,make
EXECUTION_SHELL_ALLOWED_EXECUTABLE_ROOTS=
EXECUTION_ALLOWED_CWD_ROOTS=
EXECUTION_REQUIRE_QUERY_LZ_DANGEROUS_APPROVAL=true

AZURE_DEVOPS_PAT={azure_devops_pat}
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
TIMEZONE={timezone}
"""


def main() -> None:
    print("Dagflow setup guiado")
    print("--------------------")
    print("Este asistente genera configuración local segura para PostgreSQL + Secrets Vault.")
    print()

    root_env = ROOT / ".env"
    backend_env = ROOT / "backend" / ".env"
    existing_root = read_env(root_env)
    existing_backend = read_env(backend_env)

    postgres_db = prompt(
        "Nombre de la base PostgreSQL",
        first_existing(existing_root.get("POSTGRES_DB"), default="dagflow"),
    )
    postgres_user = prompt(
        "Usuario PostgreSQL",
        first_existing(existing_root.get("POSTGRES_USER"), default="dagflow"),
    )
    postgres_password = secret_prompt(
        "Password PostgreSQL",
        token_urlsafe(24),
        existing_root.get("POSTGRES_PASSWORD"),
    )
    postgres_port = prompt(
        "Puerto PostgreSQL local",
        first_existing(existing_root.get("POSTGRES_PORT"), default="5432"),
    )
    timezone = prompt(
        "Timezone",
        first_existing(existing_backend.get("TIMEZONE"), existing_root.get("TIMEZONE"), default="America/Bogota"),
    )
    jwt_secret = first_existing(
        existing_backend.get("JWT_SECRET"),
        existing_root.get("JWT_SECRET"),
        default=token_urlsafe(48),
    )
    vault_key = first_existing(
        existing_backend.get("SECRET_VAULT_KEYS"),
        existing_root.get("SECRET_VAULT_KEYS"),
        default=fernet_key(),
    )
    azure_devops_pat = first_existing(
        existing_backend.get("AZURE_DEVOPS_PAT"),
        existing_root.get("AZURE_DEVOPS_PAT"),
    )
    local_projects_root = prompt(
        "Raíz local donde viven tus proyectos Python",
        first_existing(
            existing_root.get("DAGFLOW_LOCAL_PROJECTS_ROOT"),
            existing_backend.get("LOCAL_PROJECTS_HOST_ROOT"),
            default=str(Path.home()),
        ),
    )

    overwrite_root = yes_no("¿Sobrescribir .env raíz si existe?", False)
    overwrite_backend = yes_no("¿Sobrescribir backend/.env si existe?", False)

    wrote_root, root_backup = write_file(
        root_env,
        root_env_content(
            postgres_db=postgres_db,
            postgres_user=postgres_user,
            postgres_password=postgres_password,
            postgres_port=postgres_port,
            jwt_secret=jwt_secret,
            vault_key=vault_key,
            timezone=timezone,
            azure_devops_pat=azure_devops_pat,
            local_projects_root=local_projects_root,
        ),
        overwrite=overwrite_root,
    )
    wrote_backend, backend_backup = write_file(
        backend_env,
        backend_env_content(
            postgres_db=postgres_db,
            postgres_user=postgres_user,
            postgres_password=postgres_password,
            postgres_port=postgres_port,
            jwt_secret=jwt_secret,
            vault_key=vault_key,
            timezone=timezone,
            azure_devops_pat=azure_devops_pat,
        ),
        overwrite=overwrite_backend,
    )

    print()
    print("Resultado")
    print(f"- .env raíz: {'actualizado' if wrote_root else 'existía, no se tocó'}")
    if root_backup:
        print(f"  backup: {root_backup}")
    print(f"- backend/.env: {'actualizado' if wrote_backend else 'existía, no se tocó'}")
    if backend_backup:
        print(f"  backup: {backend_backup}")
    print(f"- Docker: {'disponible' if docker_available() else 'no disponible o no iniciado'}")
    print(
        "- Secrets Vault: "
        + (
            "clave existente preservada"
            if existing_backend.get("SECRET_VAULT_KEYS") or existing_root.get("SECRET_VAULT_KEYS")
            else "clave nueva generada"
        )
    )
    print(
        "- JWT: "
        + (
            "secreto existente preservado"
            if existing_backend.get("JWT_SECRET") or existing_root.get("JWT_SECRET")
            else "secreto nuevo generado"
        )
    )
    print()
    print("Siguientes comandos recomendados:")
    print("  docker compose up -d --build")
    print("  curl http://localhost:8000/api/health")
    print()
    print("Si vas a migrar datos SQLite existentes:")
    print("  cd backend")
    print("  .venv/bin/python scripts/migrate_sqlite_to_postgres.py \\")
    print("    --sqlite sqlite:///./stormflow.db \\")
    print(
        f"    --postgres postgresql+psycopg://{postgres_user}:***@localhost:{postgres_port}/{postgres_db} \\"
    )
    print("    --replace")


if __name__ == "__main__":
    main()
