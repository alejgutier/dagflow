import { CheckSquare, ShieldCheck, Square } from "lucide-react";

import type { SensorControlTargetOption } from "../NodeConfigModal";

type Translate = (es: string, en: string) => string;

interface SensorControlConfigProps {
  config: Record<string, unknown>;
  targetOptions: SensorControlTargetOption[];
  setCfg: (key: string, value: unknown) => void;
  tr: Translate;
}

const SENSOR_CONTROL_RESUME_POLICIES = new Set([
  "manual",
  "in_1_hour",
  "in_4_hours",
  "next_day",
  "next_business_day",
  "in_x_days",
  "in_7_days",
]);

export function SensorControlConfig({ config, targetOptions, setCfg, tr }: SensorControlConfigProps) {
  const action = String(config.action ?? "pause") === "resume" ? "resume" : "pause";
  const targetScope = String(config.target_scope ?? "all") === "selected" ? "selected" : "all";
  const rawResumePolicy = String(config.resume_policy ?? "manual").trim();
  const resumePolicy = SENSOR_CONTROL_RESUME_POLICIES.has(rawResumePolicy) ? rawResumePolicy : "manual";
  const resumeDays = Math.max(1, Math.min(365, Number(config.resume_days ?? 1) || 1));
  const targetSensorNodeKeys = Array.isArray(config.target_sensor_node_keys)
    ? (config.target_sensor_node_keys as unknown[]).map((item) => String(item).trim()).filter(Boolean)
    : String(config.target_sensor_node_keys ?? "")
        .split(/[\n,;]+/)
        .map((item) => item.trim())
        .filter(Boolean);
  const availableTargetKeys = new Set(targetOptions.map((option) => option.nodeId));
  const selectedTargetKeys = targetScope === "all" ? new Set(availableTargetKeys) : new Set(targetSensorNodeKeys);
  const staleTargetKeys = targetSensorNodeKeys.filter((key) => !availableTargetKeys.has(key));
  const selectedAvailableCount = targetOptions.filter((option) => selectedTargetKeys.has(option.nodeId)).length;
  const allDetectedSelected = targetOptions.length > 0 && selectedAvailableCount === targetOptions.length;
  const resumePolicies = [
    { value: "manual", label: tr("Manual", "Manual"), detail: tr("Quedan pausados", "Stay paused") },
    { value: "in_1_hour", label: tr("1 hora", "1 hour"), detail: tr("Reactivar pronto", "Resume soon") },
    { value: "in_4_hours", label: tr("4 horas", "4 hours"), detail: tr("Misma jornada", "Same day") },
    { value: "next_day", label: tr("Mañana", "Tomorrow"), detail: tr("Hora definida", "At selected time") },
    { value: "next_business_day", label: tr("Día hábil", "Business day"), detail: tr("Salta fines de semana", "Skips weekends") },
    { value: "in_x_days", label: tr("X días", "X days"), detail: tr("Número definido", "Custom number") },
    { value: "in_7_days", label: tr("7 días", "7 days"), detail: tr("Control semanal", "Weekly control") },
  ];
  const resumePolicyUsesTime = ["next_day", "next_business_day", "in_x_days", "in_7_days"].includes(resumePolicy);

  const setSelectedSensorKey = (sensorKey: string, selected: boolean) => {
    const next = new Set(selectedTargetKeys);
    if (selected) {
      next.add(sensorKey);
    } else {
      next.delete(sensorKey);
    }
    setCfg("target_scope", "selected");
    setCfg(
      "target_sensor_node_keys",
      [...next].filter((key) => availableTargetKeys.has(key)),
    );
  };

  const toggleAllDetectedSensors = () => {
    if (allDetectedSelected) {
      setCfg("target_scope", "selected");
      setCfg("target_sensor_node_keys", []);
      return;
    }
    setCfg("target_scope", "all");
    setCfg("target_sensor_node_keys", []);
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 p-3">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-rose-500/15 p-2 text-rose-600 dark:text-rose-300">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-ink-primary">
              {tr("Gobierno de sensores del flujo", "Workflow sensor governance")}
            </div>
            <p className="mt-1 text-xs leading-5 text-ink-secondary">
              {tr(
                "Úsalo al final de una rama exitosa para pausar sensores y evitar reejecuciones accidentales.",
                "Use it at the end of a successful branch to pause sensors and avoid accidental reruns.",
              )}
            </p>
          </div>
        </div>
      </div>

      <div>
        <label className="label">{tr("Acción", "Action")}</label>
        <div className="mt-1 grid grid-cols-2 gap-2">
          {[
            ["pause", tr("Pausar", "Pause")],
            ["resume", tr("Reactivar", "Resume")],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={
                "rounded-lg border px-3 py-2 text-sm font-semibold transition " +
                (action === value
                  ? "border-rose-400 bg-rose-500/15 text-rose-700 dark:text-rose-200"
                  : "border-line bg-bg-input text-ink-secondary hover:bg-bg-hover hover:text-ink-primary")
              }
              onClick={() => setCfg("action", value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-ink-primary">
              {tr("Sensores a gobernar", "Sensors to govern")}
            </div>
            <div className="mt-1 text-xs text-ink-secondary">
              {targetOptions.length > 0
                ? tr(
                    `${targetOptions.length} sensor(es) detectados aguas arriba. Todos vienen incluidos por defecto.`,
                    `${targetOptions.length} upstream sensor(s) connected to this node.`,
                  )
                : tr(
                    "Conecta este nodo al final de una rama que venga de uno o más sensores.",
                    "Connect this node at the end of a branch that starts from one or more sensors.",
                  )}
            </div>
          </div>
          {targetOptions.length > 0 ? (
            <button type="button" className="btn-secondary" onClick={toggleAllDetectedSensors}>
              {allDetectedSelected ? tr("Deseleccionar todos", "Deselect all") : tr("Seleccionar todos", "Select all")}
            </button>
          ) : null}
        </div>

        {targetOptions.length === 0 ? (
          <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            {tr(
              "No hay sensores upstream para gobernar desde esta posición del flujo.",
              "There are no upstream sensors to govern from this branch position.",
            )}
          </div>
        ) : (
          <div className="mt-3 grid gap-2">
            {targetOptions.map((option) => {
              const selected = targetScope === "all" || selectedTargetKeys.has(option.nodeId);
              return (
                <button
                  key={option.nodeId}
                  type="button"
                  className={
                    "flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition " +
                    (selected ? "border-brand-400 bg-brand-500/10" : "border-line bg-bg-input hover:bg-bg-hover")
                  }
                  onClick={() => setSelectedSensorKey(option.nodeId, !selectedTargetKeys.has(option.nodeId))}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {selected ? (
                      <CheckSquare className="h-4 w-4 shrink-0 text-brand-600" />
                    ) : (
                      <Square className="h-4 w-4 shrink-0 text-ink-muted" />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-ink-primary">{option.label}</span>
                      <span className="block truncate font-mono text-[11px] text-ink-muted">{option.nodeId}</span>
                    </span>
                  </span>
                  <span
                    className={
                      "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold " +
                      (option.enabled
                        ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-200"
                        : "bg-amber-500/10 text-amber-700 dark:text-amber-200")
                    }
                  >
                    {option.enabled ? tr("Activo", "Active") : tr("Pausado", "Paused")}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="helper mt-2">
          {tr(
            `${selectedAvailableCount} de ${targetOptions.length} sensor(es) seleccionados. Solo se gobiernan sensores detectados aguas arriba, nunca todo el canvas.`,
            `${selectedAvailableCount} of ${targetOptions.length} sensor(s) selected.`,
          )}
        </div>

        {staleTargetKeys.length > 0 ? (
          <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            {tr(
              `Referencias antiguas fuera de la rama: ${staleTargetKeys.join(", ")}.`,
              `Legacy references outside this branch: ${staleTargetKeys.join(", ")}.`,
            )}
          </div>
        ) : null}
      </div>

      {action === "pause" && (
        <div className="rounded-xl border border-line bg-bg-hover/20 p-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-ink-primary">{tr("Reactivación", "Resume policy")}</div>
              <div className="mt-1 text-xs text-ink-secondary">
                {tr(
                  "Puedes dejar los sensores pausados o programar una reactivación automática.",
                  "Leave sensors paused or schedule an automatic resume.",
                )}
              </div>
            </div>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {resumePolicies.map((policy) => (
              <button
                key={policy.value}
                type="button"
                className={
                  "rounded-lg border px-3 py-2 text-left transition " +
                  (resumePolicy === policy.value
                    ? "border-emerald-400 bg-emerald-500/15"
                    : "border-line bg-bg-input hover:bg-bg-hover")
                }
                onClick={() => setCfg("resume_policy", policy.value)}
              >
                <span className="block text-sm font-semibold text-ink-primary">{policy.label}</span>
                <span className="block text-xs text-ink-secondary">{policy.detail}</span>
              </button>
            ))}
          </div>
          {resumePolicyUsesTime && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {resumePolicy === "in_x_days" ? (
                <div>
                  <label className="label">{tr("Días", "Days")}</label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    className="input mt-1"
                    value={resumeDays}
                    onChange={(event) =>
                      setCfg("resume_days", Math.max(1, Math.min(365, Number(event.target.value) || 1)))
                    }
                  />
                </div>
              ) : null}
              <div>
                <label className="label">{tr("Hora de reactivación", "Resume time")}</label>
                <input
                  type="time"
                  className="input mt-1"
                  value={String(config.reactivate_time ?? "06:00")}
                  onChange={(event) => setCfg("reactivate_time", event.target.value)}
                />
                <div className="helper">
                  {tr("Se interpreta en hora Bogotá por defecto.", "Interpreted in Bogota time by default.")}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="rounded-lg border border-line bg-bg-hover/30 px-3 py-2 text-xs leading-5 text-ink-secondary">
        {tr(
          "Este nodo no reemplaza al Sensor: gobierna si los sensores quedan activos después de una ejecución.",
          "This node does not replace Sensor: it governs whether sensors remain active after an execution.",
        )}
      </div>
    </div>
  );
}
