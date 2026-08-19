import type { MouseEvent } from "react";
import "./Chip.css";

export function Chip({
  kind,
  id,
  onCite,
}: {
  kind: string;
  id: string;
  onCite?: (kind: string, id: string) => void;
}) {
  function go(e: MouseEvent) {
    e.stopPropagation();
    onCite?.(kind, id);
  }
  return (
    <button type="button" className="chip" onClick={go}>
      {id}
    </button>
  );
}
