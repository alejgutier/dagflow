export function parseLegacyCmlJobUrl(value: string): {
  host?: string;
  owner?: string;
  projectName?: string;
  jobId?: string;
} {
  const raw = value.trim();
  if (!raw) return {};
  let host = "";
  let path = raw;
  const candidates = [raw];
  if (!/^https?:\/\//i.test(raw) && raw.includes("/")) {
    candidates.push(`https://${raw}`);
  }
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate);
      host = `${url.protocol}//${url.host}`;
      path = url.pathname;
      break;
    } catch {
      // Keep path-only parsing below.
    }
  }

  const segments = path
    .split("/")
    .filter(Boolean)
    .map((part) => decodeURIComponent(part));
  const lower = segments.map((part) => part.toLowerCase());
  const projectsIndex = lower.indexOf("projects");
  const jobsIndex = lower.indexOf("jobs");
  if (projectsIndex >= 0 && jobsIndex >= projectsIndex + 3 && segments[jobsIndex + 1]) {
    return {
      host,
      owner: segments[projectsIndex + 1],
      projectName: segments[projectsIndex + 2],
      jobId: segments[jobsIndex + 1],
    };
  }
  if (jobsIndex >= 2 && segments[jobsIndex + 1]) {
    return {
      host,
      owner: segments[jobsIndex - 2],
      projectName: segments[jobsIndex - 1],
      jobId: segments[jobsIndex + 1],
    };
  }
  return { host };
}
