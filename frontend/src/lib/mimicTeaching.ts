// Grid cells remain strings while the user types. Parse only at the request
// boundary so partial numbers, significant whitespace and leading zeroes survive.
type Value = string | number | boolean | null;
type Table<T> = { columns: string[]; rows: T[][] };
export type Sheet = Table<string>;
export type TeachingPair = { input: Table<Value>; output: Table<Value> };
type Draft = { input: Sheet; output: Sheet };
export type Lesson = { current: Draft; history: Draft[]; lastField?: string };
export const maxRows = 12;
export const maxColumns = 6;

export function blankLesson(): Lesson {
  const blank = () => ({columns: ["", ""], rows: [["", ""], ["", ""], ["", ""]]});
  return {current: {input: blank(), output: blank()}, history: []};
}

export function sampleLesson(validation: boolean): Lesson {
  const amounts = validation ? ["4", "8", "6", "2", "1", "3"] : ["0", "7", "0", "11", "0", "16"];
  const totals = validation ? ["12", "8", "4"] : ["7", "11", "16"];
  const groups = ["A", "B", "C"];
  const input = {columns: ["grupo", "importe"], rows: amounts.map((v,i) => [groups[Math.floor(i / 2)], v])};
  const output = {columns: ["grupo", "total"], rows: totals.map((v,i) => [groups[i], v])};
  return {current: {input, output}, history: []};
}

export function editSheet(lesson: Lesson, side: keyof Draft, value: Sheet, field?: string): Lesson {
  const lastField = field && side + "/" + field;
  // Group consecutive keystrokes in one field into a single undoable edit.
  const history = lastField && lesson.lastField === lastField
    ? lesson.history : [...lesson.history.slice(-39), lesson.current];
  return {current: {...lesson.current, [side]: value}, history, lastField};
}

export function undoLesson(lesson: Lesson): Lesson {
  const previous = lesson.history.at(-1);
  return previous ? {current: previous, history: lesson.history.slice(0, -1)} : lesson;
}

export function replaceLesson(lesson: Lesson, next: Lesson): Lesson {
  return {current: next.current, history: [...lesson.history.slice(-39), lesson.current]};
}

export function resizeSheet(table: Sheet, dimension: "row" | "column", remove?: number): Sheet {
  const {columns, rows} = table;
  if (dimension === "row") {
    if (remove == null && rows.length < maxRows) return {columns, rows: [...rows, columns.map(() => "")]};
    if (remove != null && rows.length > 1) return {columns, rows: rows.filter((_,i) => i !== remove)};
  } else {
    if (remove == null && columns.length < maxColumns) return {columns: [...columns, ""], rows: rows.map(row => [...row, ""])};
    if (remove != null && columns.length > 1) return {
      columns: columns.filter((_,i) => i !== remove),
      rows: rows.map(row => row.filter((_,i) => i !== remove)),
    };
  }
  return table;
}

export function pasteSheet(text: string): Sheet | null {
  // Accept a rectangular spreadsheet selection with one header row. Reject
  // oversized or multiline fields instead of clipping the demonstrated values.
  if (text.length > 30_000) return null;
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  if (lines.length < 2 || lines.length > maxRows + 1) return null;
  const parsed = lines.map(line => line.split("\t").map(value =>
    /^"(?:[^"]|"")*"$/.test(value) ? value.slice(1,-1).replace(/""/g, '"') : value));
  const [columns, ...rows] = parsed;
  if (columns.length > maxColumns || columns.some(c => c.length > 80)
    || rows.some(row => row.length !== columns.length || row.some(cell => cell.length > 160))) return null;
  return { columns, rows };
}

function parseCell(raw: string): Value | undefined {
  if (raw === "") return null;
  if (raw.startsWith("'")) return raw.slice(1);
  if (/^(true|false)$/i.test(raw)) return raw.toLowerCase() === "true";
  if (!/^[+-]?(0|[1-9]\d*)(?:[.,]\d+)?(?:e[+-]?\d+)?$/i.test(raw)) return raw;
  const numeric = Number(raw.replace(",", "."));
  if (!Number.isFinite(numeric) || (Number.isInteger(numeric) && !Number.isSafeInteger(numeric))) return undefined;
  return numeric;
}

type Issue = "headers" | "numeric" | "mixed" | "size";
export function parseSheet(table: Sheet): {issue: Issue; field?: string} | {table: Table<Value>} {
  const {columns, rows} = table;
  if (!columns.length || columns.length > maxColumns || !rows.length || rows.length > maxRows
    || rows.some(row => row.length !== columns.length || row.some(cell => cell.length > 160))) return {issue: "size"};
  if (columns.some(name => !name || name !== name.trim() || name.length > 80 || name.includes("\0"))
    || new Set(columns).size !== columns.length) return {issue: "headers"};
  const types = new Map<number, string>();
  const result: Value[][] = [];
  for (const row of rows) {
    const values: Value[] = [];
    for (const [i, raw] of row.entries()) {
      const value = parseCell(raw);
      if (value === undefined) return {issue: "numeric", field: columns[i]};
      if (value !== null) {
        if (types.has(i) && types.get(i) !== typeof value) return {issue: "mixed", field: columns[i]};
        types.set(i, typeof value);
      }
      values.push(value);
    }
    result.push(values);
  }
  return {table: {columns, rows: result}};
}

export function teachingPair(lesson: Lesson): TeachingPair | null {
  const input = parseSheet(lesson.current.input);
  const output = parseSheet(lesson.current.output);
  return "table" in input && "table" in output ? {input: input.table, output: output.table} : null;
}
