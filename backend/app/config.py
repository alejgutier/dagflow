"""Application configuration loaded from environment variables / .env file."""
from __future__ import annotations

import os
from pathlib import Path
from typing import List, Optional

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parent.parent
PROJECT_DIR = BASE_DIR.parent

DEFAULT_CORS_ORIGIN_REGEX = (
    r"^https?://("
    r"localhost|127\.0\.0\.1|\[::1\]|"
    r"10(?:\.\d{1,3}){3}|"
    r"192\.168(?:\.\d{1,3}){2}|"
    r"172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2}"
    r")(?::\d+)?$"
)
DEFAULT_SPARKY_BC_VERSION = "2.11.7"
APP_TIME_ZONE = "America/Bogota"


class Settings(BaseSettings):
    """Global settings for the Dagflow backend.

    Note: list-typed fields would be parsed as JSON by pydantic-settings v2,
    so we keep CORS as a comma-separated string and split it on demand via
    the `cors_origins` property below.
    """

    model_config = SettingsConfigDict(
        env_file=(str(PROJECT_DIR / ".env"), str(BASE_DIR / ".env")),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
        protected_namespaces=(),
    )

    app_name: str = "Dagflow"
    debug: bool = True
    enterprise_mode_enabled: bool = Field(default=False, validation_alias="DAGFLOW_ENTERPRISE_MODE")
    enterprise_profile_name: str = Field(default="Local controlado", validation_alias="DAGFLOW_ENTERPRISE_PROFILE")
    local_library_mode: bool = Field(default=True, validation_alias="DAGFLOW_LOCAL_MODE")
    auth_enabled: bool = Field(default=False, validation_alias="AUTH_ENABLED")
    admin_module_enabled: bool = Field(default=False, validation_alias="DAGFLOW_ENABLE_ADMIN_MODULE")
    development_admin_email: str = Field(default="", validation_alias="DAGFLOW_DEVELOPMENT_ADMIN_EMAIL")
    desktop_development_enabled: bool = Field(default=False, validation_alias="DAGFLOW_DESKTOP_DEVELOPMENT_ENABLED")
    desktop_development_password_gate: bool = Field(default=False, validation_alias="DAGFLOW_DESKTOP_DEVELOPMENT_PASSWORD_GATE")
    local_user_username: str = Field(default="", validation_alias="DAGFLOW_LOCAL_USER")
    local_user_full_name: str = Field(default="", validation_alias="DAGFLOW_LOCAL_FULL_NAME")
    desktop_data_home: Optional[Path] = Field(default=None, validation_alias="DAGFLOW_DESKTOP_DATA_HOME")

    database_url: str = f"sqlite:///{BASE_DIR / 'dagflow.db'}"
    db_pool_size: int = Field(default=5, validation_alias="DB_POOL_SIZE")
    db_max_overflow: int = Field(default=10, validation_alias="DB_MAX_OVERFLOW")
    db_pool_recycle_seconds: int = Field(default=1800, validation_alias="DB_POOL_RECYCLE_SECONDS")
    sqlite_busy_timeout_ms: int = Field(default=120000, validation_alias="SQLITE_BUSY_TIMEOUT_MS")
    sqlite_journal_mode: str = Field(default="WAL", validation_alias="SQLITE_JOURNAL_MODE")
    sqlite_synchronous: str = Field(default="NORMAL", validation_alias="SQLITE_SYNCHRONOUS")
    sqlite_wal_autocheckpoint: int = Field(default=1000, validation_alias="SQLITE_WAL_AUTOCHECKPOINT")
    sqlite_cache_size_kib: int = Field(default=65536, validation_alias="SQLITE_CACHE_SIZE_KIB")
    sqlite_mmap_size_mb: int = Field(default=256, validation_alias="SQLITE_MMAP_SIZE_MB")
    sqlite_temp_store: str = Field(default="MEMORY", validation_alias="SQLITE_TEMP_STORE")
    sqlite_backup_enabled: bool = Field(default=True, validation_alias="SQLITE_BACKUP_ENABLED")
    sqlite_backup_dir: Path = Field(default=BASE_DIR / "backups", validation_alias="SQLITE_BACKUP_DIR")
    sqlite_backup_interval_minutes: int = Field(default=360, validation_alias="SQLITE_BACKUP_INTERVAL_MINUTES")
    sqlite_backup_retention: int = Field(default=30, validation_alias="SQLITE_BACKUP_RETENTION")

    workspaces_dir: Path = BASE_DIR / "workspaces"
    logs_dir: Path = BASE_DIR / "logs"
    serve_frontend: bool = Field(default=True, validation_alias="SERVE_FRONTEND")
    api_docs_enabled: bool = Field(default=False, validation_alias="API_DOCS_ENABLED")
    api_timing_debug_threshold_ms: int = Field(default=1500, validation_alias="DAGFLOW_API_TIMING_DEBUG_MS")
    api_timing_warning_threshold_ms: int = Field(default=10000, validation_alias="DAGFLOW_API_TIMING_WARNING_MS")
    etl_inventory_cache_ttl_seconds: float = Field(default=60.0, validation_alias="DAGFLOW_ETL_INVENTORY_CACHE_TTL_SECONDS")
    etl_schema_cache_ttl_seconds: float = Field(default=60.0, validation_alias="DAGFLOW_ETL_SCHEMA_CACHE_TTL_SECONDS")
    etl_preview_cache_ttl_seconds: float = Field(default=20.0, validation_alias="DAGFLOW_ETL_PREVIEW_CACHE_TTL_SECONDS")
    frontend_dist_dir: Path = Field(
        default=BASE_DIR.parent / "frontend" / "dist",
        validation_alias="FRONTEND_DIST_DIR",
    )
    local_projects_host_root: Optional[str] = Field(
        default=None,
        validation_alias="LOCAL_PROJECTS_HOST_ROOT",
    )
    local_projects_container_root: Optional[str] = Field(
        default=None,
        validation_alias="LOCAL_PROJECTS_CONTAINER_ROOT",
    )
    sparky_runtime_root: Path = Field(
        default=Path.home() / ".dagflow" / "runtimes" / "sparky",
        validation_alias="DAGFLOW_SPARKY_RUNTIME_ROOT",
    )
    sparky_runtime_python: str = Field(default="", validation_alias="DAGFLOW_SPARKY_PYTHON")
    sparky_bc_package: str = Field(default="sparky-bc", validation_alias="DAGFLOW_SPARKY_BC_PACKAGE")
    sparky_bc_version: str = Field(default=DEFAULT_SPARKY_BC_VERSION, validation_alias="DAGFLOW_SPARKY_BC_VERSION")
    sparky_runtime_extra_packages_raw: str = Field(
        default="polars==1.35.2,pyarrow==21.0.0,openpyxl==3.1.5",
        validation_alias="DAGFLOW_SPARKY_RUNTIME_EXTRA_PACKAGES",
    )
    model_scoring_isolated_runtime_enabled: bool = Field(
        default=True,
        validation_alias="DAGFLOW_MODEL_SCORING_ISOLATED",
    )
    model_scoring_runtime_root: Path = Field(
        default=Path.home() / ".dagflow" / "runtimes" / "model-scoring",
        validation_alias="DAGFLOW_MODEL_SCORING_RUNTIME_ROOT",
    )
    model_scoring_runtime_python: str = Field(default="", validation_alias="DAGFLOW_MODEL_SCORING_PYTHON")
    model_scoring_runtime_extra_packages_raw: str = Field(
        default="polars==1.35.2,pyarrow==21.0.0,pandas==2.2.3,joblib",
        validation_alias="DAGFLOW_MODEL_SCORING_RUNTIME_EXTRA_PACKAGES",
    )

    default_python: str = "python" if os.name == "nt" else "python3"
    execution_enable_python_script: bool = Field(
        default=True,
        validation_alias="EXECUTION_ENABLE_PYTHON_SCRIPT",
    )
    execution_enable_shell_commands: bool = Field(
        default=True,
        validation_alias="EXECUTION_ENABLE_SHELL_COMMANDS",
    )
    execution_enable_shell_interpreters: bool | None = Field(default=None, validation_alias="EXECUTION_ENABLE_SHELL_INTERPRETERS")
    execution_shell_allowed_commands_raw: str = Field(
        default="hostname,whoami,uname,id,true,false,where,ipconfig,systeminfo,tasklist,aws",
        validation_alias="EXECUTION_SHELL_ALLOWED_COMMANDS",
    )
    execution_shell_blocked_commands_raw: str = Field(
        default=(
            "rm,shred,dd,mkfs,shutdown,reboot,halt,poweroff,sudo,su,"
            "sh,bash,zsh,fish,cmd,powershell,pwsh,python,python3,node,perl,ruby,php,"
            "curl,wget,ssh,scp,sftp,nc,ncat,telnet,ftp,env,xargs,find,make"
        ),
        validation_alias="EXECUTION_SHELL_BLOCKED_COMMANDS",
    )
    execution_shell_allowed_executable_roots_raw: Optional[str] = Field(
        default=None,
        validation_alias="EXECUTION_SHELL_ALLOWED_EXECUTABLE_ROOTS",
    )
    execution_allowed_cwd_roots_raw: Optional[str] = Field(
        default=None,
        validation_alias="EXECUTION_ALLOWED_CWD_ROOTS",
    )
    execution_require_query_lz_dangerous_approval: bool = Field(
        default=True,
        validation_alias="EXECUTION_REQUIRE_QUERY_LZ_DANGEROUS_APPROVAL",
    )
    execution_dispatch_mode: str = Field(
        default="embedded",
        validation_alias="EXECUTION_DISPATCH_MODE",
    )
    execution_node_concurrency: int = Field(
        default=8,
        validation_alias="EXECUTION_NODE_CONCURRENCY",
    )
    execution_worker_id: Optional[str] = Field(
        default=None,
        validation_alias="EXECUTION_WORKER_ID",
    )
    execution_worker_concurrency: int = Field(
        default=4,
        validation_alias="EXECUTION_WORKER_CONCURRENCY",
    )
    execution_worker_poll_seconds: float = Field(
        default=1.5,
        validation_alias="EXECUTION_WORKER_POLL_SECONDS",
    )
    execution_worker_heartbeat_seconds: float = Field(
        default=5.0,
        validation_alias="EXECUTION_WORKER_HEARTBEAT_SECONDS",
    )
    execution_worker_stale_minutes: int = Field(
        default=180,
        validation_alias="EXECUTION_WORKER_STALE_MINUTES",
    )

    azure_devops_pat: Optional[str] = None

    # Comma-separated string in .env  ->  exposed as a list via .cors_origins
    # Accepts both CORS_ORIGINS and CORS_ORIGINS_RAW from the environment.
    cors_origins_raw: str = Field(
        default=(
            "http://localhost:5173,"
            "http://127.0.0.1:5173,"
            "http://localhost:8000,"
            "http://127.0.0.1:8000"
        ),
        validation_alias="CORS_ORIGINS",
    )
    cors_origin_regex_raw: Optional[str] = Field(
        default=DEFAULT_CORS_ORIGIN_REGEX,
        validation_alias="CORS_ORIGIN_REGEX",
    )

    # Dagflow's scheduling contract is deliberately fixed to Colombian civil
    # time.  Do not inherit the host/Windows timezone: packaged installations
    # must behave exactly like the corporate Bogotá environment.
    timezone: str = Field(default=APP_TIME_ZONE, validation_alias="DAGFLOW_TIMEZONE")

    @field_validator("timezone", mode="before")
    @classmethod
    def force_bogota_timezone(cls, _value: object) -> str:
        return APP_TIME_ZONE

    # JWT auth
    jwt_secret: str = "change-me-in-production-please-set-JWT_SECRET"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 60 * 24  # 24h
    auth_cookie_name: str = Field(default="dagflow_session", validation_alias="AUTH_COOKIE_NAME")
    auth_cookie_secure: bool = Field(default=False, validation_alias="AUTH_COOKIE_SECURE")
    auth_cookie_samesite: str = Field(default="lax", validation_alias="AUTH_COOKIE_SAMESITE")

    # Corporate SSO via Microsoft Entra ID / OpenID Connect.
    sso_enabled: bool = Field(default=False, validation_alias="SSO_ENABLED")
    entra_tenant_id: Optional[str] = Field(default=None, validation_alias="ENTRA_TENANT_ID")
    entra_client_id: Optional[str] = Field(default=None, validation_alias="ENTRA_CLIENT_ID")
    entra_client_secret: Optional[str] = Field(default=None, validation_alias="ENTRA_CLIENT_SECRET")
    entra_redirect_uri: Optional[str] = Field(default=None, validation_alias="ENTRA_REDIRECT_URI")
    sso_allowed_domains_raw: Optional[str] = Field(default=None, validation_alias="SSO_ALLOWED_DOMAINS")
    sso_auto_create_users: bool = Field(default=False, validation_alias="SSO_AUTO_CREATE_USERS")
    sso_default_admins_raw: Optional[str] = Field(default=None, validation_alias="SSO_DEFAULT_ADMINS")

    # Secrets Vault.
    # SECRET_VAULT_KEYS accepts one or more Fernet keys separated by commas.
    # First key encrypts new values; remaining keys decrypt old values during rotation.
    secret_vault_keys_raw: Optional[str] = Field(
        default=None,
        validation_alias="SECRET_VAULT_KEYS",
    )
    secret_vault_allow_legacy_decrypt: bool = Field(
        default=True,
        validation_alias="SECRET_VAULT_ALLOW_LEGACY_DECRYPT",
    )

    @property
    def cors_origins(self) -> List[str]:
        return [o.strip() for o in self.cors_origins_raw.split(",") if o.strip()]

    @property
    def cors_origin_regex(self) -> Optional[str]:
        return self.cors_origin_regex_raw.strip() if self.cors_origin_regex_raw else None

    @property
    def secret_vault_keys(self) -> List[str]:
        if not self.secret_vault_keys_raw:
            return []
        return [
            key.strip()
            for key in self.secret_vault_keys_raw.split(",")
            if key.strip()
        ]

    @property
    def frontend_dist_path(self) -> Path:
        path = self.frontend_dist_dir.expanduser()
        if path.is_absolute():
            return path.resolve()
        return (BASE_DIR / path).resolve()

    @property
    def execution_shell_blocked_commands(self) -> List[str]:
        return [
            item.strip().lower()
            for item in self.execution_shell_blocked_commands_raw.split(",")
            if item.strip()
        ]

    @property
    def execution_shell_allowed_commands(self) -> List[str]:
        return [
            item.strip().lower().removesuffix(".exe")
            for item in self.execution_shell_allowed_commands_raw.split(",")
            if item.strip()
        ]

    @property
    def execution_shell_allowed_executable_roots(self) -> List[Path]:
        raw = self.execution_shell_allowed_executable_roots_raw
        if raw:
            return [Path(item.strip()).expanduser().resolve() for item in raw.split(os.pathsep) if item.strip()]
        if os.name == "nt":
            system_root = Path(os.environ.get("SystemRoot", r"C:\Windows"))
            candidates = [system_root / "System32"]
            for variable in ("ProgramW6432", "ProgramFiles"):
                if base := os.environ.get(variable):
                    candidates.append(Path(base) / "Amazon" / "AWSCLIV2")
            if local_app_data := os.environ.get("LOCALAPPDATA"):
                candidates.append(Path(local_app_data) / "Programs" / "Amazon" / "AWSCLIV2")
            return list(dict.fromkeys(candidate.resolve() for candidate in candidates))
        return [
            Path(item).resolve()
            for item in (
                "/bin",
                "/usr/bin",
                "/usr/local/bin",
                "/usr/local/aws-cli/v2/current/bin",
            )
        ]

    @property
    def execution_allowed_cwd_roots(self) -> List[Path]:
        raw = self.execution_allowed_cwd_roots_raw
        if not raw:
            return [self.workspaces_dir]
        return [Path(item.strip()).expanduser().resolve() for item in raw.split(",") if item.strip()]

    @property
    def normalized_execution_dispatch_mode(self) -> str:
        return self.execution_dispatch_mode.strip().lower().replace("-", "_")

    @property
    def execution_uses_embedded_dispatcher(self) -> bool:
        return self.normalized_execution_dispatch_mode in {
            "embedded",
            "inline",
            "in_process",
            "thread",
            "threads",
        }

    @property
    def sso_allowed_domains(self) -> List[str]:
        if not self.sso_allowed_domains_raw:
            return []
        return [
            domain.strip().lower().lstrip("@")
            for domain in self.sso_allowed_domains_raw.split(",")
            if domain.strip()
        ]

    @property
    def sso_default_admins(self) -> List[str]:
        if not self.sso_default_admins_raw:
            return []
        return [
            username.strip().lower().split("\\", 1)[-1].split("@", 1)[0]
            for username in self.sso_default_admins_raw.split(",")
            if username.strip()
        ]

    @field_validator(
        "workspaces_dir",
        "logs_dir",
        "frontend_dist_dir",
        "sqlite_backup_dir",
        "sparky_runtime_root",
        "model_scoring_runtime_root",
        mode="before",
    )
    @classmethod
    def to_path(cls, v):
        return Path(v) if not isinstance(v, Path) else v

    @field_validator("cors_origins_raw")
    @classmethod
    def reject_open_cors(cls, value: str):
        origins = [origin.strip() for origin in str(value).split(",") if origin.strip()]
        if any(origin == "*" for origin in origins):
            raise ValueError("CORS_ORIGINS cannot contain '*'. Configure explicit frontend origins.")
        return value

    @field_validator("cors_origin_regex_raw")
    @classmethod
    def reject_open_cors_regex(cls, value: Optional[str]):
        if not value:
            return value
        normalized = value.strip()
        if normalized in {".*", "^.*$", r"^https?://.*$"}:
            raise ValueError(
                "CORS_ORIGIN_REGEX is too open. Configure private network origins or explicit hostnames."
            )
        return value

    @field_validator("auth_cookie_samesite")
    @classmethod
    def normalize_auth_cookie_samesite(cls, value: str):
        normalized = str(value or "").strip().lower()
        if normalized not in {"lax", "strict", "none"}:
            raise ValueError("AUTH_COOKIE_SAMESITE must be one of: lax, strict, none.")
        return normalized

    def ensure_directories(self) -> None:
        """Make sure the working directories exist."""
        self.workspaces_dir.mkdir(parents=True, exist_ok=True)
        self.logs_dir.mkdir(parents=True, exist_ok=True)
        if self.sqlite_backup_enabled and self.database_url.startswith("sqlite"):
            self.sqlite_backup_dir.mkdir(parents=True, exist_ok=True)


settings = Settings()
settings.ensure_directories()
