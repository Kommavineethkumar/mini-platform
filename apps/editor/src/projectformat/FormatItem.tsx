// The project's formatter in the status bar (Labs, `labsFormat`): its name, that it is working, or that the file is as it was
// written. A press opens what there is to know and to choose. Nothing shows for a file no formatter is for.
import { useRef, useState } from "preact/hooks";
import { formatShortcut, Icon, Spinner } from "@mini/kit";
import { lazyModule } from "../lazy";
import type { Checks } from "../checks/useChecks";
import type { Format } from "./useFormat";
import "./format.css";

const LazyMenu = lazyModule(() => import("./FormatMenu").then((m) => m.FormatMenu));
const LazyAsk = lazyModule(() => import("./FormatAsk").then((m) => m.FormatAsk));
export const FORMAT_KEY = "Shift+Alt+F";

export function FormatItem({ format, checks, onLine }: { format: Format; /** The project's checkers: one question covers both. */ checks?: Checks; onLine: (line: number) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  if (!format.on) return null;
  const { found, held, busy, name } = format;
  const says = busy ? "Formatting…" : held ? `${name}: not formatted` : name;
  return <>
    {found && <button ref={button} type="button" class="sb pick ed-format" data-held={held && !busy ? "" : undefined} aria-haspopup="menu" aria-expanded={!!at}
      title={held && !busy ? held.line : found.kind === "ready" ? `${name}, ${format.why} (${formatShortcut(FORMAT_KEY)})` : `${name}, ${format.why}: not ${found.kind === "missing" ? "installed" : "allowed"}`}
      onClick={() => { const r = button.current?.getBoundingClientRect(); if (r) setAt(at ? null : { x: r.left, y: r.top }); }}>{busy ? <Spinner size={10} /> : held && <Icon name="warn" size={11} />}<span>{says}</span></button>}
    {/* Said once as it happens; the button itself says how things stand. */}
    <span class="sr-only" role="status">{held && !busy ? held.line : ""}</span>
    {found && at && <LazyMenu format={format} found={found} x={at.x} y={at.y} onLine={onLine} onClose={() => { setAt(null); button.current?.focus(); }} />}
    {format.asked && <LazyAsk asked={format.asked} checks={checks?.on ? checks : undefined} onAnswer={format.answer} />}
  </>;
}
