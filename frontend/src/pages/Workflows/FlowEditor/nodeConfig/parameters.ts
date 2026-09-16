export function workflowParameterTokenPattern(): RegExp {
  return /\$([\p{L}_][\p{L}\p{N}_.-]*)/gu;
}

export function collectParameterReferences(value: unknown): string[] {
  const found = new Set<string>();
  const walk = (inner: unknown) => {
    if (typeof inner === "string") {
      for (const match of inner.matchAll(workflowParameterTokenPattern())) {
        found.add(match[1]);
      }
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

export function workflowParameterDisplayValue(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function resolveWorkflowParameterTokensInText(text: string, parameters: Record<string, unknown>): string {
  return text.replace(workflowParameterTokenPattern(), (token, key: string) =>
    Object.prototype.hasOwnProperty.call(parameters, key)
      ? workflowParameterDisplayValue(parameters[key])
      : token,
  );
}

export function resolveCdpScriptParameterTokens(
  text: string,
  workflowParameters: Record<string, unknown>,
  sensorOutputParameters: Array<{ key: string; value?: string[] }>,
): { content: string; unresolvedSensorAliases: string[] } {
  const sensorParameters = new Map(
    sensorOutputParameters
      .filter((parameter) => parameter.value !== undefined)
      .map((parameter) => [parameter.key, parameter.value!] as const),
  );
  const unresolvedSensorAliases = collectParameterReferences(text)
    .filter((key) => /\.(?:true|false)$/.test(key))
    .filter((key) => !sensorParameters.has(key));

  // A Sensor route is a list, not a textual macro. Accept both common forms
  // used in Python editors and always persist valid Python:
  //
  //   dates = $sensor.true
  //   dates = '$sensor.true'
  //
  // Immediate wrapping quotes are removed so the remote CML script receives
  // a real list in both cases. Missing snapshots remain untouched and are
  // reported below instead of uploading a literal token.
  const quotedSensorAliasPattern =
    /(^|[^\p{L}\p{N}_])(['"])\$([A-Za-z0-9_-]+)\.(true|false)\2/gu;
  const sensorAliasPattern =
    /\$([A-Za-z0-9_-]+)\.(true|false)(?![A-Za-z0-9_.-])/g;
  const withQuotedSensorLists = text.replace(
    quotedSensorAliasPattern,
    (token, prefix: string, _quote: string, nodeKey: string, route: string) => {
      const value = sensorParameters.get(`${nodeKey}.${route}`);
      return value === undefined ? token : `${prefix}${JSON.stringify(value)}`;
    },
  );
  const withSensorLists = withQuotedSensorLists.replace(
    sensorAliasPattern,
    (token, nodeKey: string, route: string) => {
      const value = sensorParameters.get(`${nodeKey}.${route}`);
      return value === undefined ? token : JSON.stringify(value);
    },
  );

  return {
    content: resolveWorkflowParameterTokensInText(withSensorLists, workflowParameters),
    unresolvedSensorAliases: [...new Set(unresolvedSensorAliases)].sort((left, right) =>
      left.localeCompare(right),
    ),
  };
}
