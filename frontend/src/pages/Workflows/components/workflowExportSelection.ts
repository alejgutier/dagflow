import type { WorkflowExportExclusions, WorkflowExportFileEntry, WorkflowExportFiles } from "../../../lib/types";

export function isExportPathExcluded(path: string, excluded: string[]): boolean {
  return excluded.some((item) => path === item || path.startsWith(`${item}/`));
}

export interface ExportFolderContents {
  path: string;
  entries: WorkflowExportFileEntry[];
}

export function setExportPathIncluded(
  path: string,
  included: boolean,
  excluded: string[],
  ancestors: ExportFolderContents[] = [],
): string[] {
  let next = excluded.filter((item) => item !== path && !item.startsWith(`${path}/`));
  if (included) {
    next = next.filter((item) => !path.startsWith(`${item}/`));
    // Selecting a child of an unchecked folder includes that child alone.
    // Replace excluded ancestors with their other, still-unselected branches.
    for (const folder of ancestors) {
      if (!isExportPathExcluded(folder.path, excluded)) continue;
      for (const sibling of folder.entries) {
        if (!sibling.automatic && sibling.path !== path && !path.startsWith(`${sibling.path}/`)) next.push(sibling.path);
      }
    }
  } else if (!isExportPathExcluded(path, next)) {
    next.push(path);
  }
  // Unchecking the last child also unchecks its folder, including collapsed ones.
  for (const folder of [...ancestors].reverse()) {
    if (areAllExportEntriesExcluded(folder.entries, next)) {
      next = [...next.filter((item) => item !== folder.path && !item.startsWith(`${folder.path}/`)), folder.path];
    }
  }
  return [...new Set(next)].sort();
}

export function excludeAllExportEntries(projects: WorkflowExportFiles["projects"]): WorkflowExportExclusions {
  return Object.fromEntries(projects.filter((project) => project.source === "local").map((project) => [
    project.id, project.entries.filter((entry) => !entry.automatic).map((entry) => entry.path).sort(),
  ]));
}

export function areAllExportEntriesExcluded(entries: WorkflowExportFileEntry[], excluded: string[]): boolean {
  const selectable = entries.filter((entry) => !entry.automatic);
  return selectable.length > 0 && selectable.every((entry) => isExportPathExcluded(entry.path, excluded));
}
