import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

// Terminal rows deliberately preserve horizontal scrolling: long tracebacks
// remain selectable and are never truncated. Only viewport rows enter the DOM.
export function VirtualLogList<T>({ rows, render, className, empty }: {
  rows: T[]; render: (row: T, index: number) => ReactNode; className: string; empty: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [viewport, setViewport] = useState({ top: 0, height: 500 });
  const height = 24;
  useLayoutEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(() => setViewport({ top: el.scrollTop, height: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = ref.current!;
    if (follow.current) el.scrollTop = el.scrollHeight;
    setViewport({ top: el.scrollTop, height: el.clientHeight });
  }, [rows]);
  const start = Math.max(0, Math.floor(viewport.top / height) - 12);
  const end = Math.min(rows.length, Math.ceil((viewport.top + viewport.height) / height) + 12);
  return <div ref={ref} className={className} data-testid="virtual-logs" tabIndex={0}
    onScroll={(event) => {
      const el = event.currentTarget;
      follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < height * 2;
      setViewport({ top: el.scrollTop, height: el.clientHeight });
    }}>
    {!rows.length ? empty : <div style={{ height: rows.length * height, minWidth: "100%", width: "max-content", position: "relative" }}>
      <div style={{ position: "absolute", top: start * height, minWidth: "100%" }}>
        {rows.slice(start, end).map((row, index) => <div key={start + index} style={{ height, whiteSpace: "pre" }}>{render(row, start + index)}</div>)}
      </div>
    </div>}
  </div>;
}
