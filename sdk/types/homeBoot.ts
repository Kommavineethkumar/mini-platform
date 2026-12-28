// The part of region.ts that runs in every page before anything else does. In a file of its own with no import, because the two
// builds (sdk/js/src/vite.ts, tools/build-esbuild.mjs) read it straight from Node to put its text in an app's boot script.

/** What a page needs of it. */
export interface Home {
  /** ISO 3166, like `IN`. */
  country: string;
  /** Dates and times: English words, the country's order and clock. */
  dates: string;
  /** Numbers and amounts: the country's marks and groups. */
  numbers: string;
  /** The first day of the week, and the days off: 1 for Monday to 7 for Sunday. */
  first: number;
  off: number[];
}

/**
 * Makes `home` what this page writes with where it names no locale. Called again it only changes the home. It stands by itself,
 * naming nothing outside it: an app's boot script (sdk/js/src/vite.ts, tools/build-esbuild.mjs) carries its text.
 */
export function installHome(win: any, home: Home): void {
  const again = win.miniHome !== undefined;
  win.miniHome = home;
  if (again) return;
  const unsaid = (l: unknown) => l === undefined || (Array.isArray(l) && l.length === 0);
  const dates = () => win.miniHome.dates;
  // An amount in short words ("1.2 million", "3 euros", "5 hours") is words again, and those are English.
  const numbers = (o: any) => (o && (o.notation === "compact" || o.style === "unit" || o.currencyDisplay === "name") ? dates() : win.miniHome.numbers);
  const following = (made: any, tag: (o: any) => string) => new Proxy(made, {
    construct: (t, [l, o], target) => Reflect.construct(t, [unsaid(l) ? tag(o) : l, o], target),
    apply: (t, self, [l, o]) => Reflect.apply(t, self, [unsaid(l) ? tag(o) : l, o]),
  });
  const dateFormat = win.Intl.DateTimeFormat, numberFormat = win.Intl.NumberFormat;
  win.Intl.DateTimeFormat = following(dateFormat, dates);
  win.Intl.NumberFormat = following(numberFormat, numbers);
  // The engine makes a whole formatter for each `toLocale…` call, which a list with a date on every row pays for row by row. So one is
  // kept for each way of writing: for a minute, because it holds the time zone the computer had when it was made.
  const kept = new Map<string, any>();
  let since = 0;
  const formatter = (make: any, name: string, l: string, o: any) => {
    const now = Date.now(), key = name + l + JSON.stringify(o);
    if (Math.abs(now - since) > 60_000 || kept.size > 60) { kept.clear(); since = now; }
    let f = kept.get(key);
    if (!f) { f = new make(l, o); kept.set(key, f); }
    return f;
  };
  const day = ["year", "month", "day"], time = ["hour", "minute", "second"];
  // `own` adds the fields in `adds` where the options name none of `asks`. Those calls, and any with a ready-made style, are left to it.
  const late = (proto: any, name: string, tag: (o: any) => string, make: any, value: (of: any) => number, asks?: string[], adds: string[] = []) => {
    const own = proto[name], plain: any = asks && Object.fromEntries(adds.map((k) => [k, "numeric"]));
    Object.defineProperty(proto, name, { configurable: true, writable: true, enumerable: false, value: { [name](this: unknown, l?: unknown, o?: any) {
      const to = unsaid(l) ? tag(o) : l, how = o === undefined ? plain : o;
      if (typeof to === "string" && how !== null && (!asks || (typeof how === "object" && !how.dateStyle && !how.timeStyle && asks.some((k) => how[k] !== undefined)))) {
        const of = value(this);
        if (!asks || Number.isFinite(of)) return formatter(make, name, to, how).format(of);
      }
      return own.call(this, to, o);
    } }[name] });
  };
  const at = win.Date.prototype.getTime, amount = win.Number.prototype.valueOf;
  const asDay = ["weekday", ...day], asTime = ["dayPeriod", ...time, "fractionalSecondDigits"];
  for (const [name, asks, adds] of [["toLocaleString", [...asDay, ...asTime], [...day, ...time]], ["toLocaleDateString", asDay, day], ["toLocaleTimeString", asTime, time]] as const)
    late(win.Date.prototype, name, dates, dateFormat, (of) => at.call(of), [...asks], [...adds]);
  late(win.Number.prototype, "toLocaleString", numbers, numberFormat, (of) => amount.call(of));
}
