import type { ReactNode } from "react";

// Give the command rail a full row and let groups wrap at laptop widths.
export function ResponsiveCanvasToolbar({ children }: { children: ReactNode; primary: ReactNode }) {
  return <div className="canvas-responsive-commands min-w-0 w-full" data-testid="canvas-responsive-commands">{children}</div>;
}
