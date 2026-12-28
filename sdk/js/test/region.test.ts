import { afterEach, describe, expect, it, vi } from "vitest";
import { guessCountry, guessCurrency } from "@mini/types/currencies";
import { type Home, installHome } from "@mini/types/homeBoot";
import { exampleAmount, homeCurrency, homeDates, homeNumbers, homeOf, homeWeek, parseRegion } from "@mini/types/region";
import { BOOT_SCRIPT } from "../src/vite";

const at = new Date(2026, 2, 5, 15, 4);
const writes = (h: Home) => [
  at.toLocaleDateString(h.dates, { weekday: "short", day: "numeric", month: "short" }).replace(",", ""), at.toLocaleDateString(h.dates).replace(/-/g, "/"),
  at.toLocaleTimeString(h.dates, { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " "), (1234567.5).toLocaleString(h.numbers), h.first,
];
/** A page of its own: `installHome` changes the `Intl` it is given, and these tests go on. */
const page = () => {
  class D extends Date {} class N extends Number {}
  return { Intl: Object.create(Intl) as typeof Intl, Date: D, Number: N } as any;
};
afterEach(() => { delete (globalThis as { miniHome?: Home }).miniHome; });

describe("where the person is", () => {
  it("writes English words in the country's own order, clock, marks and week", () => {
    expect(writes(homeOf({ country: "IN" }))).toEqual(["Thu 5 Mar", "5/3/2026", "3:04 pm", "12,34,567.5", 7]);
    expect(writes(homeOf({ country: "DE" }))).toEqual(["Thu 5 Mar", "05/03/2026", "15:04", "1.234.567,5", 1]);
    expect(writes(homeOf({ country: "BR" }))).toEqual(["Thu 5 Mar", "05/03/2026", "15:04", "1.234.567,5", 7]);
    expect(writes(homeOf({ country: "JP" }))).toEqual(["Thu Mar 5", "2026/03/05", "15:04", "1,234,567.5", 7]);
    expect(writes(homeOf({ country: "US" }))).toEqual(["Thu Mar 5", "3/5/2026", "3:04 PM", "1,234,567.5", 7]);
  });
  it("lets a chosen clock and first day win over the country's", () => {
    const h = homeOf({ country: "IN", clock: 24, week: 1 });
    expect(writes(h)).toEqual(["Thu 5 Mar", "5/3/2026", "15:04", "12,34,567.5", 1]);
    expect(at.toLocaleTimeString(homeOf({ country: "DE", clock: 12 }).dates, { hour: "numeric" }).replace(/\s/g, " ").toLowerCase()).toBe("3 pm");
  });
  it("takes the time zone's country only where the language is a computer's default", () => {
    expect([guessCountry(["en-US"], "Asia/Kolkata"), guessCountry(["en-GB"], "Europe/Berlin"), guessCountry(["de-AT"], "Asia/Tokyo"), guessCountry(["en-US"], "America/New_York"), guessCountry(["en"], "UTC")])
      .toEqual(["IN", "DE", "AT", "US", undefined]);
    expect([guessCurrency(["en-US"], "Asia/Kolkata"), guessCurrency(["en"], undefined)]).toEqual(["INR", "USD"]);
  });
  it("reads only a kept choice that is one", () => {
    expect(parseRegion({ country: "IN", clock: 24, week: 7, more: 1 })).toEqual({ country: "IN", clock: 24, week: 7 });
    expect(parseRegion({ country: "DE", clock: 13, week: 3 })).toEqual({ country: "DE" });
    expect([parseRegion("IN"), parseRegion({ country: "India" }), parseRegion(null)]).toEqual([null, null, null]);
  });
  it("gives an app its week, its first currency and an example of the right size", () => {
    (globalThis as { miniHome?: Home }).miniHome = homeOf({ country: "IN", week: 1 });
    expect([homeWeek().first, homeWeek("en-US").first, homeCurrency(), exampleAmount("INR"), exampleAmount("JPY")]).toEqual([1, 7, "INR", "600", "1200"]);
    (globalThis as { miniHome?: Home }).miniHome = homeOf({ country: "DE" });
    expect([homeCurrency(), exampleAmount("EUR"), exampleAmount("KWD")]).toEqual(["EUR", "12,50", "12,500"]);
  });
});

describe("a computer with no language set", () => {
  const was = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const says = (language: string | undefined) => Object.defineProperty(globalThis, "navigator", { configurable: true, value: { language, languages: [language] } });
  afterEach(() => { if (was) Object.defineProperty(globalThis, "navigator", was); else delete (globalThis as { navigator?: unknown }).navigator; });

  it("names no language where the engine says C, so dates and numbers are still written", () => {
    for (const language of ["C", "", undefined]) {
      says(language);
      expect([homeDates(), homeNumbers()]).toEqual([undefined, undefined]);
      expect(() => at.toLocaleDateString(homeDates(), { month: "short" })).not.toThrow();
      expect(homeWeek().first).toBe(1);
      expect(exampleAmount("EUR")).toMatch(/^12.50$/);
    }
    says("en-US");
    expect([homeDates(), homeNumbers(), homeWeek().first]).toEqual(["en-US", "en-US", 7]);
  });
});

describe("a page that has a home", () => {
  it("writes by it where no locale is named, and as asked where one is", () => {
    const win = page();
    installHome(win, homeOf({ country: "DE" }));
    const time = new win.Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
    expect([time.format(at), win.Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit" }).format(at), time instanceof win.Intl.DateTimeFormat]).toEqual(["15:04", "15:04", true]);
    expect(new win.Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true }).format(at).replace(/\s/g, " ")).toBe("3:04 PM");
    expect([new win.Intl.NumberFormat().format(1234.5), new win.Intl.NumberFormat("en-US").format(1234.5)]).toEqual(["1.234,5", "1,234.5"]);
    expect([new win.Date(at).toLocaleDateString(), new win.Date(at).toLocaleDateString("en-US"), new win.Number(1234.5).toLocaleString()]).toEqual(["05/03/2026", "3/5/2026", "1.234,5"]);
    expect(new win.Intl.NumberFormat(undefined, { notation: "compact", compactDisplay: "long" }).format(2_000_000)).toBe("2 million");
  });
  it("follows a home that changes, also in a formatter's later use", () => {
    const win = page();
    installHome(win, homeOf({ country: "DE" }));
    installHome(win, homeOf({ country: "US" }));
    expect([new win.Intl.NumberFormat().format(1234.5), new win.Date(at).toLocaleDateString()]).toEqual(["1,234.5", "3/5/2026"]);
  });
  it("writes each value as the engine itself does, a kept formatter or not", () => {
    const win = page(), days = [0, 86_400_000 * 200.6, at.getTime(), -5e12, Number.NaN];
    installHome(win, homeOf({ country: "IN" }));
    const zone = { timeZone: "America/New_York" };
    const asked = [undefined, {}, zone, { month: "short", day: "numeric", ...zone }, { weekday: "long" }, { hour: "numeric", minute: "2-digit", hour12: true }, { month: "short", hour: "2-digit" }, { dayPeriod: "long" },
      { fractionalSecondDigits: 2 }, { timeZoneName: "short" }, { era: "short" }, { dateStyle: "medium" }, { timeStyle: "short" }, { dateStyle: "short", timeStyle: "short" }, { month: undefined }, { month: "short", dateStyle: "short" }, null] as any[];
    const says = (f: () => string) => { try { return f(); } catch (e) { return (e as Error).name; } };
    for (const name of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"] as const) for (const o of asked) for (const l of ["en-IN", "de-DE", "ja-JP-u-ca-japanese", ["fr", "en"], new Intl.Locale("en-GB")] as any[]) for (const d of [...days, ...days])
      expect(says(() => new win.Date(d)[name](l, o)), `${name} ${String(l)} ${JSON.stringify(o)} ${d}`).toBe(says(() => new Date(d)[name](l, o)));
    const sums = [undefined, {}, { style: "currency", currency: "INR" }, { style: "percent" }, { maximumFractionDigits: 1 }, { notation: "compact" }, { style: "currency" }, null] as any[];
    for (const o of sums) for (const l of ["en-IN", "de-DE", ["fr"]] as any[]) for (const n of [0, 1234567.891, -0, Number.NaN, Number.POSITIVE_INFINITY, 0])
      expect(says(() => new win.Number(n).toLocaleString(l, o))).toBe(says(() => n.toLocaleString(l, o)));
    expect([says(() => win.Date.prototype.toLocaleDateString.call({})), says(() => win.Number.prototype.toLocaleString.call("1"))]).toEqual(["TypeError", "TypeError"]);
  });
  it("makes one formatter for a list of the same dates or amounts, and a new one after a minute", () => {
    const win = page(), made = { dates: 0, numbers: 0 };
    win.Intl.DateTimeFormat = class extends Intl.DateTimeFormat { constructor(l?: any, o?: any) { super(l, o); made.dates++; } };
    win.Intl.NumberFormat = class extends Intl.NumberFormat { constructor(l?: any, o?: any) { super(l, o); made.numbers++; } };
    installHome(win, homeOf({ country: "DE" }));
    vi.useFakeTimers({ toFake: ["Date"], now: at });
    try {
      const list = () => { for (let i = 0; i < 50; i++) { new win.Date(i * 9e7).toLocaleDateString([], { month: "short", day: "numeric" }); new win.Number(i).toLocaleString(); } };
      list();
      expect(made).toEqual({ dates: 1, numbers: 1 });
      vi.setSystemTime(at.getTime() + 61_000);
      list();
      expect(made).toEqual({ dates: 2, numbers: 2 });
    } finally { vi.useRealTimers(); }
  });
  it("is set by the boot script from the frame's address, and left alone without one or with junk", () => {
    const boot = (h: unknown) => {
      const win = page(), root = { classList: { add() {} }, style: { setProperty() {} } };
      new Function("location", "document", "window", "Intl", BOOT_SCRIPT)({ search: `?mb=${encodeURIComponent(JSON.stringify({ d: 0, t: null, h }))}` }, { documentElement: root }, win, win.Intl);
      return [win.miniHome?.country, new win.Intl.NumberFormat().format(1234.5)];
    };
    expect(boot(homeOf({ country: "DE" }))).toEqual(["DE", "1.234,5"]);
    expect([boot(undefined)[0], boot({ country: "DE", dates: "not a locale!", numbers: "de" })[0]]).toEqual([undefined, undefined]);
  });
});
