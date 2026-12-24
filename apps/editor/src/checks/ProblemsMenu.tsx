// Behind the count in the status bar: every problem that is known, by file, each with where it comes from; what can be put right
// at once; and, one press further, what checks this project, with a tick for each.
import { useEffect, useReducer, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { MenuItem, MenuSep, Popover } from "@mini/kit/src/components";
import { platformKind } from "@mini/kit";
import { copyText } from "../clipboard";
import type { AllProblems } from "../problems/useAll";
import type { RunErrors } from "../runerrors/useRunErrors";
import type { Stand } from "./desk";
import { ago } from "./model";
import { CHECK_NAME, checkWhy, howToAddCheck } from "./tools";
import type { Checks } from "./useChecks";

/** Rows of the list before "Show more", and the most it ever shows. */
const ROWS = 7, MOST = 200;
const os = (): "mac" | "windows" | "linux" => { const k = platformKind(); return k === "mac" || k === "windows" ? k : "linux"; };

export function ProblemsMenu({ all, checks, runs, at, onClose }: { all: AllProblems; checks: Checks; runs: RunErrors; at: { x: number; y: number }; onClose(): void }) {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const [whole, setWhole] = useState(false), [view, setView] = useState<"list" | "checkers">(all.count() ? "list" : "checkers");
  useEffect(() => all.subscribe(() => draw(undefined)), [all]);
  const rows = all.rows(), shown = whole || rows.length <= ROWS + 1 ? rows.slice(0, MOST) : rows.slice(0, ROWS), left = rows.length - shown.length;
  const act = (fn: () => void) => () => { onClose(); fn(); };
  const width = Math.min(420, window.innerWidth - 16);
  if (view === "checkers" || !rows.length) return <Checkers checks={checks} at={at} width={width} onBack={rows.length ? () => setView("list") : undefined} onClose={onClose} />;
  return (
    <Popover x={at.x} y={at.y} up width={width} label="Problems" onClose={onClose}>
      {shown.map((r, i) => <>
        {r.path !== shown[i - 1]?.path && <div class="ed-lastrun-file" title={r.path}><bdi>{r.path}</bdi></div>}
        <MenuItem key={i} icon={r.warning ? "warn" : "danger"} sub={`Line ${r.line}, ${r.from}`} onClick={act(r.go)}>{r.words}</MenuItem>
      </>)}
      {left > 0 && (whole ? <p class="ed-lastrun-note">{left} more are not listed.</p> : <MenuItem icon="down" onClick={() => setWhole(true)}>Show {left} more</MenuItem>)}
      <MenuSep />
      {runs.canRun && runs.run && runs.errors.length > 0 && runs.run.command !== null && <MenuItem icon="term" sub={runs.run.command} onClick={act(() => void runs.again())}>Run it again in Terminal</MenuItem>}
      {runs.run && runs.errors.length > 0 && <MenuItem icon="agent" agent sub="With the errors of your last run and the code around them" onClick={act(() => void runs.ask())}>Ask the Agent</MenuItem>}
      <MenuItem icon="sliders" sub={checks.stands().filter((s) => s.is === "ready").map((s) => CHECK_NAME[s.checker.tool]).join(", ") || undefined} onClick={() => setView("checkers")}>What checks this project</MenuItem>
    </Popover>
  );
}

/** One line on how a checker stands. */
function lineOf(s: Stand, checks: Checks): string {
  const last = checks.last(s.checker);
  if (s.is === "unasked") return "Not allowed yet";
  if (s.is === "off") return "Off in this project";
  if (last?.busy && !last.at) return "Checking now";
  if (last?.held) return last.asleep ? `${last.held} It starts again when you press Check again now.` : last.held;
  if (!last?.at) return s.checker.live ? "Looks when you pause" : "Looks when you save";
  return `${s.checker.live ? "As you type" : "When you save"} · ${last.took < 950 ? "under a second" : `${Math.round(last.took / 1000)} s`}, ${ago(Date.now() - last.at)}${last.cut ? " · more than Mini could read" : ""}`;
}

function Checkers({ checks, at, width, onBack, onClose }: { checks: Checks; at: { x: number; y: number }; width: number; onBack?: () => void; onClose(): void }) {
  const stands = checks.stands(), here = stands.filter((s) => s.is === "ready" || s.is === "off" || s.is === "unasked"), not = stands.filter((s) => s.is === "missing" || s.is === "outside"), refused = stands.find((s) => s.is === "refused");
  const act = (fn: () => void) => () => { onClose(); fn(); };
  return (
    <Popover x={at.x} y={at.y} up width={width} label="What checks this project" onClose={onClose}>
      {onBack && <><MenuItem icon="left" onClick={onBack}>All problems</MenuItem><MenuSep /></>}
      {here.map((s) => <MenuItem key={s.checker.tool} check={s.is === "ready"} sub={lineOf(s, checks)} onClick={s.is === "unasked" ? act(() => checks.setAsked(true)) : () => void checks.allow([s], s.is !== "ready")}>{`${CHECK_NAME[s.checker.tool]}, ${checkWhy(s.checker)}`}</MenuItem>)}
      {refused && <p class="menu-says ed-checks-says">{refused.line}</p>}
      {not.map((s) => {
        const how = howToAddCheck(s.checker, os()), name = CHECK_NAME[s.checker.tool];
        return <div key={s.checker.tool} class="ed-checks-missing">
          <p class="menu-says ed-checks-says">{s.is === "outside" ? `${name}, ${checkWhy(s.checker)}, is in a folder outside this workspace, so Mini does not run it.` : `${name}, ${checkWhy(s.checker)}, is not installed. ${how.code ? "To add it, run this in a terminal:" : how.line}`}</p>
          {s.is === "missing" && how.code && <MenuItem icon="copy" sub="Copy the command" onClick={act(() => { void copyText(how.line).then((ok) => { if (ok) mini.ui.toast("Copied"); else mini.ui.toastError("Could not copy"); }); })}><code class="ed-checks-cmd">{how.line}</code></MenuItem>}
        </div>;
      })}
      {here.some((s) => s.is === "ready") && <><MenuSep /><MenuItem icon="refresh" onClick={act(checks.now)}>Check again now</MenuItem></>}
    </Popover>
  );
}
