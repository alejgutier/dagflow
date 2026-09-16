"""Dagflow execution engine.

Submodules:
    source_manager - resolve a Project to a usable working directory (local or cloned Azure DevOps repo).
    process_runner - subprocess wrapper that streams stdout/stderr line by line.
    graph          - topological ordering and dependency resolution for workflow nodes.
    executors      - per-NodeType handlers (PYTHON_PROJECT, PYTHON_SCRIPT, SHELL_COMMAND, WAIT, ...).
    runner         - top-level orchestration: runs an Execution end-to-end.
    registry       - in-process registry of running executions (used for cancellation).
"""

from .registry import execution_registry


def trigger_workflow_run(*args, **kwargs):
    from .runner import trigger_workflow_run as _trigger_workflow_run

    return _trigger_workflow_run(*args, **kwargs)


def dispatch_embedded_execution(*args, **kwargs):
    from .runner import dispatch_embedded_execution as _dispatch_embedded_execution

    return _dispatch_embedded_execution(*args, **kwargs)


def retry_execution(*args, **kwargs):
    from .runner import retry_execution as _retry_execution

    return _retry_execution(*args, **kwargs)


def cancel_execution(*args, **kwargs):
    from .runner import cancel_execution as _cancel_execution

    return _cancel_execution(*args, **kwargs)


def resume_paused_approval_execution(*args, **kwargs):
    from .runner import resume_paused_approval_execution as _resume

    return _resume(*args, **kwargs)

__all__ = [
    "trigger_workflow_run",
    "dispatch_embedded_execution",
    "retry_execution",
    "cancel_execution",
    "resume_paused_approval_execution",
    "execution_registry",
]
