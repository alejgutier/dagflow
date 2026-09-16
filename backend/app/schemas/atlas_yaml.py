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
