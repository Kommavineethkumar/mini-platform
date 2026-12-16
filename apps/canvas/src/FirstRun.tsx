// The empty board's first-run card (docs/dev/SIMPLE_FIRST.md, rule 7): one plain next step and a quiet line of the
// keys that pick the tools most people start with. It is not interactive, so it never sits between a click and the
// board, and it fades out (rather than vanishing) once the board has something on it. The keys are read from the
// toolbar's own table (kinds.ts) and the command menu's shortcut, so the card never names a key that does nothing.
import { Fragment } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Kbd } from "@mini/kit";
import { hintText } from "./CommandMenu";
import type { ToolEntry } from "./kinds";

/** The tools the card names, in order: the ones a first board is usually made of. */
const STARTERS: readonly ToolEntry["value"][] = ["sticky", "rect", "text"];
/** How long the card stays to fade out once the board has content (the kit's exit duration, --dur-exit). */
export const FIRST_RUN_EXIT_MS = 100;

export interface KeyHint { key: string; label: string }

/** The key hints the card shows: the starter tools that are on the toolbar with a key, then the command menu. */
export function firstRunKeys(tools: readonly ToolEntry[], menuShortcut: string): KeyHint[] {
  const out: KeyHint[] = [];
  for (const value of STARTERS) {
    const t = tools.find((x) => x.value === value);
    if (t?.key) out.push({ key: t.key.toUpperCase(), label: t.label });
  }
  out.push({ key: hintText(menuShortcut), label: "Command menu" });
  return out;
}

/** Shows the card while `show`, and keeps it a moment longer (marked as leaving) so it can fade out. */
export function FirstRunCard({ show, tools, menuShortcut }: { show: boolean; tools: readonly ToolEntry[]; menuShortcut: string }) {
  const [mounted, setMounted] = useState(show);
  useEffect(() => {
    if (show) { setMounted(true); return; }
    const t = setTimeout(() => setMounted(false), FIRST_RUN_EXIT_MS);
    return () => clearTimeout(t);
  }, [show]);
  if (!show && !mounted) return null;
  const keys = firstRunKeys(tools, menuShortcut);
  return (
    <div class="hint first-run" data-leaving={show ? undefined : ""} aria-hidden={show ? undefined : "true"}>
      <p class="first-run-title">Start your board</p>
      <p class="first-run-step">Pick a tool and drag on the canvas to draw.</p>
      <p class="first-run-keys">
        {keys.map((k, i) => (
          <Fragment key={k.label}>
            {i > 0 && <span class="first-run-dot" aria-hidden="true">·</span>}
            <span class="first-run-key"><Kbd>{k.key}</Kbd> {k.label}</span>
          </Fragment>
        ))}
      </p>
    </div>
  );
}
