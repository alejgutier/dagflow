from __future__ import annotations

from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class AtlasYamlFeature(BaseModel):
    name: str
    config: Dict[str, Any] = Field(default_factory=dict)
    parameter_count: int = 0
    nested_keys: List[str] = Field(default_factory=list)


class AtlasYamlModule(BaseModel):
    name: str
    features: List[AtlasYamlFeature] = Field(default_factory=list)


class AtlasYamlInspectRequest(BaseModel):
    yaml_path: Optional[str] = None
    yaml_text: Optional[str] = None


class AtlasYamlInspectResponse(BaseModel):
    available: bool = True
    yaml_path: Optional[str] = None
    yaml_text: str
    module_count: int = 0
    feature_count: int = 0
    modules: List[AtlasYamlModule] = Field(default_factory=list)
    errors: List[str] = Field(default_factory=list)


class AtlasYamlRenderRequest(AtlasYamlInspectRequest):
    selected_modules: List[str] = Field(default_factory=list)
    selected_features: Dict[str, List[str]] = Field(default_factory=dict)
    feature_overrides: Dict[str, Dict[str, Any]] = Field(default_factory=dict)


class AtlasYamlRenderResponse(BaseModel):
    yaml_text: str
    module_count: int = 0
    feature_count: int = 0
    modules: List[AtlasYamlModule] = Field(default_factory=list)


class AtlasYamlOverwriteRequest(BaseModel):
    yaml_path: str
    yaml_text: str


class AtlasYamlOverwriteResponse(BaseModel):
    ok: bool
    path: str
    bytes: int


class AtlasYamlPickFileResponse(BaseModel):
    path: Optional[str] = None
    cancelled: bool = False
    error: Optional[str] = None


class AtlasDesktopLaunchRequest(BaseModel):
    python_executable: Optional[str] = None
    yaml_path: Optional[str] = None
    workspace_directory: Optional[str] = None


class AtlasDesktopYamlCandidate(BaseModel):
    path: str
    modified_at: str
    bytes: int = 0
    created: bool = False


class AtlasDesktopSessionResponse(BaseModel):
    session_id: str
    pid: int
    running: bool
    return_code: Optional[int] = None
    error: Optional[str] = None
    started_at: str
    watch_directory: str
    yaml_candidates: List[AtlasDesktopYamlCandidate] = Field(default_factory=list)
    log_path: Optional[str] = None
    atlas_version: Optional[str] = None
    qt_version: Optional[str] = None
    pyqt_version: Optional[str] = None
