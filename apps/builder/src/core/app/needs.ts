// What a person may not do is not offered to them (docs/design/builder-team-data.md, "Who can do what"). The app marks a control with what
// it needs, `data-mini-needs="add leads"`, or `data-mini-needs="edit leads" data-mini-record="<id>"` for one record, and Mini hides it from
// whoever may not do that with shared records. This is for the eye only: the Portal refuses the change itself. Serialised into the page.
import type { May } from "./records";

export const NEEDS_BUILD_TEXT = `- Some teammates may only look, or only add. Put data-mini-needs="add leads" on New and its form, and data-mini-needs="edit leads" data-mini-record="ID" on what changes or deletes that record: Mini hides it where they may not. In code: mini.can("edit", "leads", id).`;

/** `can` throws for a table that is not there. `again` is called with what looks at every mark again, after each change. */
export function needsMarks(doc: Document | undefined, can: (what: May, table?: string, id?: string) => boolean, again: (fn: () => void) => void): void {
  if (!doc?.documentElement || typeof MutationObserver === "undefined") return;
  const NEEDS = "data-mini-needs", RECORD = "data-mini-record", OFF = "data-mini-off";
  // What an empty screen tells people to do ("Add your first plant") is not for somebody who may not add anything: they read what
  // happens there instead. Only words of their own are changed, and they come back when the person may add after all.
  const TOLD = /(?:^|[.!?:]\s+)(?:(?:tap|press|click|use|start by|begin by|please)\b[^.!?]*\b)?(?:add|adding|create|creating|write|enter|type|record|log|put|make|start|begin|plan|set up|give)\b/i;
  const LOOKING = "You can look here, but not add. What others add shows up by itself.";
  const was = new WeakMap<Element, string>();
  const tellApart = (barred: boolean) => {
    for (const p of Array.from(doc.querySelectorAll(".empty p, p.empty"))) {
      const now = p.textContent ?? "", had = was.get(p);
      if (!barred && had !== undefined && now === LOOKING) p.textContent = had;
      else if (barred && now !== LOOKING && p.childElementCount === 0 && TOLD.test(now.trim())) {
        was.set(p, now);
        p.textContent = LOOKING;
      }
    }
  };
  const look = () => {
    let adds = 0, open = 0;
    for (const el of Array.from(doc.querySelectorAll(`[${NEEDS}]`))) {
      const [what, table] = (el.getAttribute(NEEDS) ?? "").trim().split(/\s+/);
      let may = true;
      try {
        may = can(what as May, table || undefined, el.getAttribute(RECORD) || undefined);
      } catch {
        // A mark that cannot be read hides nothing.
      }
      if (el.hasAttribute(OFF) === may) el.toggleAttribute(OFF, !may);
      if (what === "add") {
        adds += 1;
        if (may) open += 1;
      }
    }
    tellApart(adds > 0 && open === 0);
  };
  // Over the app's own `display`, which would win over `hidden`.
  const style = doc.createElement("style");
  style.textContent = `[${OFF}]{display:none!important}`;
  (doc.head ?? doc.documentElement).append(style);
  // Runs before the page is painted, so nothing shows for a moment that is not for this person.
  new MutationObserver(look).observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: [NEEDS, RECORD] });
  again(look);
  look();
}
