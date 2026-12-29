// Days in a made app's own code, the same for everybody (docs/design/builder-team-data.md "Times").
//
// A day is kept as "2026-03-31". JavaScript reads `new Date("2026-03-31")` as midnight in London, so whoever is west of it sees the 30th,
// and `new Date().toISOString().slice(0, 10)` says yesterday in India until 5:30 and tomorrow in America in the evening. Both are what
// people, and models, write. So the app's script gets a `Date` of its own, which only its own code sees:
//
// - one made from a day alone is that day wherever it is read. Its getters and its words say the day; what it holds stays as it was;
// - the day (or the minute) cut from `toISOString()` is the one on the clock of whoever has the app open.
//
// Everything else is the engine's Date. An app that does its own sums with `getTimezoneOffset` has seen to its own days, and they come
// out as they did. Pure. `bootDays` is serialised with `toString()`: it may not reference anything outside its body.

/** The name an app's script finds its `Date` under (`ownDate`). */
const OWN = "__mbDate";

const CUT = /\.\s*toISOString\(\)(?=\s*(?:\.\s*(?:slice|substring|substr)\(\s*0\s*,\s*(10|16)\s*\)|\.\s*(?:slice|substring)\(\s*11\s*,\s*16\s*\)|\.\s*split\(\s*(["'`])T\2\s*\)\s*(\[\s*0\s*\]|\.\s*(?:at\(\s*0\s*\)|shift\(\)))))/g;
/** What says that a script minds the hours between the clocks itself: its own cuts from `toISOString()` are left as they are. */
const MINDS = /getTimezoneOffset|setUTCHours\(\s*(?!0\b)|T1\d:00(?::00)?(?:\.000)?Z/;
/** A cut that is written back as a time in London ("…T10:30" + ":00Z"). */
const LONDON = /^[^)]*\)\s*(?:\+\s*["'`]|\})(?::\d\d(?:\.\d+)?)?Z/;

/**
 * An app's script, a job's or a tool's, with the day it cuts from a time asked of its own `Date`. `toISOString(10)` is what any other
 * Date reads as `toISOString()`, so nothing changes where the value isn't one of these. No line moves.
 */
export function ownDays(script: string): string {
  if (!script.includes("toISOString") || MINDS.test(script)) return script;
  return script.replace(CUT, (all, to: string | undefined, _quote, first: string | undefined, at: number) => {
    const day = to === "10" || first !== undefined;
    return !day && LONDON.test(script.slice(at + all.length)) ? all : `${all.slice(0, -1)}${day ? 10 : 16})`;
  });
}

/** `code`, an expression that is a function, seeing the app's own `Date`. An app that never names it is left alone. */
export const ownDate = (script: string): readonly [string, string] =>
  /(?<![\w$.])Date(?![\w$])/.test(script) ? ["(Date=>", `)(globalThis.${OWN}||globalThis.Date)`] : ["", ""];

/** What puts that `Date` in the page, or in the worker, for a page or a script that asks for it. "" for any other. */
export function daysSource(source: string, team: boolean, where = "window"): string {
  if (!/(?<![\w$.])Date(?![\w$])/.test(source)) return "";
  return `(${bootDays.toString()})(${where},${!source.includes("getTimezoneOffset")},${team});`;
}

// biome-ignore-start lint/suspicious/noExplicitAny: the page's own window, and a Date whose methods are named in a loop
/**
 * Makes `__mbDate`. `close`: west of London a day alone also counts, in sums and when it is compared, from midnight on the person's own
 * clock, so what is due today isn't late there from the morning on. East of it, it has always come out after that midnight.
 * `team`: the app's records are for several people. Only then is a person's own midnight cut to its own day: east of London it has
 * always come out as the day before, and what one person marked under that day in an app of their own has to stay where it is.
 */
export function bootDays(win: any, close: boolean, team: boolean): void {
  const Plain: DateConstructor = win.Date ?? Date, plain = Plain.prototype as any, days = new WeakSet<object>(), DAY = 864e5, set = Object.defineProperty;
  const at = (d: Date): number => plain.getTime.call(d);
  const isDay = (d: any): d is Date => days.has(d) && at(d) % DAY === 0;
  /** Midnight of that day where the person is: what its words are made from. */
  const here = (d: Date): Date => {
    const h = new Plain(2000, plain.getUTCMonth.call(d), plain.getUTCDate.call(d));
    h.setFullYear(plain.getUTCFullYear.call(d), plain.getUTCMonth.call(d), plain.getUTCDate.call(d));
    return h;
  };
  const west = (): number => (close ? Math.max(0, new Plain().getTimezoneOffset()) * 6e4 : 0);

  const Own: any = function (this: unknown, ...a: any[]) {
    if (!new.target) return (Plain as any)();
    const d = Reflect.construct(Plain, a, new.target), one = a.length === 1 ? a[0] : undefined;
    if (typeof one === "string" ? /^\s*\d{4}-\d\d-\d\d\s*$/.test(one) : isDay(one)) days.add(d);
    return d;
  };
  Object.setPrototypeOf(Own, Plain);
  set(Own, "name", { value: "Date" });
  set(Own, Symbol.hasInstance, { value: (d: unknown) => d instanceof Plain });
  Own.prototype = Object.create(plain, { constructor: { value: Own, writable: true, configurable: true } });
  const add = (name: string | symbol, value: (this: any, ...a: any[]) => unknown) => set(Own.prototype, name, { value, writable: true, configurable: true });

  for (const part of ["FullYear", "Month", "Date", "Day", "Hours", "Minutes", "Seconds", "Milliseconds"]) {
    add(`get${part}`, function () { return plain[`get${isDay(this) ? "UTC" : ""}${part}`].call(this); });
    if (part === "Day") continue;
    const time = /s$/.test(part);
    add(`set${part}`, function (...a) {
      if (!isDay(this)) return plain[`set${part}`].apply(this, a);
      if (!time) { plain[`setUTC${part}`].apply(this, a); return this.getTime(); }
      // An hour makes it a moment, on this person's clock. Moving it by the hours between the clocks is how some put a day right: it is right already.
      const off = plain.getTimezoneOffset.call(this), by = part === "Hours" ? a[0] * 60 : part === "Minutes" ? a[0] : 0;
      if (by !== 0 && by === -off) return this.getTime();
      days.delete(this);
      plain.setTime.call(this, at(here(this)));
      return by !== 0 && by === off ? at(this) : plain[`set${part}`].apply(this, a);
    });
  }
  const sum = function (this: any) { return at(this) + (isDay(this) ? west() : 0); };
  add("getTime", sum);
  add("valueOf", sum);
  add("setTime", function (ms) { days.delete(this); return plain.setTime.call(this, ms); });
  for (const name of ["toString", "toDateString", "toTimeString", "toLocaleString", "toLocaleDateString", "toLocaleTimeString"])
    add(name, function (l, o) { return plain[name].call(isDay(this) && !o?.timeZone ? here(this) : this, l, o); });
  const two = (n: number) => String(n).padStart(2, "0");
  add("toISOString", function (to) {
    const said = plain.toISOString.call(this), ms = at(this);
    if ((to !== 10 && to !== 16) || isDay(this)) return said;
    // Midnight in London is a day that was worked out (`Date.UTC`, a day and so many more), as is that much later in the west.
    if (to === 10 && (ms % DAY === 0 || ms % DAY === west())) return said;
    if (!team && to === 10 && new Plain(ms).setHours(0, 0, 0, 0) === ms) return said;
    const year = plain.getFullYear.call(this);
    return year < 1000 || year > 9999 ? said : `${year}-${two(plain.getMonth.call(this) + 1)}-${two(plain.getDate.call(this))}T${two(plain.getHours.call(this))}:${two(plain.getMinutes.call(this))}`;
  });

  // A formatter reads what a Date holds, so it is handed the day where the person is, unless it was told a time zone.
  const F = win.Intl?.DateTimeFormat?.prototype, get = F && Object.getOwnPropertyDescriptor(F, "format");
  if (get?.get) {
    const home = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    const read = (f: Intl.DateTimeFormat, d: any) => (isDay(d) && f.resolvedOptions().timeZone === home ? here(d) : d);
    set(F, "format", { configurable: true, get(this: Intl.DateTimeFormat) { const say = get.get?.call(this); return (d?: any) => say(read(this, d)); } });
    for (const name of ["formatToParts", "formatRange", "formatRangeToParts"]) {
      const own = F[name];
      if (own) set(F, name, { configurable: true, writable: true, value(this: Intl.DateTimeFormat, ...d: any[]) { return own.apply(this, d.map((v) => read(this, v))); } });
    }
  }
  win.__mbDate = Own;
}
// biome-ignore-end lint/suspicious/noExplicitAny: up to here
