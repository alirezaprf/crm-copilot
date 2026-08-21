import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { fetchDatasetRange } from "./api";

export type AsOfRange = { start: string; end: string };

type AsOfCtx = {
  asOf: string | null;
  setAsOf: (v: string | null) => void;
  range: AsOfRange | null;
};

const Ctx = createContext<AsOfCtx>({ asOf: null, setAsOf: () => {}, range: null });

export function AsOfProvider({ children }: { children: React.ReactNode }) {
  const [asOf, setAsOf] = useState<string | null>(null);
  const [range, setRange] = useState<AsOfRange | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let live = true;
    fetchDatasetRange()
      .then((data) => {
        if (!live || !data.min_as_of || !data.max_as_of) return;
        const next = { start: data.min_as_of, end: data.max_as_of };
        setRange(next);
        setAsOf(next.end);
      })
      .catch(() => {})
      .finally(() => live && setReady(true));
    return () => { live = false; };
  }, []);

  const changeAsOf = useCallback(
    (value: string | null) => setAsOf(value ?? range?.end ?? null),
    [range],
  );
  const value = useMemo(() => ({ asOf, setAsOf: changeAsOf, range }), [asOf, changeAsOf, range]);

  if (!ready) return <div className="dataset-range-loading">در حال خواندن بازهٔ زمانی داده…</div>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAsOf() {
  return useContext(Ctx);
}

/** Appends ?as_of=YYYY-MM-DD to a path if asOf is set. */
export function withAsOf(path: string, asOf: string | null) {
  if (!asOf) return path;
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}as_of=${encodeURIComponent(asOf)}`;
}
