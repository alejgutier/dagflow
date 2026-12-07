export const SHELL_MAX_STEPS = 25;
export const SHELL_MAX_COMMAND_LENGTH = 2_000;
export const SHELL_MAX_TOTAL_LENGTH = 16_000;

const FORBIDDEN_SYNTAX = /[;&|<>`]|\$\(|\$\{/;
const EXECUTABLE = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

export interface ShellCommandStep {
  lineNumber: number;
  text: string;
  executable: string;
}

export interface ShellCommandCheck {
  steps: ShellCommandStep[];
  errors: string[];
}

function firstToken(line: string): { token: string; quotesClosed: boolean } {
  let token = "";
  let quote: "'" | '"' | null = null;
  let escaped = false;
  for (const character of line.trim()) {
    if (escaped) {
      token += character;
      escaped = false;
      continue;
    }
    if (character === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (character === quote) quote = null;
      else token += character;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if (/\s/.test(character)) break;
    token += character;
  }
  return { token, quotesClosed: quote === null };
}

function quotesAreBalanced(line: string): boolean {
  let quote: "'" | '"' | null = null;
  let escaped = false;
  for (const character of line) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (character === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (character === quote) quote = null;
    } else if (character === "'" || character === '"') {
      quote = character;
    }
  }
  return quote === null;
}

function tokenizeSimpleCommand(line: string): string[] {
  const tokens: string[] = [];
  let token = "";
  let quote: "'" | '"' | null = null;
  for (const character of line.trim()) {
    if (quote) {
      if (character === quote) quote = null;
      else token += character;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
    } else if (/\s/.test(character)) {
      if (token) {
        tokens.push(token);
        token = "";
      }
    } else {
      token += character;
    }
  }
  if (token) tokens.push(token);
  return tokens;
}

function isAllowedAwsSsoLogin(line: string): boolean {
  const tokens = tokenizeSimpleCommand(line);
  if (tokens.length < 3 || normalizeShellExecutable(tokens[0]) !== "aws") return false;
  const args = tokens.slice(1);
  const commandPositions = args
    .map((token, index) => token.toLowerCase() === "sso" && args[index + 1]?.toLowerCase() === "login" ? index : -1)
    .filter((index) => index >= 0);
  if (commandPositions.length !== 1) return false;
  const commandIndex = commandPositions[0];
  const options = [...args.slice(0, commandIndex), ...args.slice(commandIndex + 2)];
  const flagOptions = new Set(["--no-browser", "--use-device-code", "--no-cli-pager"]);
  const valueOptions = new Set(["--profile", "--sso-session", "--region"]);
  const seen = new Set<string>();
  for (let position = 0; position < options.length;) {
    const token = options[position];
    const lowered = token.toLowerCase();
    if (flagOptions.has(lowered)) {
      if (seen.has(lowered)) return false;
      seen.add(lowered);
      position += 1;
      continue;
    }
    const [optionName, inlineValue] = lowered.split("=", 2);
    if (!valueOptions.has(optionName) || seen.has(optionName)) return false;
    seen.add(optionName);
    const value = token.includes("=") ? token.slice(token.indexOf("=") + 1) : options[position + 1];
    if (!value || value.startsWith("-") || value.length > 256) return false;
    position += inlineValue !== undefined ? 1 : 2;
  }
  return true;
}

export function normalizeShellExecutable(value: string): string {
  return value.trim().toLowerCase().replace(/\.exe$/, "");
}

export function checkShellCommands(
  value: unknown,
  allowedCommands?: readonly string[],
): ShellCommandCheck {
  const raw = Array.isArray(value)
    ? value.map((item) => String(item ?? "").trim()).filter(Boolean).join(" ")
    : String(value ?? "");
  const errors: string[] = [];
  const steps: ShellCommandStep[] = [];
  if (raw.length > SHELL_MAX_TOTAL_LENGTH) {
    errors.push(`La configuración supera ${SHELL_MAX_TOTAL_LENGTH} caracteres.`);
  }
  for (const [index, source] of raw.split(/\r?\n/).entries()) {
    const text = source.trim();
    if (!text || text.startsWith("#")) continue;
    const lineNumber = index + 1;
    const parsed = firstToken(text);
    const executable = normalizeShellExecutable(parsed.token);
    steps.push({ lineNumber, text, executable });
    if (text.length > SHELL_MAX_COMMAND_LENGTH) {
      errors.push(`La línea ${lineNumber} supera ${SHELL_MAX_COMMAND_LENGTH} caracteres.`);
    }
    if (FORBIDDEN_SYNTAX.test(text)) {
      errors.push(`La línea ${lineNumber} usa pipes, redirecciones o encadenamiento no permitido.`);
    }
    if (!parsed.quotesClosed || !quotesAreBalanced(text)) errors.push(`La línea ${lineNumber} tiene comillas incompletas.`);
    if (!EXECUTABLE.test(parsed.token)) {
      errors.push(`La línea ${lineNumber} debe comenzar con un comando simple, sin rutas.`);
    }
    if (executable === "aws" && !isAllowedAwsSsoLogin(text)) {
      errors.push(`La línea ${lineNumber} solo puede usar AWS para iniciar sesión: aws sso login --profile PERFIL.`);
    }
  }
  if (steps.length === 0) errors.push("Agrega al menos una sentencia para ejecutar.");
  if (steps.length > SHELL_MAX_STEPS) errors.push(`Shell admite máximo ${SHELL_MAX_STEPS} sentencias.`);

  if (allowedCommands?.length) {
    const allowed = new Set(allowedCommands.map(normalizeShellExecutable));
    for (const step of steps) {
      if (step.executable && !allowed.has(step.executable)) {
        errors.push(`Línea ${step.lineNumber}: “${step.executable}” no está autorizado en este equipo.`);
      }
    }
  }
  return { steps, errors: [...new Set(errors)] };
}

export const SHELL_MODES = ["protected", "cmd", "powershell", "bash", "batch"] as const;
export const SHELL_MAX_BATCH_FILES = 25;
export type ShellMode = typeof SHELL_MODES[number];

export function shellMode(config: Record<string, unknown>): ShellMode {
  return SHELL_MODES.find((mode) => mode === config.shell_mode) ?? "protected";
}

export function shellBatchFiles(config: Record<string, unknown>): string[] {
  return Array.isArray(config.batch_files)
    ? config.batch_files.filter((path): path is string => typeof path === "string" && /\.bat$/i.test(path))
    : [];
}
