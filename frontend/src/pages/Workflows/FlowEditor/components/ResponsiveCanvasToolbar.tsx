import type { ReactNode } from "react";

// Keep every command available in the editor bar; narrow windows can scroll it.
export function ResponsiveCanvasToolbar({ children }: { children: ReactNode; primary: ReactNode }) {
  return <div className="canvas-responsive-commands min-w-0 flex-1" data-testid="canvas-responsive-commands">{children}</div>;
}
