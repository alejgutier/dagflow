import type { NodeType } from "../../../lib/types";
import { NODE_META } from "./nodeTypes";

export function formatResourceBytes(value: unknown): string {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = bytes / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return size >= 10 ? `${size.toFixed(0)} ${units[index]}` : `${size.toFixed(1)} ${units[index]}`;
}

export function formatResourceNumber(value: unknown): string {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return new Intl.NumberFormat().format(number);
}

export function formatResourceCpuPercent(value: unknown): string {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return "";
  return `${number >= 10 ? number.toFixed(0) : number.toFixed(1)}%`;
}

export function formatResourceCpuLoad(value: unknown): string {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return "";
  if (number >= 100) {
    const cores = number / 100;
    return `${cores >= 10 ? cores.toFixed(0) : cores.toFixed(1)} cores`;
  }
  return formatResourceCpuPercent(number);
}

export function formatResourceSeconds(value: unknown): string {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return "";
  if (number < 1) return `${Math.round(number * 1000)} ms`;
  if (number < 60) return `${number.toFixed(number < 10 ? 1 : 0)} s`;
  const minutes = Math.floor(number / 60);
  const seconds = Math.round(number % 60);
  return `${minutes}m ${seconds}s`;
}

export function knownNodeType(value: unknown): NodeType | null {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(NODE_META, value)
    ? (value as NodeType)
    : null;
}

export function resourcePercent(value: unknown, total: unknown): number {
  const numerator = Number(value);
  const denominator = Number(total);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((numerator / denominator) * 100)));
}
