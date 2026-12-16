import { useEffect, useRef } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useToast } from "../components/Toast";
import { useTr } from "../lib/i18n";
import { positiveId, type ListDetailKind } from "../lib/workspaceNavigation";

export function useListDetail<T extends { id: number }>(
  kind: ListDetailKind,
  items: T[] | undefined,
  settled: boolean,
) {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const tr = useTr();
  const requested = params.get(kind);
  const id = positiveId(requested);
  const item = items?.find((candidate) => candidate.id === id) ?? null;
  const missing = requested !== null && item === null && settled;
  const reportedEntry = useRef<string>();

  useEffect(() => {
    if (!missing || reportedEntry.current === location.key) return;
    reportedEntry.current = location.key;
    toast.error(tr("El elemento ya no está disponible", "This item is no longer available"));
    const next = new URLSearchParams(params);
    next.delete(kind);
    setParams(next, { replace: true, state: location.state });
  }, [kind, location.key, location.state, missing, params, setParams, toast, tr]);

  const open = (nextItem: T) => {
    const next = new URLSearchParams(params);
    next.set(kind, String(nextItem.id));
    setParams(next, { state: { ...location.state, listDetailBack: true } });
  };

  const close = () => {
    if (requested === null) return;
    if (location.state?.listDetailBack) {
      navigate(-1);
      return;
    }
    const next = new URLSearchParams(params);
    next.delete(kind);
    setParams(next, { replace: true, state: location.state });
  };

  return { item, open, close };
}
