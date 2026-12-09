// Stain (labs, moonshots.html#stain): the washes and vouches the person pressed, kept on this device for a day so a reload
// does not lose them (ui/stainKeptStore.ts). Shown in the memory sheet with the lab on, each one with when it ends and Take back,
// and Take back all. Taking one back only marks the value again; it never changes what Mini asks.
import { Button } from "@mini/kit";
import { stainOn, type VouchSaid, type WashSource } from "../core/stain-wash";
import type { Controller } from "./controller";
import { endsIn, stainKeptIn, type StainKeptEntry } from "./stainKeptStore";

const WASHED: Record<WashSource, string> = {
  yours: "your own address",
  contact: "in your contacts",
  member: "in your team workspace",
  sent: "you allowed a send to it before",
  typed: "in your own message",
};
const SAID: Record<VouchSaid, string> = { wrote: "you wrote it", checked: "you checked it" };

/** "Washed in its chat: in your own message. From example.com." or "Vouched for one send: you checked it. From example.com." */
export function keptLine(e: StainKeptEntry): string {
  const what = e.how === "wash" ? `Washed in its chat: ${WASHED[e.source ?? "typed"]}.` : `Vouched for one send: ${SAID[e.said ?? "checked"]}.`;
  return `${what} From ${e.origin}.`;
}

/** The most rows listed; the rest are counted. */
const SHOWN = 8;

export function StainKept({ c }: { c: Controller }) {
  if (!stainOn(c.mini?.settings) || typeof c.stainKeptList !== "function") return null;
  const now = Date.now();
  const list = stainKeptIn(c.stainKeptList(), c.mini.context?.workspace, now);
  if (!list.length) return null;
  const more = list.length - SHOWN;
  return (
    <section aria-label="Washes and vouches you pressed">
      <div class="menu-head" style={{ padding: "var(--sp-2) 0 var(--sp-05)" }}>Washes and vouches you pressed</div>
      <div class="mem-sub">Kept on this device for Stain (Labs), each for a day. They change what the Agent's card says about a value, never what Mini asks.</div>
      <ul class="mem-list">
        {list.slice(0, SHOWN).map((e) => (
          <li key={`${e.runId}\n${e.key}\n${e.how}\n${e.stepId ?? ""}`}>
            <div class="mem-text">
              <code class="stain-val" title={e.value}>{e.value}</code>
              <div class="mem-sub">{keptLine(e)} {endsIn(e.until, now)}.</div>
            </div>
            <Button size="sm" kind="ghost" label={`Take back: mark ${e.value} again`} onClick={() => c.takeBackStain(e.runId, e.key, e.how, e.stepId)}>Take back</Button>
          </li>
        ))}
      </ul>
      <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
        <span class="muted" style={{ fontSize: "var(--fs-sm)", flex: 1 }}>{more > 0 ? `And ${more} more.` : ""}</span>
        <Button size="sm" kind="ghost" onClick={() => c.takeBackAllStain()}>Take back all</Button>
      </div>
    </section>
  );
}
