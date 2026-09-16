import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import { CdpApi } from "../../../../lib/api";
import type { CdpCmlJob, CdpCmlProject } from "../../../../lib/types";
import { resolveCdpScriptParameterTokens } from "./parameters";
import { parseLegacyCmlJobUrl } from "./cdpConfig";
import type { NodeFormState, SensorOutputParameterOption } from "./types";

type Translate = (es: string, en: string) => string;

interface UseCdpJobControllerParams {
  initialConfig: Record<string, unknown>;
  initialSignature: string;
  open: boolean;
  setState: Dispatch<SetStateAction<NodeFormState>>;
  state: NodeFormState;
  sensorOutputParameters: SensorOutputParameterOption[];
  tr: Translate;
  type: string;
  workflowParameters: Record<string, unknown>;
}

export function useCdpJobController({
  initialConfig,
  initialSignature,
  open,
  setState,
  state,
  sensorOutputParameters,
  tr,
  type,
  workflowParameters,
}: UseCdpJobControllerParams) {
  const [cmlScriptContent, setCmlScriptContent] = useState("");
  const [cmlScriptPersistedContent, setCmlScriptPersistedContent] = useState("");
  const [cmlScriptLoadedPath, setCmlScriptLoadedPath] = useState("");
  const [cmlScriptLoadConfirmed, setCmlScriptLoadConfirmed] = useState(false);
  const [cmlScriptError, setCmlScriptError] = useState<string | null>(null);
  const [cmlScriptSaved, setCmlScriptSaved] = useState<string | null>(null);
  const cmlApiMode = "v2";
  const isLegacyCml = false;
  const cmlHost = String(state.config.cml_host ?? "").trim();
  const cmlApiKeySecretId = state.config.api_key_secret_id
    ? Number(state.config.api_key_secret_id)
    : null;
  const selectedCmlProjectId = String(state.config.project_id ?? "").trim();
  const selectedCmlProjectName = String(state.config.project_name ?? "").trim();
  const cmlJobScriptPath = String(
    state.config.job_script_path ?? state.config.script ?? "",
  ).trim();
  const canLoadCmlScript = Boolean(
    cmlHost && cmlApiKeySecretId && selectedCmlProjectId && cmlJobScriptPath,
  );

  useEffect(() => {
    if (!open) return;
    setCmlScriptContent(String(initialConfig.job_script_content ?? ""));
    setCmlScriptPersistedContent(String(initialConfig.job_script_content ?? ""));
    setCmlScriptLoadedPath(String(initialConfig.job_script_path ?? ""));
    setCmlScriptLoadConfirmed(
      typeof initialConfig.job_script_content === "string" &&
        String(initialConfig.job_script_content).length > 0 &&
        String(initialConfig.job_script_path ?? "").trim() !== "",
    );
    setCmlScriptError(null);
    setCmlScriptSaved(null);
  }, [initialConfig, initialSignature, open]);

  const cmlProjects = useQuery({
    queryKey: ["cdp-cml-projects", cmlHost, cmlApiKeySecretId, cmlApiMode],
    queryFn: () =>
      CdpApi.cmlProjects({
        cml_host: cmlHost,
        api_key_secret_id: cmlApiKeySecretId!,
      }),
    enabled: type === "run_cdp_job" && Boolean(cmlHost && cmlApiKeySecretId),
    staleTime: 60_000,
  });

  const cmlJobs = useQuery({
    queryKey: [
      "cdp-cml-project-jobs",
      cmlHost,
      cmlApiKeySecretId,
      selectedCmlProjectId,
      selectedCmlProjectName,
      cmlApiMode,
    ],
    queryFn: () =>
      CdpApi.cmlProjectJobs({
        cml_host: cmlHost,
        api_key_secret_id: cmlApiKeySecretId!,
        project_id: selectedCmlProjectId,
        project_name: selectedCmlProjectName || undefined,
      }),
    enabled:
      type === "run_cdp_job" &&
      Boolean(cmlHost && cmlApiKeySecretId && selectedCmlProjectId),
    staleTime: 60_000,
  });

  const resetCmlScriptState = () => {
    setCmlScriptContent("");
    setCmlScriptPersistedContent("");
    setCmlScriptLoadedPath("");
    setCmlScriptLoadConfirmed(false);
    setCmlScriptError(null);
    setCmlScriptSaved(null);
  };

  const loadCmlScript = useMutation({
    mutationFn: () =>
      CdpApi.cmlProjectFile({
        cml_host: cmlHost,
        api_key_secret_id: cmlApiKeySecretId!,
        project_id: selectedCmlProjectId,
        file_path: cmlJobScriptPath,
      }),
    onMutate: () => {
      setCmlScriptError(null);
      setCmlScriptSaved(null);
    },
    onSuccess: (file) => {
      const requestedPath = cmlJobScriptPath.trim();
      const resolvedPath = file.path.includes("/") || !requestedPath ? file.path : requestedPath;
      setCmlScriptContent(file.content);
      setCmlScriptPersistedContent(file.content);
      setCmlScriptLoadedPath(resolvedPath);
      setCmlScriptLoadConfirmed(true);
      setState((current) => ({
        ...current,
        config: {
          ...current.config,
          job_script_path: resolvedPath,
          job_script_content: file.content,
          job_script_apply_before_run: true,
        },
      }));
      setCmlScriptSaved(tr("Archivo cargado desde CML.", "File loaded from CML."));
    },
    onError: (error: any) => {
      setCmlScriptError(
        error?.response?.data?.detail ??
          error?.message ??
          tr("No se pudo leer el archivo del job.", "Could not read the job file."),
      );
    },
  });

  const saveCmlScript = useMutation({
    mutationFn: async () => {
      if (
        !canLoadCmlScript ||
        !cmlScriptLoadConfirmed ||
        cmlScriptLoadedPath !== cmlJobScriptPath
      ) {
        throw new Error(
          tr(
            "Dagflow no sobrescribirá el archivo remoto sin haber cargado primero esa misma ruta desde CML. Usa Recargar y vuelve a guardar.",
            "Dagflow will not overwrite the remote file before loading that exact path from CML. Reload it and save again.",
          ),
        );
      }
      const resolved = resolveCdpScriptParameterTokens(
        cmlScriptContent,
        workflowParameters,
        sensorOutputParameters,
      );
      const { unresolvedSensorAliases } = resolved;
      if (unresolvedSensorAliases.length > 0) {
        throw new Error(
          tr(
            `Aún no hay valores ejecutados para: ${unresolvedSensorAliases.map((key) => `$${key}`).join(", ")}. Ejecuta primero el sensor para evitar guardar variables literales en CML.`,
            `There are no executed values yet for: ${unresolvedSensorAliases.map((key) => `$${key}`).join(", ")}. Run the sensor first to avoid saving literal variables in CML.`,
          ),
        );
      }
      const templateContent = cmlScriptContent;
      const file = await CdpApi.saveCmlProjectFile({
        cml_host: cmlHost,
        api_key_secret_id: cmlApiKeySecretId!,
        project_id: selectedCmlProjectId,
        file_path: cmlJobScriptPath,
        content: resolved.content,
        overwrite: true,
      });
      return { file, templateContent };
    },
    onMutate: () => {
      setCmlScriptError(null);
      setCmlScriptSaved(null);
    },
    onSuccess: ({ file, templateContent }) => {
      const requestedPath = cmlJobScriptPath.trim();
      const resolvedPath = file.path.includes("/") || !requestedPath ? file.path : requestedPath;
      // Keep the reusable template in Dagflow. Only the remote CML copy gets
      // the values resolved for this save/execution.
      setCmlScriptPersistedContent(templateContent);
      setCmlScriptLoadedPath(resolvedPath);
      setState((current) => ({
        ...current,
        config: {
          ...current.config,
          job_script_path: resolvedPath,
          job_script_content: templateContent,
          job_script_apply_before_run: true,
        },
      }));
      setCmlScriptSaved(tr("Archivo guardado en CML.", "File saved in CML."));
    },
    onError: (error: any) => {
      setCmlScriptError(
        error?.response?.data?.detail ??
          error?.message ??
          tr("No se pudo guardar el archivo del job.", "Could not save the job file."),
      );
    },
  });

  const selectCmlProject = (project: CdpCmlProject | null) => {
    resetCmlScriptState();
    setState((current) => ({
      ...current,
      config: {
        ...current.config,
        project_id: project?.id ?? "",
        project_name: project?.name ?? "",
        job_id: "",
        job_name: "",
        job_script_path: "",
        job_script_content: "",
        job_script_apply_before_run: false,
      },
    }));
  };

  const selectCmlJob = (job: CdpCmlJob | null) => {
    resetCmlScriptState();
    setState((current) => ({
      ...current,
      config: {
        ...current.config,
        project_id: job?.project_id ?? current.config.project_id ?? "",
        project_name: job?.project_name ?? current.config.project_name ?? "",
        job_id: job?.id ?? "",
        job_name: job?.name ?? "",
        script: job?.script ?? "",
        job_script_path: job?.script ?? "",
        job_script_content: "",
        job_script_apply_before_run: false,
      },
    }));
  };

  const clearCmlJobWith = (configPatch: Record<string, unknown>) => {
    resetCmlScriptState();
    setState((current) => ({
      ...current,
      config: {
        ...current.config,
        ...configPatch,
        project_id: "",
        project_name: "",
        job_id: "",
        job_name: "",
        job_script_path: "",
        job_script_content: "",
        job_script_apply_before_run: false,
      },
    }));
  };

  const setLegacyJobUrl = (value: string) => {
    const parsed = parseLegacyCmlJobUrl(value);
    setState((current) => ({
      ...current,
      config: {
        ...current.config,
        legacy_job_url: value,
        cml_host: parsed.host || current.config.cml_host || "",
        legacy_owner: parsed.owner || current.config.legacy_owner || "",
        legacy_project_name: parsed.projectName || current.config.legacy_project_name || "",
        legacy_job_id: parsed.jobId || current.config.legacy_job_id || current.config.job_id || "",
        job_id: parsed.jobId || current.config.job_id || "",
      },
    }));
  };

  useEffect(() => {
    if (
      !open ||
      type !== "run_cdp_job" ||
      !canLoadCmlScript ||
      loadCmlScript.isPending ||
      Boolean(cmlScriptError) ||
      cmlScriptLoadedPath === cmlJobScriptPath
    ) {
      return;
    }
    loadCmlScript.mutate();
  }, [
    open,
    type,
    canLoadCmlScript,
    cmlScriptError,
    cmlScriptLoadedPath,
    cmlJobScriptPath,
    loadCmlScript,
  ]);

  return {
    canLoadCmlScript,
    clearCmlJobWith,
    cmlApiKeySecretId,
    cmlHost,
    cmlJobScriptPath,
    cmlJobs,
    cmlProjects,
    cmlScriptContent,
    cmlScriptDirty:
      cmlScriptContent !== cmlScriptPersistedContent ||
      cmlScriptLoadedPath !== cmlJobScriptPath,
    cmlScriptError,
    cmlScriptLoadedPath,
    cmlScriptSaved,
    isLegacyCml,
    loadCmlScript,
    saveCmlScript,
    selectCmlJob,
    selectCmlProject,
    selectedCmlProjectId,
    selectedCmlProjectName,
    setCmlScriptContent,
    setCmlScriptError,
    setCmlScriptLoadedPath,
    setCmlScriptSaved,
    setLegacyJobUrl,
  };
}
