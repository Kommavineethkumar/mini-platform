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

/** A time of this device's clock with its zone, as it was or will be on that day. Undefined for what is no time here: also the hour a clock leaves out in spring. */
function withZone(text: string): string | undefined {
  const d = new Date(text);
  if (Number.isNaN(+d) || d.getHours() !== Number(text.slice(11, 13)) || d.getMinutes() !== Number(text.slice(14, 16)) || d.getDate() !== Number(text.slice(8, 10))) return undefined;
  const off = -d.getTimezoneOffset(), all = Math.abs(off), two = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return Number.isInteger(all) ? `${text}${off < 0 ? "-" : "+"}${two(all / 60)}:${two(all % 60)}` : undefined;
}

/** A field as it is kept: the writer's words, and which moment they are when that is known. */
interface Kept { text: string; at?: string }
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/, MOST = 6;

/**
 * Both ways, for the records of one table. It remembers how the times it showed were kept: one that nobody changed goes back exactly as it
 * came, whoever wrote it, so a save never looks like a change to it.
 */
export function recordTimes() {
  const seen = new Map<string, Map<string, Kept>>(), made = new WeakMap<Values, Values>();
  return {
    here(id: string, value: Values): Values {
      const before = made.get(value);
      if (before) return before;
      const out = timesHere(value);
      for (const [name, shown] of Object.entries(out)) {
        if (typeof shown !== "string" || !TIME.test(shown)) continue;
        const k = `${id}/${name}`, all = seen.get(k) ?? new Map<string, Kept>(), text = value[name] as string, at = value[`~at:${name}`];
        // Again at the end, so that what was seen last is kept longest.
        all.delete(shown);
        all.set(shown, { text, ...(typeof at === "string" && at.slice(0, 16) === text ? { at } : {}) });
        if (all.size > MOST) all.delete(all.keys().next().value as string);
        seen.set(k, all);
      }
      made.set(value, out);
      return out;
    },
    sent(id: string, value: Values): Values {
      let out = value;
      for (const [name, shown] of Object.entries(value)) {
        if (typeof shown !== "string" || !TIME.test(shown)) continue;
        const was = seen.get(`${id}/${name}`)?.get(shown), kept: Kept = was ?? { text: shown, at: withZone(shown) };
        if (out === value) out = { ...value };
        out[name] = kept.text;
        if (kept.at) out[`~at:${name}`] = kept.at;
      }
      return out;
    },
  };
}
export type RecordTimes = ReturnType<typeof recordTimes>;
