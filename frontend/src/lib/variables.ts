export const DAGFLOW_VARIABLE_REFERENCE_PATTERN =
  /(^|[^*])\*\*\*([A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z_][A-Za-z0-9_-]*)*)/g;

export const LEGACY_VARIABLE_REFERENCE_PATTERN = /\{\{\s*var\.([A-Za-z_][A-Za-z0-9_.-]*)\s*\}\}/g;

export const LOOP_VARIABLE_KEYS = new Set([
  "loop.item",
  "loop.index",
  "loop.total",
  "loop.label",
  "loop.date",
  "loop.year",
  "loop.month",
  "loop.day",
  "loop.is_first",
  "loop.is_last",
  "loop_item",
  "loop_index",
  "loop_total",
  "loop_label",
  "loop_date",
  "loop_year",
  "loop_month",
  "loop_day",
  "loop_is_first",
  "loop_is_last",
]);

export function isLoopVariableReference(key: string): boolean {
  return LOOP_VARIABLE_KEYS.has(key) || key.startsWith("loop.");
}

export function isReservedVariableKey(key: string): boolean {
  return (
    isLoopVariableReference(key) ||
    key === "loop" ||
    key.startsWith("dagflow.") ||
    key.startsWith("system.")
  );
}

function collectVariableReferencesFromString(value: string, found: Set<string>) {
  for (const match of value.matchAll(DAGFLOW_VARIABLE_REFERENCE_PATTERN)) {
    found.add(match[2]);
  }
  for (const match of value.matchAll(LEGACY_VARIABLE_REFERENCE_PATTERN)) {
    found.add(match[1]);
  }
}

export function collectVariableReferences(value: unknown): string[] {
  const found = new Set<string>();
  const walk = (inner: unknown) => {
    if (typeof inner === "string") {
      collectVariableReferencesFromString(inner, found);
      return;
    }
    if (Array.isArray(inner)) {
      inner.forEach(walk);
      return;
    }
    if (inner && typeof inner === "object") {
      Object.values(inner as Record<string, unknown>).forEach(walk);
    }
  };
  walk(value);
  return [...found].sort((a, b) => a.localeCompare(b));
}

export function collectGlobalVariableReferences(value: unknown): string[] {
  return collectVariableReferences(value).filter((key) => !isLoopVariableReference(key));
}

export function collectLoopVariableReferences(value: unknown): string[] {
  return collectVariableReferences(value).filter(isLoopVariableReference);
}

export function hasVariableReferences(value: unknown): boolean {
  return collectVariableReferences(value).length > 0;
}
