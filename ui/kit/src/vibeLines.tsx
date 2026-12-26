// VibeLines: what a vibe check found (docs/design/builder-styles.md), the same in Builder, in Mini's Share window, in its review
// and in the Portal app. The word first ("Clear", "Worth a look", "Not checked"), then what is not kept with the words of the app
// that show it, and what is kept behind a press. Never colour alone: each line says its state too.
import { countLine, inOrder, verdictWord, type VibeItem, type VibeResult, type VibeState, type VibeVerdict } from "@mini/types/vibe";
import type { ComponentChildren } from "preact";
import { Icon } from "./components";
import type { IconName } from "./icons";
import { Disclosure } from "./parts/disclosure";
import "./vibeLines.css";

const MARK: Record<VibeState, { icon: IconName; says: string }> = { ok: { icon: "check", says: "Kept" }, off: { icon: "warn", says: "Not kept" }, unsure: { icon: "info", says: "Not sure" } };
const FACE: Record<VibeVerdict, IconName> = { clear: "check", look: "warn", unchecked: "info" };

function Lines({ items }: { items: readonly VibeItem[] }) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul role="list" class="mini-vibe-lines">
      {items.map((i, n) => (
        <li key={`${n}-${i.rule}`} data-state={i.state}>
          <Icon name={MARK[i.state].icon} size={14} />
          <span><span class="sr-only">{MARK[i.state].says}: </span>{i.rule}
            {i.state !== "ok" && (i.why || i.where) && <span class="mini-vibe-why">{i.why}{i.where && <>{i.why ? " " : ""}<q>{i.where}</q></>}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export interface VibeLinesProps {
  result: VibeResult;
  /** Who looked, or what it was checked against. */
  by?: ComponentChildren;
}

export function VibeLines({ result, by }: VibeLinesProps) {
  const rows = inOrder(result.items), open = rows.filter((i) => i.state !== "ok"), kept = rows.filter((i) => i.state === "ok");
  return (
    <div class="mini-vibe" data-verdict={result.verdict}>
      <p class="mini-vibe-head"><Icon name={FACE[result.verdict]} size={16} /><b>{verdictWord(result.verdict)}</b><span class="muted">{countLine(result)}</span></p>
      {by && <p class="mini-vibe-by">{by}</p>}
      {open.length > 0 && <Lines items={open} />}
      {kept.length > 0 && <Disclosure title={`${kept.length} kept`}><Lines items={kept} /></Disclosure>}
    </div>
  );
}
