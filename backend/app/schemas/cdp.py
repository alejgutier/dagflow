from __future__ import annotations

from typing import Optional

from pydantic import BaseModel


class CdpCmlJobRead(BaseModel):
    id: str
    name: str
    project_id: str
    project_name: str
    script: Optional[str] = None
    status: Optional[str] = None


class CdpCmlProjectRead(BaseModel):
    id: str
    name: str


class CdpCmlProjectFileRead(BaseModel):
    path: str
    content: str
    encoding: str = "utf-8"


class CdpCmlProjectFileWrite(BaseModel):
    cml_host: str
    api_key_secret_id: int
    project_id: str
    file_path: str
    content: str
    overwrite: bool = True
