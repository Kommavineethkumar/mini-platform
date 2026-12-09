// Stain (labs, moonshots.html#stain): the addresses the person allowed a clean send to, kept on this device so the wash
// still knows them after a reload (ui/stainKnown.ts). Shown in the memory sheet with the lab on, each one with Forget, and
// Forget all. Forgetting only means a value at that address is marked again until the person allows a clean send to it;
// it never changes what Mini asks.
import { Button, IconButton, ago } from "@mini/kit";
import { stainOn } from "../core/stain-wash";
import type { Controller } from "./controller";
import { stainSentIn } from "./stainKnown";

/** "Allowed 5 min ago", "Allowed yesterday", "Allowed on Dec 3". */
function allowedWhen(at: number): string {
  const w = ago(at);
  return /\d$/.test(w) && !/ago$/.test(w) ? `Allowed on ${w}` : `Allowed ${w.charAt(0).toLowerCase()}${w.slice(1)}`;
}

/** The most rows listed; the rest are counted. */
const SHOWN = 8;

export function StainSent({ c }: { c: Controller }) {
  if (!stainOn(c.mini?.settings) || typeof c.stainSentList !== "function") return null;
  const list = stainSentIn(c.stainSentList(), c.mini.context?.workspace);
  if (!list.length) return null;
  const more = list.length - SHOWN;
  return (
    <section aria-label="Addresses you allowed a send to">
      <div class="menu-head" style={{ padding: "var(--sp-2) 0 var(--sp-05)" }}>Addresses you allowed a send to</div>
      <div class="mem-sub">Kept on this device for Stain (Labs). A value at one of these addresses can be washed with your press. Mini still asks before every send.</div>
      <ul class="mem-list">
        {list.slice(0, SHOWN).map((e) => (
          <li key={e.address}>
            <div class="mem-text">
              {e.address}
              <div class="mem-sub">{allowedWhen(e.at)}</div>
            </div>
            <IconButton icon="trash" size={13} label={`Forget ${e.address}`} onClick={() => c.forgetStainSent(e.address)} />
          </li>
        ))}
      </ul>
      <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
        <span class="muted" style={{ fontSize: "var(--fs-sm)", flex: 1 }}>{more > 0 ? `And ${more} more.` : ""}</span>
        <Button size="sm" kind="ghost" onClick={() => c.forgetStainSent()}>Forget all</Button>
      </div>
    </section>
  );
}
