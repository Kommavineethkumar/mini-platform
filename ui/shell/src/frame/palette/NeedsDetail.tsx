// Beside the list for something that waits on the person (needsYou.ts): what was said, as the inbox shows it, and what Return does.
import { Button, textPx } from "@mini/kit";
import type { PaletteItem } from "../../state/rank";
import { needOf, needSays } from "./needsYou";
import "./needsYou.css";

export function NeedsDetail({ it, verb, onRun }: { it: PaletteItem; verb: string; onRun: () => void }) {
  const n = needOf(it);
  if (!n || n.kind === "reminder") return null;
  return (
    <>
      {n.kind === "note" && n.view.said && <div class="pal-need-said">{n.view.said}</div>}
      <div class="muted" style={{ fontSize: textPx(12.5) }}>{needSays(n)}</div>
      <div><Button kind="primary" size="sm" onClick={onRun}>{verb}</Button></div>
    </>
  );
}
