import { createContext, useContext, useState } from "react";

type AsOfCtx = {
  asOf: string | null;
  setAsOf: (v: string | null) => void;
};

const Ctx = createContext<AsOfCtx>({ asOf: null, setAsOf: () => {} });

export function AsOfProvider({ children }: { children: React.ReactNode }) {
  const [asOf, setAsOf] = useState<string | null>(null);
  return <Ctx.Provider value={{ asOf, setAsOf }}>{children}</Ctx.Provider>;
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
