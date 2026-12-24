// "The bar knows the pane", a dry run in Terminal's pane (CONTRACT § 5, "A dry run in the pane"): while the command bar is open
// over Terminal and the person arrows onto one of Terminal's own actions, the result is drawn in the pane before anything runs:
// a dashed ghost where a new pane would open, or over the pane that would be cleared or typed into, and a strip along the
// bottom (the bar covers the top) that says what would happen. Only drawn: nothing here can be pressed, nothing is typed,
// spawned, cleared or stored, and the drawing goes when the shell says so (the row moved, the bar closed, or the action is
// about to run).
import { useEffect, useRef, useState } from "preact/hooks";
import { enterWord } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Rect } from "./layout";
import { terminalDryRun, type DryAsk, type DryContext, type TermDryRun } from "./barPreview";

/** The part of `mini.bar` Terminal uses; absent with an older SDK, and then nothing is drawn. */
export interface BarLike { onPreview?: (h: (req: DryAsk) => { label?: string; end: () => void } | null) => () => void }

/** The dry run to draw now, worked out from what the view holds when the shell asks (`read` gives it). */
export function useBarDryRun(read: () => DryContext, bar: BarLike | undefined = (mini as { bar?: BarLike }).bar): TermDryRun | null {
  const [run, setRun] = useState<TermDryRun | null>(null);
  const held = useRef(read);
  held.current = read;
  useEffect(() => {
    if (!bar?.onPreview) return;
    const off = bar.onPreview((req) => {
      const r = terminalDryRun(req, held.current());
      if (!r) return null;
      setRun(r.run);
      return { label: r.label, end: () => setRun((cur) => (cur === r.run ? null : cur)) };
    });
    return () => { off(); setRun(null); };
  }, [bar]);
  return run;
}

function caption(run: TermDryRun): string {
  switch (run.kind) {
    case "start": {
      const at = run.place === "tab" ? "in a new tab" : `${run.place === "right" ? "beside" : "below"} ${run.beside ? `“${run.beside}”` : "this pane"}`;
      return `${run.name ? `“${run.name}”` : "A new session"} would open ${at}`;
    }
    case "clear": return run.lines === null ? `“${run.session}” would be cleared` : `${run.lines.toLocaleString("en-US")} ${run.lines === 1 ? "line" : "lines"} would be cleared from “${run.session}”`;
    case "input":
      if (run.state === "missing") return "No open session has that id";
      if (run.state === "ended") return `“${run.session}” has ended`;
      return `${run.runs ? "Would run" : "Would be typed"} in “${run.session}”`;
  }
}

function detail(run: TermDryRun): string {
  switch (run.kind) {
    case "start": return `${run.profile}, in ${run.where}.${run.note ? ` ${run.note}` : ""}`;
    case "clear": return "The prompt line stays and the shell keeps running.";
    case "input":
      if (run.state === "missing" || run.state === "ended") return "Nothing would be typed.";
      if (run.state === "busy") return "A command is running there now, so it would get this text, not the shell.";
      return run.runs ? `Each line marked ${enterWord()} runs as soon as it arrives.` : `Nothing runs until ${enterWord()} is pressed there.`;
  }
}

/** Where a pane sits, as the view places panes (live.ts `place`), with the 2px gap between panes. */
const placeAt = (r: Rect, gap: number) => ({
  left: `calc(${r.x * 100}% + ${r.x > 0 ? gap : 0}px)`, top: `calc(${r.y * 100}% + ${r.y > 0 ? gap : 0}px)`,
  width: `calc(${r.w * 100}% - ${r.x > 0 ? gap : 0}px)`, height: `calc(${r.h * 100}% - ${r.y > 0 ? gap : 0}px)`,
});

const GHOST: Record<TermDryRun["kind"], string> = { start: "New session", clear: "Would be cleared", input: "Typed here" };

/** The drawing itself: a ghost over the pane it touches (when that pane is in the tab on screen) and the strip at the bottom. */
export function BarDryRunView({ run, gap = 2 }: { run: TermDryRun; gap?: number }) {
  const ok = run.kind !== "input" || run.state === "ok" || run.state === "busy";
  return (
    <>
      {run.pane && ok && (
        <div class="bar-dry-pane" data-dry-pane={run.kind} style={placeAt(run.pane, gap)} aria-hidden="true">
          <span class="bar-dry-tag">{GHOST[run.kind]}</span>
        </div>
      )}
      <div class="bar-dry" data-dry={run.kind}>
        <div class="bar-dry-cap"><span class="bar-dry-tag">Preview</span><span class="bar-dry-what">{caption(run)}. Nothing has run yet.</span></div>
        {run.kind === "input" && ok && (
          <div class="bar-dry-lines">
            {run.lines.map((l, i) => (
              <div key={i} class="bar-dry-line"><code>{l.text || " "}</code>{l.enter && <span class="bar-dry-enter">{enterWord()}</span>}</div>
            ))}
            {run.more > 0 && <div class="bar-dry-more">and {run.more} more {run.more === 1 ? "line" : "lines"}</div>}
          </div>
        )}
        <div class="bar-dry-sub">{detail(run)}</div>
      </div>
    </>
  );
}
