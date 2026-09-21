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
