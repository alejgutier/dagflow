import { useEffect, useState } from "react";

export function useExecutionClockTick(active: boolean, intervalMs = 100) {
  const [tick, setTick] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return undefined;
    setTick(Date.now());
    const timer = window.setInterval(() => {
      setTick(Date.now());
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [active, intervalMs]);

  return tick;
}
