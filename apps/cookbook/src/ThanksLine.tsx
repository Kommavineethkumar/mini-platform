// Above the shared week, about the dinners of the last days, because the week starts today and they are not in it any more: whoever
// cooked reads who says thanks, and whoever was in yesterday can say it. Nothing is said about a dinner nobody thanked for.
import { BusyButton } from "@mini/kit";
import { useState } from "preact/hooks";
import type { Desk, WeekPlan } from "./api";
import { Words } from "./parts";

export function ThanksLine({ thanks, mayWrite, desk }: { thanks: NonNullable<WeekPlan["thanks"]>; mayWrite: boolean; desk: Desk }) {
  const [busy, setBusy] = useState(""), lines = thanks.all.filter((l) => !l.ask || mayWrite);
  if (!lines.length) return null;
  async function say(id: string): Promise<void> {
    if (busy) return;
    setBusy(id);
    try { const r = await thanks.say({ id }, true); desk.tell(r.message, r.undo); } catch (e) { desk.fail(e); }
    setBusy("");
  }
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul class="lines-up" role="list" aria-label="Thanks">
      {lines.map((l) => (
        <li key={l.id}>
          <Words class="line-text">{l.text}</Words>
          {l.ask && <span class="do"><BusyButton size="sm" busy={busy === l.id} label={`Say thanks for ${l.name}`} onClick={() => void say(l.id)}>Say thanks</BusyButton></span>}
        </li>
      ))}
    </ul>
  );
}
