// "Only when": the one condition a routine that waits for something can have, for what the event itself says: the site of the
// page, its folder, the words in a name. Checked in Recipes before anything starts, so a routine for one site is
// not started, counted or shown for another. Pure: no imports but types.

type How = "site" | "same" | "has";
export interface EventOnly { field: string; value: string }

/** One way to narrow an event. `say` goes after its words: "a page is bookmarked" + " on example.com". */
export interface Condition {
  /** What is kept: the payload's key and how it is compared. */
  id: string;
  key: string;
  how: How;
  label: string;
  name: string;
  placeholder: string;
  say: (v: string) => string;
}

const condition = (key: string, how: How, c: Omit<Condition, "id" | "key" | "how">): Condition => ({ id: `${key}:${how}`, key, how, ...c });
const TITLE = condition("title", "has", { label: "Its name contains…", name: "Words in the name", placeholder: "invoice", say: (v) => ` with “${v}” in its name` });
const PAGE_TITLE: Condition = { ...TITLE, label: "Its title contains…", name: "Words in the title", say: (v) => ` with “${v}” in its title` };
const SITE = condition("url", "site", { label: "The site is…", name: "Site", placeholder: "example.com", say: (v) => ` on ${v}` });

const CONDITIONS: Readonly<Record<string, readonly Condition[]>> = {
  "browser.bookmarked": [SITE, condition("folder", "same", { label: "The folder is…", name: "Bookmark folder", placeholder: "Travel", say: (v) => ` in the folder ${v}` }), PAGE_TITLE],
  "browser.readlater.saved": [SITE, PAGE_TITLE],
  "platform.item.handed": [condition("from", "has", { label: "It comes from…", name: "Teammate", placeholder: "Sam", say: (v) => `, from “${v}”` }), TITLE],
  "focus.session.ended": [TITLE],
  "schedule.event.starting": [TITLE],
  "teamboard.task.assigned": [TITLE],
  "teamboard.task.done": [TITLE],
  "teamboard.task.moved": [condition("column", "same", { label: "The column is…", name: "Column", placeholder: "Review", say: (v) => `: ${v}` }), TITLE],
};

export const conditionsOf = (event: string | undefined): readonly Condition[] => (event && Object.hasOwn(CONDITIONS, event) ? CONDITIONS[event] ?? [] : []);
export const conditionOf = (event: string | undefined, id: unknown): Condition | undefined => conditionsOf(event).find((c) => c.id === id);

const oneLine = (v: string, max: number): string => v.replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();

/** A site's name from what was typed or sent: an address gives its site, without `www.`. "" when it is neither. */
export function siteName(text: string): string {
  const s = (text.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, "").split(/[/?#\\]/)[0] ?? "").replace(/^.*@/, "").replace(/:\d+$/, "").replace(/^(\*\.|www\.)+/, "").replace(/\.$/, "");
  return /^[^\s.]+(\.[^\s.]+)*$/.test(s) ? s.slice(0, 253) : "";
}

/** The value as it is kept and said, or "" when it says nothing. */
export function cleanValue(c: Condition, typed: unknown): string {
  const text = typeof typed === "string" ? typed : "";
  if (c.how === "site") return siteName(text);
  return oneLine(text, 200);
}

/** The condition as it is kept, or undefined when there is none, or none this event has. */
export function onlyFor(event: string | undefined, raw: unknown): EventOnly | undefined {
  const o = (typeof raw === "object" && raw !== null ? raw : {}) as Partial<EventOnly>;
  const c = conditionOf(event, o.field), value = c && cleanValue(c, o.value);
  return c && value ? { field: c.id, value } : undefined;
}
/** Why a condition that was chosen can't be kept, for the person, or null. */
export function onlyProblem(event: string | undefined, field: string, typed: string): string | null {
  const c = conditionOf(event, field);
  if (!field || (c && cleanValue(c, typed))) return null;
  return !c ? "Choose again when it should run." : c.how === "site" ? "Type the site, like example.com." : `Fill in “${c.name}”, or choose every time.`;
}
/** " on example.com", or "" with no condition. */
export function onlyWords(event: string | undefined, only: unknown): string {
  const kept = onlyFor(event, only);
  return kept ? conditionOf(event, kept.field)?.say(kept.value.length > 60 ? `${kept.value.slice(0, 59)}…` : kept.value) ?? "" : "";
}

const fold = (s: string) => s.normalize("NFC").toLocaleLowerCase();
/** Does what happened fit? One that is there and can't be read never means every time. */
export function fitsOnly(event: string, only: unknown, payload: Readonly<Record<string, unknown>>): boolean {
  if (only === undefined || only === null) return true;
  const kept = onlyFor(event, only), c = kept && conditionOf(event, kept.field);
  if (!kept || !c) return false;
  const raw = Object.hasOwn(payload, c.key) ? payload[c.key] : undefined;
  const got = typeof raw === "string" ? raw : "";
  switch (c.how) {
    case "site": { const site = siteName(got); return site === kept.value || site.endsWith(`.${kept.value}`); }
    case "same": return fold(got.trim()) === fold(kept.value);
    case "has": return fold(got).includes(fold(kept.value));
  }
}
