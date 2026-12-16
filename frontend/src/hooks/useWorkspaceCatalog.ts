import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Boxes, Cable, Calendar, GitBranch, Play, type LucideIcon } from "lucide-react";
import { ExecutionsApi, IntegrationConnectionsApi, ProjectsApi, SchedulesApi, WorkflowsApi } from "../lib/api";
import { formatDate } from "../lib/format";
import { formatBogotaDate } from "../lib/bogotaTime";
import { useLanguage } from "../lib/i18n";
import { isTunneledAccess } from "../lib/networkProfile";
import type { Execution } from "../lib/types";
import { isListedConnection, type WorkspaceItem, type WorkspaceKind } from "../lib/workspaceNavigation";

export type WorkspaceResult = WorkspaceItem & {
  title: string;
  subtitle: string;
  group: string;
  icon: LucideIcon;
  keywords: string;
};

export function useExecutionResult() {
  const { language, t } = useLanguage();
  return useCallback((execution: Execution): WorkspaceResult => ({
    kind: "execution",
    id: execution.id,
    title: t("command.executionTitle").replace("{id}", String(execution.id)),
    subtitle: `${execution.status} · workflow #${execution.workflow_id} · ${formatDate(execution.started_at ?? execution.created_at, language)}`,
    group: t("nav.executions"),
    icon: Play,
    keywords: `${execution.id} ${execution.status} execution ejecucion workflow ${execution.workflow_id}`,
  }), [language, t]);
}

const SEARCH_KINDS: readonly WorkspaceKind[] = ["workflow", "project", "schedule", "connection", "execution"];

export function useWorkspaceCatalog(enabled: boolean, kinds = SEARCH_KINDS) {
  const { language, t } = useLanguage();
  const cacheWindow = isTunneledAccess() ? 5 * 60_000 : 60_000;
  const options = { staleTime: cacheWindow, gcTime: 10 * 60_000 };
  const workflows = useQuery({
    ...options,
    queryKey: ["workflows"],
    queryFn: WorkflowsApi.list,
    enabled: enabled && kinds.includes("workflow"),
  });
  const projects = useQuery({
    ...options,
    queryKey: ["projects"],
    queryFn: ProjectsApi.list,
    enabled: enabled && kinds.includes("project"),
  });
  const schedules = useQuery({
    ...options,
    queryKey: ["schedules"],
    queryFn: () => SchedulesApi.list(),
    enabled: enabled && kinds.includes("schedule"),
  });
  const connections = useQuery({
    ...options,
    queryKey: ["integration-connections"],
    queryFn: IntegrationConnectionsApi.list,
    enabled: enabled && kinds.includes("connection"),
  });
  const executions = useQuery({
    ...options,
    queryKey: ["executions", undefined],
    queryFn: ({ signal }) => ExecutionsApi.list(undefined, 200, signal),
    enabled: enabled && kinds.includes("execution"),
  });
  const describeExecution = useExecutionResult();

  const items = useMemo<WorkspaceResult[]>(() => [
    ...(workflows.isError ? [] : workflows.data ?? []).map((workflow): WorkspaceResult => ({
      kind: "workflow",
      id: workflow.id,
      title: workflow.name,
      subtitle: `${workflow.access_level === "owner" ? t("command.owner") : t("command.shared")} · ${t("command.updated").replace("{date}", formatDate(workflow.updated_at, language))}`,
      group: t("nav.workflows"),
      icon: GitBranch,
      keywords: `${workflow.description ?? ""} flujo workflow`,
    })),
    ...(projects.isError ? [] : projects.data ?? []).map((project): WorkspaceResult => ({
      kind: "project",
      id: project.id,
      title: project.name,
      subtitle: `${project.source} · ${project.entry_point ?? t("command.noEntryPoint")}`,
      group: t("nav.projects"),
      icon: Boxes,
      keywords: `${project.description ?? ""} proyecto project`,
    })),
    ...(schedules.isError ? [] : schedules.data ?? []).map((schedule): WorkspaceResult => ({
      kind: "schedule",
      id: schedule.id,
      title: schedule.name,
      subtitle: `${schedule.is_active ? t("workflows.active") : t("workflows.paused")} · ${t("command.next").replace("{date}", formatBogotaDate(schedule.next_run_at, language))}`,
      group: t("nav.schedules"),
      icon: Calendar,
      keywords: `${schedule.frequency} rutina routine schedule calendario calendarizacion`,
    })),
    ...(connections.isError ? [] : connections.data ?? []).filter(isListedConnection).map((connection): WorkspaceResult => ({
      kind: "connection",
      id: connection.id,
      title: connection.name,
      subtitle: connection.provider === "impala_odbc" ? "Impala ODBC" : "Microsoft Outlook",
      group: t("nav.connections"),
      icon: Cable,
      keywords: "conexion connection",
    })),
    ...(executions.isError ? [] : executions.data ?? []).map(describeExecution),
  ], [
    connections.data, connections.isError, describeExecution, executions.data, executions.isError, language,
    projects.data, projects.isError, schedules.data, schedules.isError, t, workflows.data, workflows.isError,
  ]);

  return {
    items,
    loading: workflows.isLoading || projects.isLoading || schedules.isLoading || connections.isLoading || executions.isLoading,
  };
}
