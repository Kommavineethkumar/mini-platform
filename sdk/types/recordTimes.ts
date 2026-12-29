// The times in a shared record of a made app, for a team in more than one time zone (docs/design/builder-team-data.md "Times").
//
// A field holds a time the way its writer's clock showed it: "2026-03-31T10:00", with no zone. Read as it stands, half past two in India
// is half past two in London too. So a shared record also says, beside each such field, which moment that was: `~at:<field>` holds
// "2026-03-31T10:00+05:30". Whoever reads it gets the same moment on their own clock. The field itself stays what it always was, so a
// Mini from before this shows what it showed. When such a Mini changes the field, the words beside it no longer match it and count for nothing.
//
// Pure and without a DOM. `timesHere` is also put into made apps as text (`toString()`), so it uses nothing from outside itself.

type Values = Record<string, unknown>;

/** A shared record on this person's clock, without what stood beside its times. The same object when there is nothing to change. */
export function timesHere(value: Values): Values {
  let out = value;
  for (const key of Object.keys(value)) {
    if (!key.startsWith("~at:")) continue;
    if (out === value) out = { ...value };
    delete out[key];
    const name = key.slice(4), at = value[key], text = value[name];
    if (typeof at !== "string" || typeof text !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d[+-]\d\d:\d\d$/.test(at) || at.slice(0, 16) !== text) continue;
    const d = new Date(at), two = (n: number) => String(n).padStart(2, "0");
    if (!Number.isNaN(+d)) out[name] = `${String(d.getFullYear()).padStart(4, "0")}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
  }
  return out;
}

/** The times of a shared record that were written on a clock that shows something else than this one, each as its writer had it: "2026-03-31T10:00+05:30". Null when there are none. */
export function writtenElsewhere(value: Values): Record<string, string> | null {
  const here = timesHere(value), out = Object.keys(here).flatMap((name) => (here[name] === value[name] ? [] : [[name, String(value[`~at:${name}`])] as const]));
  return out.length ? Object.fromEntries(out) : null;
}

/** A time of this device's clock with its zone, as it was or will be on that day. Undefined for what is no time here: also the hour a clock leaves out in spring. */
function withZone(text: string): string | undefined {
  const d = new Date(text);
  if (Number.isNaN(+d) || d.getHours() !== Number(text.slice(11, 13)) || d.getMinutes() !== Number(text.slice(14, 16)) || d.getDate() !== Number(text.slice(8, 10))) return undefined;
  const off = -d.getTimezoneOffset(), all = Math.abs(off), two = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return Number.isInteger(all) ? `${text}${off < 0 ? "-" : "+"}${two(all / 60)}:${two(all % 60)}` : undefined;
}

/** A field as it is kept: the writer's words, and what stands beside them, also when that belongs to words from before. */
interface Kept { text: unknown; at?: unknown }
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/, MOST = 6;

/**
 * Both ways, for the records of one table. It remembers how what it showed was kept: a time that nobody changed goes back exactly as it
 * came, whoever wrote it, so a save never looks like a change to it. That goes for what a Mini from before this left beside a time it
 * changed or emptied too: the Portal compares, and would otherwise take every later change of that time for a clash.
 */
export function recordTimes() {
  const seen = new Map<string, Map<string, Map<unknown, Kept>>>(), made = new WeakMap<Values, Values>();
  return {
    here(id: string, value: Values): Values {
      const before = made.get(value);
      if (before) return before;
      const out = timesHere(value);
      for (const name of new Set(Object.keys(value).map((k) => (k.startsWith("~at:") ? k.slice(4) : k)))) {
        const shown = out[name], beside = `~at:${name}` in value;
        if (!beside && (typeof shown !== "string" || !TIME.test(shown))) continue;
        const fields = seen.get(id) ?? new Map<string, Map<unknown, Kept>>(), all = fields.get(name) ?? new Map<unknown, Kept>();
        // Again at the end, so that what was seen last is kept longest.
        all.delete(shown);
        all.set(shown, { text: value[name], ...(beside ? { at: value[`~at:${name}`] } : {}) });
        if (all.size > MOST) all.delete(all.keys().next().value);
        seen.set(id, fields.set(name, all));
      }
      made.set(value, out);
      return out;
    },
    sent(id: string, value: Values): Values {
      const out = { ...value }, fields = seen.get(id);
      for (const name of new Set([...Object.keys(value), ...(fields?.keys() ?? [])])) {
        const shown = value[name], was = fields?.get(name)?.get(shown);
        if (!was && (typeof shown !== "string" || !TIME.test(shown))) continue;
        const kept: Kept = was ?? { text: shown, at: withZone(shown as string) };
        if (name in value) out[name] = kept.text;
        if (kept.at !== undefined) out[`~at:${name}`] = kept.at;
      }
      return out;
    },
  };
}
export type RecordTimes = ReturnType<typeof recordTimes>;
