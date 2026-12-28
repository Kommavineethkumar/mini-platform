// What a person may not do is not offered to them (docs/design/builder-team-data.md, "Who can do what"). The app marks a control with what
// it needs, `data-mini-needs="add leads"`, or `data-mini-needs="edit leads" data-mini-record="<id>"` for one record, and Mini hides it from
// whoever may not do that with shared records. This is for the eye only: the Portal refuses the change itself. Serialised into the page.
import type { May } from "./records";

export const NEEDS_BUILD_TEXT = `- A team can say who only looks, who adds, and who changes everything; Mini asks and holds everyone to it. Mark what each control needs: data-mini-needs="add leads" on New and its form, data-mini-needs="edit leads" data-mini-record="ID" on what changes, drags or deletes that record. Mini hides it from people who may not, so keep the page whole without it. In code mini.can("edit", "leads", id) is true or false: show a field as text where it is false.`;

/** `can` throws for a table that is not there. `again` is called with what looks at every mark again, after each change. */
export function needsMarks(doc: Document | undefined, can: (what: May, table?: string, id?: string) => boolean, again: (fn: () => void) => void): void {
  if (!doc?.documentElement || typeof MutationObserver === "undefined") return;
  const NEEDS = "data-mini-needs", RECORD = "data-mini-record", OFF = "data-mini-off";
  const look = () => {
    for (const el of Array.from(doc.querySelectorAll(`[${NEEDS}]`))) {
      const [what, table] = (el.getAttribute(NEEDS) ?? "").trim().split(/\s+/);
      let may = true;
      try {
        may = can(what as May, table || undefined, el.getAttribute(RECORD) || undefined);
      } catch {
        // A mark that cannot be read hides nothing.
      }
      if (el.hasAttribute(OFF) === may) el.toggleAttribute(OFF, !may);
    }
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
