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
  win.Intl.DateTimeFormat = following(win.Intl.DateTimeFormat, dates);
  win.Intl.NumberFormat = following(win.Intl.NumberFormat, numbers);
  const late = (proto: any, name: string, tag: (o: any) => string) => {
    const own = proto[name];
    Object.defineProperty(proto, name, { configurable: true, writable: true, enumerable: false, value: { [name](this: unknown, l?: unknown, o?: unknown) { return own.call(this, unsaid(l) ? tag(o) : l, o); } }[name] });
  };
  for (const name of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]) late(win.Date.prototype, name, dates);
  late(win.Number.prototype, "toLocaleString", numbers);
}
