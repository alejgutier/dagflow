import type { ProjectSource } from "./types";

/** Derive a project name from the selected folder or cloned repository. */
export function inferProjectName(
  source: ProjectSource,
  localPath?: string | null,
  repoUrl?: string | null,
): string {
  const raw = source === "local" ? localPath ?? "" : repoUrl ?? "";
  const normalized = raw.trim().replace(/[?#].*$/, "").replace(/[\\/]+$/, "");
  const segments = normalized.split(/[\\/]+/).filter(Boolean);
  let candidate = segments[segments.length - 1] ?? "";

  try {
    candidate = decodeURIComponent(candidate);
  } catch {
    // Keep a malformed percent-encoded name literal instead of blocking creation.
  }

  return candidate.replace(/\.git$/i, "").trim();
}
