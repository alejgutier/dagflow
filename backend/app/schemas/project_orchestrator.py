from __future__ import annotations

from typing import Any, Optional

from pydantic import BaseModel, Field


class ProjectOrchestratorParameter(BaseModel):
    key: str = Field(..., min_length=1)
    value: Any = ""


class ProjectOrchestratorTask(BaseModel):
    name: str = Field(..., min_length=1)
    kwargs: Any = Field(default_factory=list)


class ProjectOrchestratorArgument(BaseModel):
    flags: list[str] = Field(default_factory=list)
    dest: str
    type: Optional[str] = None
    default: Any = None
    help: Optional[str] = None


class ProjectOrchestratorStep(BaseModel):
    name: str = Field(..., min_length=1)
    enabled: bool = True
    source_enabled: bool = True
    order: int = 0
    parameters: list[ProjectOrchestratorParameter] = Field(default_factory=list)
    tasks: list[ProjectOrchestratorTask] = Field(default_factory=list)
    module_path: Optional[str] = None
    file_exists: bool = False
    create_file: bool = False


class ProjectOrchestratorRead(BaseModel):
    available: bool
    project_id: int
    project_name: str
    project_root: Optional[str] = None
    package_name: Optional[str] = None
    package_path: Optional[str] = None
    config_path: Optional[str] = None
    execution_path: Optional[str] = None
    steps: list[ProjectOrchestratorStep] = Field(default_factory=list)
    global_parameters: list[ProjectOrchestratorParameter] = Field(default_factory=list)
    arguments: list[ProjectOrchestratorArgument] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class ProjectOrchestratorUpdate(BaseModel):
    package_name: Optional[str] = None
    steps: list[ProjectOrchestratorStep] = Field(default_factory=list)
    global_parameters: list[ProjectOrchestratorParameter] = Field(default_factory=list)


class ProjectOrchestratorSourceRead(BaseModel):
    step_name: str
    relative_path: str
    content: str = ""
    sha256: str
    bytes: int = 0
    modified_at: Optional[float] = None
    exists: bool = True
    syntax_ok: bool = True
    syntax_message: Optional[str] = None
    syntax_line: Optional[int] = None
    syntax_column: Optional[int] = None


class ProjectOrchestratorSourceValidate(BaseModel):
    content: str = ""


class ProjectOrchestratorSourceWrite(ProjectOrchestratorSourceValidate):
    expected_sha256: str = Field(..., min_length=1)


class ProjectOrchestratorSourceValidation(BaseModel):
    ok: bool
    message: str
    line: Optional[int] = None
    column: Optional[int] = None


class ProjectOrchestratorFileRead(BaseModel):
    file_key: str
    language: str
    relative_path: str
    content: str = ""
    sha256: str
    bytes: int = 0
    modified_at: Optional[float] = None
    exists: bool = True
    syntax_ok: bool = True
    syntax_message: Optional[str] = None
    syntax_line: Optional[int] = None
    syntax_column: Optional[int] = None


class ProjectOrchestratorFileValidate(BaseModel):
    content: str = ""


class ProjectOrchestratorFileWrite(ProjectOrchestratorFileValidate):
    expected_sha256: str = Field(..., min_length=1)


class ProjectOrchestratorTreeEntry(BaseModel):
    path: str
    name: str
    kind: str
    language: Optional[str] = None
    editable: bool = False
    bytes: int = 0
    modified_at: Optional[float] = None
    children: list["ProjectOrchestratorTreeEntry"] = Field(default_factory=list)


class ProjectOrchestratorTreeRead(BaseModel):
    root_label: str
    entries: list[ProjectOrchestratorTreeEntry] = Field(default_factory=list)
    total_files: int = 0
    truncated: bool = False


class ProjectOrchestratorTreeFileRead(BaseModel):
    path: str
    name: str
    language: str
    content: str = ""
    sha256: str
    bytes: int = 0
    modified_at: Optional[float] = None
    editable: bool = True
    syntax_ok: bool = True
    syntax_message: Optional[str] = None
    syntax_line: Optional[int] = None
    syntax_column: Optional[int] = None


class ProjectSourceSearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    replacement: str = Field(default="", max_length=4096)
    case_sensitive: bool = False
    whole_word: bool = False
    regex: bool = False
    include: str = Field(default="", max_length=500)
    exclude: str = Field(default="", max_length=500)


class ProjectSourceRevision(BaseModel):
    path: str = Field(min_length=1, max_length=4096)
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


class ProjectSourceMatch(BaseModel):
    index: int
    line: int
    column: int
    length: int
    preview_start: int
    preview_length: int
    replacement_preview: str
    before: str
    after: str


class ProjectSourceMatchPageRequest(ProjectSourceSearchRequest, ProjectSourceRevision):
    offset: int = Field(ge=0)


class ProjectSourceFileMatches(ProjectSourceRevision):
    count: int
    examples: list[ProjectSourceMatch]


class ProjectSourceSearchResult(BaseModel):
    files: list[ProjectSourceFileMatches]
    skipped_files: int


class ProjectSourceReplaceRequest(ProjectSourceSearchRequest):
    files: list[ProjectSourceRevision] = Field(min_length=1, max_length=1000)
    preserve_local_source: bool = False
    match_index: Optional[int] = Field(default=None, ge=0)


class ProjectSourceReplaceResult(BaseModel):
    files: list[str]
    replacements: int
    preserve_local_source: bool
    undo: Optional["ProjectSourceUndoInfo"] = None


class ProjectSourceUndoInfo(BaseModel):
    token: str = Field(pattern=r"^[a-f0-9]{32}$")
    file_count: int


class ProjectSourceUndoRequest(BaseModel):
    token: str = Field(pattern=r"^[a-f0-9]{32}$")


class ProjectOrchestratorTreeCreateFile(BaseModel):
    directory: str = ""
    name: str = Field(..., min_length=1, max_length=255)


class ProjectOrchestratorTreeRenameEntry(BaseModel):
    path: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1, max_length=255)


class ProjectOrchestratorTreeEntryPath(BaseModel):
    path: str = Field(..., min_length=1)


class ProjectOrchestratorTreeReveal(BaseModel):
    path: str = ""


class ProjectOrchestratorTreeMutationRead(BaseModel):
    path: str
    name: str
    kind: str
    previous_path: Optional[str] = None


class ProjectOrchestratorSqlFragment(BaseModel):
    id: str
    step_name: str
    relative_path: str
    source_kind: str
    statement_type: str
    content: str
    line_start: int
    line_end: int
    editable: bool = False
    confidence: str = "exact"
    tables_read: list[str] = Field(default_factory=list)
    tables_written: list[str] = Field(default_factory=list)
    parameters: list[str] = Field(default_factory=list)
    host_sha256: str


class ProjectOrchestratorSqlWrite(BaseModel):
    content: str = Field(..., min_length=1)
    expected_sha256: str = Field(..., min_length=1)


class ProjectOrchestratorPlanStep(BaseModel):
    name: str
    order: int
    enabled: bool
    relative_path: Optional[str] = None
    file_exists: bool = False
    sql_count: int = 0
    task_count: int = 0
    warnings: list[str] = Field(default_factory=list)


class ProjectOrchestratorExecutionPlan(BaseModel):
    command: list[str] = Field(default_factory=list)
    command_display: str = ""
    working_directory: str = "."
    runtime: str = "Python de Dagflow"
    entry_point: Optional[str] = None
    arguments_source: str = "project_default"
    steps: list[ProjectOrchestratorPlanStep] = Field(default_factory=list)


class ProjectOrchestratorLatestRun(BaseModel):
    execution_id: int
    workflow_id: int
    workflow_name: str
    node_key: str
    node_name: str
    status: str
    trigger: str
    started_at: Optional[str] = None
    finished_at: Optional[str] = None
    duration_seconds: Optional[float] = None


class ProjectOrchestratorUsage(BaseModel):
    workflow_id: int
    workflow_name: str
    node_key: str
    node_name: str
    latest_run: Optional[ProjectOrchestratorLatestRun] = None


class ProjectRecoveryReadiness(BaseModel):
    status: str
    message: str
    recovery_enabled: bool = False
    catalog_declared: bool = False
    checkpoint_count: int = 0
    sql_total: int = 0
    read_sql: int = 0
    effectful_sql: int = 0
    dynamic_sql: int = 0
    manual_review_count: int = 0
    starter_snippet: str = ""


class ProjectOrchestratorStudio(BaseModel):
    project_id: int
    project_name: str
    root_label: str
    impact_count: int = 0
    usages: list[ProjectOrchestratorUsage] = Field(default_factory=list)
    latest_run: Optional[ProjectOrchestratorLatestRun] = None
    plan: ProjectOrchestratorExecutionPlan
    sql_fragments: list[ProjectOrchestratorSqlFragment] = Field(default_factory=list)
    recovery_readiness: ProjectRecoveryReadiness
    warnings: list[str] = Field(default_factory=list)
