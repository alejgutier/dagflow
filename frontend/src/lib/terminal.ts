const ANSI_CSI_SEQUENCE_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const ANSI_OSC_SEQUENCE_RE = /\x1b\][^\x07]*(?:\x07|\x1b\\)/g;
const ANSI_ERASE_LINE_RE = /\x1b\[[0-2]?K/;

export function terminalLineRequestsRedraw(value: string): boolean {
  return value.includes("\r") || ANSI_ERASE_LINE_RE.test(value);
}

export function stripAnsiSequences(value: string): string {
  return value
    .replace(ANSI_OSC_SEQUENCE_RE, "")
    .replace(ANSI_CSI_SEQUENCE_RE, "")
    .replace(/\r/g, "");
}

export function stripTerminalMutationSequences(value: string): string {
  return value
    .replace(ANSI_OSC_SEQUENCE_RE, "")
    .replace(ANSI_CSI_SEQUENCE_RE, (sequence) => (sequence.endsWith("m") ? sequence : ""))
    .replace(/\r/g, "");
}
