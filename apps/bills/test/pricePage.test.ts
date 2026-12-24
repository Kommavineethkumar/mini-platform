import { describe, expect, it } from "vitest";
import { answered, choose, chooseNone, type Costs, looked, pageAddress, pageOut, type PlanPrice, priceKey, type PricePage, readPage, readPrice, siteOf } from "../src/pricePage";

const DAY = "2026-12-24", NEXT = "2026-12-25";
const plan = (name: string, amount: number, x: Partial<PlanPrice> = {}): PlanPrice => ({ plan: name, amount, currency: "EUR", every: 1, unit: "month", ...x });
const MONTHLY: Costs = { amount: 999, currency: "EUR", every: 1, unit: "month" };
const URL_ = "https://music.example/pricing", page: PricePage = { url: URL_ };
const look = (p: PricePage, prices: PlanPrice[], day = DAY, costs = MONTHLY) => looked(p, { prices }, costs, day);
const linked = look(page, [plan("Solo", 999), plan("Family", 1599)]);
/** The price after two looks that found the same. */
const twice = (prices: PlanPrice[], from = linked) => look(look(from, prices, NEXT), prices, "2026-12-26");
const state = (p: PricePage, costs = MONTHLY) => pageOut(p, costs).state;

describe("the address of a price page", () => {
  const url = (s: string) => { const r = pageAddress(s); return "url" in r ? r.url : r.help; };
  it("takes what people paste, without what follows them around", () => {
    expect(url(" music.example/pricing ")).toBe(URL_);
    expect(url("https://Music.Example/pricing?utm_source=mail&country=de&gclid=1#plans")).toBe(`${URL_}?country=de`);
    expect(siteOf("https://www.music.example/pricing?country=de")).toBe("music.example");
  });
  it("refuses what is not a public page", () => {
    for (const s of ["http://music.example", "ftp://music.example/x", "javascript:alert(1)", "file:///etc/passwd", "https://localhost/x", "https://router.local", "https://192.168.1.1/", "https://2130706433/", "https://0x7f.1/", "https://[::1]/", "https://intranet/prices", "https://music.example:8443/"]) expect(url(s), s).not.toMatch(/^https/);
  });
  it("refuses one with a sign-in in it, and never repeats it", () => {
    for (const s of ["https://me:pw@music.example/", "https://music.example/account?session_id=abc", "https://music.example/?access_token=abc", "https://music.example/?email=me%40x.example"]) expect(url(s), s).toContain("signed-in page");
  });
});

describe("the first look", () => {
  it("knows the person's plan when exactly one price is what the bill costs", () => {
    expect(linked.mine).toEqual(plan("Solo", 999));
    expect(state(linked)).toBe("same");
  });
  it("asks when two plans cost that, or none does", () => {
    const two = look(page, [plan("Solo", 999), plan("Student", 999)]), none = look(page, [plan("Family", 1599), plan("Yearly", 9999, { unit: "year" })]);
    expect([state(two), state(none)]).toEqual(["choose", "choose"]);
    const chosen = choose(none, priceKey(plan("Family", 1599)));
    expect(chosen?.mine).toEqual(plan("Family", 1599));
    expect(chosen).not.toHaveProperty("choices");
    expect(choose(none, "something else")).toBeNull();
    expect(state(look(chooseNone(none), [plan("Solo", 999)]))).toBe("none");
  });
  it("does not take a yearly price, another currency or an offer for the first months as the person's", () => {
    expect(look(page, [plan("Solo", 999, { unit: "year" })]).mine).toBeUndefined();
    expect(look(page, [plan("Solo", 999, { currency: "USD" })]).mine).toBeUndefined();
    const offer = look(page, [plan("Solo", 999, { intro: true }), plan("Solo", 1299)]);
    expect(offer.mine).toBeUndefined();
    expect(offer.choices?.map((c) => c.amount)).toEqual([1299]);
  });
  it("puts the prices that could be the person's first, and says when there are none", () => {
    expect(look(page, [plan("Yearly", 9900, { unit: "year" }), plan("Dollar", 1099, { currency: "USD" }), plan("Family", 1599)]).choices?.[0]?.plan).toBe("Family");
    expect(look(page, []).trouble).toEqual({ why: "gone", since: DAY });
  });
  it("reads twelve months as a year", () => {
    expect(look(page, [plan("Yearly", 9900, { every: 12 })], DAY, { ...MONTHLY, amount: 9900, unit: "year" }).mine?.plan).toBe("Yearly");
  });
});

describe("a later look", () => {
  it("tells of a new price once two looks have seen it, with the day of the first", () => {
    const once = look(linked, [plan("Solo", 1199), plan("Family", 1799)], NEXT);
    expect(state(once)).toBe("same");
    expect(pageOut(look(once, [plan("Solo", 1199)], "2026-12-26"), MONTHLY)).toMatchObject({ state: "changed", change: { was: 9.99, amount: 11.99, currency: "EUR", since: NEXT, yours: true } });
  });
  it("tells at once when the last day to decide is near", () => {
    expect(pageOut(looked(linked, { prices: [plan("Solo", 1199)] }, MONTHLY, NEXT, true), MONTHLY).change?.amount).toBe(11.99);
  });
  it("forgets a price that was there for one look only", () => {
    expect(look(look(linked, [plan("Solo", 1199)], NEXT), [plan("Solo", 999)], "2026-12-26")).not.toHaveProperty("now");
  });
  it("tells of a lower price too", () => { expect(pageOut(twice([plan("Solo", 799)]), MONTHLY).change?.amount).toBe(7.99); });
  it("finds the plan again when only its name is written another way", () => { expect(state(twice([plan("SOLO", 1199)]))).toBe("changed"); });
  it.each([
    ["another plan now costs what it did", [plan("Lite", 999), plan("Plus", 1299)], "gone"],
    ["only an offer for the first months is left", [plan("Solo", 199, { intro: true })], "gone"],
    ["only its yearly price is left", [plan("Solo", 9900, { unit: "year" })], "gone"],
    ["the page shows another country's prices", [plan("Solo", 1099, { currency: "USD" })], "currency"],
    ["one name has two new prices", [plan("Solo", 1199), plan("Solo", 1399)], "gone"],
    ["the price is far off, like one read wrongly", [plan("Solo", 119900)], "gone"],
    ["tax comes on top now", [plan("Solo", 899, { tax: "without" })], "gone"],
  ] as [string, PlanPrice[], string][])("says it was not found, and no new price, when %s", (_what, prices, why) => {
    const from = { ...linked, mine: { ...plan("Solo", 999), tax: "with" as const } }, p = twice(prices, from);
    expect(p).not.toHaveProperty("now");
    expect(p.trouble).toEqual({ why, since: NEXT });
  });
  it("keeps a known change while the page cannot be read, and says since when that is", () => {
    const changed = twice([plan("Solo", 1199)]), p = looked(looked(changed, { failed: true }, MONTHLY, "2026-12-27"), { failed: true }, MONTHLY, "2026-12-28");
    expect(state(p)).toBe("changed");
    expect(p.trouble).toEqual({ why: "unread", since: "2026-12-27" });
    expect(look(p, [plan("Solo", 1199)], "2026-12-29")).not.toHaveProperty("trouble");
  });
  it("asks no second time once it is answered, and goes on from there", () => {
    const p = answered(twice([plan("Solo", 1199)]));
    expect(state(look(p, [plan("Solo", 1199)], "2026-12-28"))).toBe("same");
    expect(pageOut(twice([plan("Solo", 1299)], p), MONTHLY).change).toMatchObject({ was: 11.99, amount: 12.99, yours: false });
  });
  it("does not offer the page's price as the bill's when the person pays something else", () => {
    expect(pageOut(twice([plan("Solo", 1199)]), { ...MONTHLY, amount: 899 }).change?.yours).toBe(false);
    expect(pageOut(twice([plan("Solo", 1199)]), { ...MONTHLY, currency: "USD" }).change?.yours).toBe(false);
  });
});

describe("several prices under one name", () => {
  const paid = look(page, [plan("Solo", 999), plan("Solo", 799), plan("Family", 1599)]);
  it("finds the new one when the others are still there", () => {
    expect(paid.beside).toEqual([799]);
    expect(pageOut(twice([plan("Solo", 1199), plan("Solo", 799)], paid), MONTHLY).change?.amount).toBe(11.99);
  });
  it("takes none of the others for a new price when the person's is gone", () => {
    expect(twice([plan("Solo", 799)], paid).trouble?.why).toBe("gone");
    expect(twice([plan("Solo", 1199), plan("Solo", 899)], paid)).not.toHaveProperty("now");
    // The other one may be the one that changed.
    expect(twice([plan("Solo", 1199)], paid)).not.toHaveProperty("now");
  });
  it("tells plans without a name apart in the same way", () => {
    const p = look(page, [plan("", 999), plan("", 1599)]);
    expect(pageOut(twice([plan("", 1099), plan("", 1599)], p), MONTHLY).change?.amount).toBe(10.99);
    expect(twice([plan("", 1799)], p)).not.toHaveProperty("now");
  });
  it("knows them from the choices too", () => {
    const asked = look(page, [plan("Solo", 1099), plan("Solo", 899)]), p = choose(asked, priceKey(plan("Solo", 1099)));
    expect(p?.beside).toEqual([899]);
    expect(readPage(p)).toEqual(p);
  });
});

describe("a bare dollar sign", () => {
  const bare = [plan("Solo", 999, { currency: "USD", guessed: true })], cad: Costs = { ...MONTHLY, currency: "CAD" };
  it("is the dollar the person pays in, and stays a guess", () => {
    const p = look(page, bare, DAY, cad);
    expect(p.mine).toMatchObject({ currency: "CAD", guessed: true });
    expect(pageOut(p, cad).mine).toMatchObject({ currency: "CAD", guessed: true });
    // Bills in another currency by now: the page is still compared with itself.
    expect(look(p, bare, NEXT, MONTHLY)).not.toHaveProperty("trouble");
  });
  it("is never another currency than a dollar, and gives way to what the page says", () => {
    expect(look(page, bare).choices?.[0]?.currency).toBe("USD");
    expect(look(look(page, bare, DAY, cad), [plan("Solo", 999, { currency: "USD" })], NEXT, cad).trouble?.why).toBe("currency");
  });
});

describe("what a page or a record may hold", () => {
  it("keeps a name as one short line and drops what is no price", () => {
    expect(readPrice({ ...plan("  So\u202elo\n plan ", 999), html: "<b>" })).toEqual(plan("So lo plan", 999));
    expect(readPrice(plan("x".repeat(500), 999))?.plan).toHaveLength(80);
    for (const bad of [{ amount: 0 }, { amount: -5 }, { amount: 9.99 }, { amount: Number.NaN }, { currency: "XXX1" }, { every: 0 }, { unit: "constructor" as "day" }]) expect(readPrice({ ...plan("Solo", 999), ...bad }), JSON.stringify(bad)).toBeNull();
  });
  it("reads back what it wrote, and nothing with an address that is not public", () => {
    const changed = twice([plan("Solo", 1199)]);
    expect(readPage(JSON.parse(JSON.stringify(changed)))).toEqual(changed);
    expect(readPage({ ...changed, url: "https://127.0.0.1/" })).toBeNull();
    expect(readPage({ url: URL_, now: { amount: 5, since: DAY } })).toEqual({ url: URL_ });
  });
});
