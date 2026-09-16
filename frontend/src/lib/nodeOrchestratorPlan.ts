import type { ProjectOrchestratorStep } from "./types";

export interface NodeOrchestratorStepSnapshot {
  name: string;
  enabled: boolean;
  order: number;
}

function stepKey(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/-/g, "_")
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_?step$/, "");
}

export function normalizeNodeOrchestratorStepSnapshots(
  value: unknown,
): NodeOrchestratorStepSnapshot[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const snapshots: NodeOrchestratorStepSnapshot[] = [];
  value.forEach((item, sourceIndex) => {
    if (!item || typeof item !== "object") return;
    const record = item as Record<string, unknown>;
    const name = String(record.name ?? "").trim();
    const key = stepKey(name);
    if (!name || !key || seen.has(key)) return;
    seen.add(key);
    const rawOrder = Number(record.order);
    snapshots.push({
      name,
      enabled: typeof record.enabled === "boolean" ? record.enabled : true,
      order: Number.isInteger(rawOrder) && rawOrder >= 0 ? rawOrder : sourceIndex,
    });
  });
  return snapshots
    .sort((left, right) => left.order - right.order)
    .map((snapshot, order) => ({ ...snapshot, order }));
}

export function reconcileNodeOrchestratorSteps(
  projectSteps: ProjectOrchestratorStep[],
  value: unknown,
): ProjectOrchestratorStep[] {
  const orderedProjectSteps = [...projectSteps].sort((left, right) => left.order - right.order);
  const projectByKey = new Map(orderedProjectSteps.map((step) => [stepKey(step.name), step]));
  const snapshots = normalizeNodeOrchestratorStepSnapshots(value);
  const snapshotKeys = new Set(snapshots.map((snapshot) => stepKey(snapshot.name)));
  const reconciled: ProjectOrchestratorStep[] = [];

  for (const snapshot of snapshots) {
    const projectStep = projectByKey.get(stepKey(snapshot.name));
    if (!projectStep) continue;
    reconciled.push({
      ...projectStep,
      enabled: snapshot.enabled,
      order: reconciled.length,
    });
  }
  for (const projectStep of orderedProjectSteps) {
    if (snapshotKeys.has(stepKey(projectStep.name))) continue;
    reconciled.push({
      ...projectStep,
      order: reconciled.length,
    });
  }
  return reconciled;
}

export function snapshotNodeOrchestratorSteps(
  steps: Array<Pick<ProjectOrchestratorStep, "name" | "enabled" | "order">>,
): NodeOrchestratorStepSnapshot[] {
  return [...steps]
    .sort((left, right) => left.order - right.order)
    .map((step, order) => ({ name: step.name.trim(), enabled: step.enabled, order }));
}

export function nodeOrchestratorSnapshotsEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(normalizeNodeOrchestratorStepSnapshots(left)) ===
    JSON.stringify(normalizeNodeOrchestratorStepSnapshots(right));
}

function closingListBracket(source: string, openingIndex: number): number | null {
  let depth = 0;
  let quote: "'" | '"' | null = null;
  let triple = false;
  let escaped = false;
  let comment = false;
  for (let index = openingIndex; index < source.length; index += 1) {
    const char = source[index];
    if (comment) {
      if (char === "\n") comment = false;
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (triple && source.slice(index, index + 3) === quote.repeat(3)) {
        quote = null;
        triple = false;
        index += 2;
      } else if (!triple && char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === "#") {
      comment = true;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      triple = source.slice(index, index + 3) === char.repeat(3);
      if (triple) index += 2;
      continue;
    }
    if (char === "[") depth += 1;
    if (char === "]") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return null;
}

function executionStepsRange(source: string): { opening: number; closing: number } | null {
  const assignment = /(^|\n)([ \t]*)steps\s*=\s*\[/m.exec(source);
  if (!assignment) return null;
  const opening = assignment.index + assignment[0].lastIndexOf("[");
  const closing = closingListBracket(source, opening);
  return closing === null ? null : { opening, closing };
}

export function renderNodeExecutionSource(
  source: string,
  value: unknown,
): string {
  const snapshots = normalizeNodeOrchestratorStepSnapshots(value);
  const assignment = /(^|\n)([ \t]*)steps\s*=\s*\[/m.exec(source);
  if (!assignment) return source;
  const openingIndex = assignment.index + assignment[0].lastIndexOf("[");
  const closingIndex = closingListBracket(source, openingIndex);
  if (closingIndex === null) return source;

  const lineEnding = source.includes("\r\n") ? "\r\n" : "\n";
  const indent = assignment[2] ?? "";
  const itemIndent = `${indent}    `;
  const lastEnabledIndex = snapshots.reduce(
    (last, snapshot, index) => (snapshot.enabled ? index : last),
    -1,
  );
  const lines = snapshots.map((snapshot, index) => {
    const prefix = snapshot.enabled ? itemIndent : `${itemIndent}# `;
    const suffix = snapshot.enabled && index < lastEnabledIndex ? "," : "";
    return `${prefix}${snapshot.name}(**kw)${suffix}`;
  });
  const body = `${lineEnding}${lines.join(lineEnding)}${lines.length ? lineEnding : ""}${indent}`;
  return `${source.slice(0, openingIndex + 1)}${body}${source.slice(closingIndex)}`;
}

export interface NodeExecutionSourceParseResult {
  steps: NodeOrchestratorStepSnapshot[] | null;
  error: string | null;
}

export function parseNodeExecutionSource(
  source: string,
  baselineSource: string,
  expectedValue: unknown,
): NodeExecutionSourceParseResult {
  const range = executionStepsRange(source);
  const baselineRange = executionStepsRange(baselineSource);
  if (!range || !baselineRange) {
    return { steps: null, error: "No se encontró una lista steps válida." };
  }
  if (
    source.slice(0, range.opening + 1) !== baselineSource.slice(0, baselineRange.opening + 1) ||
    source.slice(range.closing) !== baselineSource.slice(baselineRange.closing)
  ) {
    return {
      steps: null,
      error: "En la vista del nodo solo se puede editar el contenido de steps. Administra la plantilla compartida desde Proyectos.",
    };
  }

  const expected = normalizeNodeOrchestratorStepSnapshots(expectedValue);
  const expectedByKey = new Map(expected.map((step) => [stepKey(step.name), step]));
  const seen = new Set<string>();
  const steps: NodeOrchestratorStepSnapshot[] = [];
  const callLine = /^\s*(#\s*)?([A-Za-z_][A-Za-z0-9_.]*)\s*\(/;
  for (const line of source.slice(range.opening + 1, range.closing).split(/\r?\n/)) {
    const match = callLine.exec(line);
    if (!match) continue;
    const name = match[2].split(".").at(-1) ?? match[2];
    const key = stepKey(name);
    const expectedStep = expectedByKey.get(key);
    if (!expectedStep) {
      return { steps: null, error: `El paso "${name}" no pertenece al plan de este nodo.` };
    }
    if (seen.has(key)) {
      return { steps: null, error: `El paso "${expectedStep.name}" está duplicado.` };
    }
    seen.add(key);
    steps.push({
      name: expectedStep.name,
      enabled: !match[1],
      order: steps.length,
    });
  }
  if (steps.length !== expected.length) {
    const missing = expected.filter((step) => !seen.has(stepKey(step.name))).map((step) => step.name);
    return {
      steps: null,
      error: `El plan debe conservar todos sus pasos${missing.length ? `: falta ${missing.join(", ")}` : ""}.`,
    };
  }
  return { steps, error: null };
}
