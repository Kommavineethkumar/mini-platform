// Pages watched with the person's own sign-in: what may be read, what is kept, and what one reading comes to. Made-up pages only.
import { describe, expect, it } from "vitest";
import { DAY, HOUR, MINUTE } from "./types";
import { allowedAt, differs, ledTo, marksOf, mayRefresh, notSigned, over, readSigned, readingOf, refreshDue, shows, signedNotice, signedRule, type SignedWatch } from "./signed";

const NOW = 1_800_000_000_000, free = { never: [] as string[], blocked: () => false };
const ORDERS = "https://shop.example/account/orders/4711";
const watch = (over: Partial<SignedWatch> = {}): SignedWatch => ({
  id: "s_1", url: ORDERS, host: "shop.example", title: "Order 4711", ask: "", rule: { kind: "change" }, refresh: true, allowedAt: NOW - DAY, createdAt: NOW - DAY, rev: 1, status: "on",
  until: NOW + 80 * DAY, salt: 77, usedAt: NOW - HOUR, met: false, ...over,
});
const LINES = ["Your orders", "Hello Asha, here is what you bought from us this year.", "Oak desk with two drawers and a lamp", "Total", "₹12,400", "Status", "Packed", "We send you a message when it leaves the warehouse.", "Delivery to the address you chose in November", "Ordered on 3 December 2026 at 10:15", "You can change the delivery day until it is sent.", "Read how returns work in our shop"];
const page = (lines: readonly string[] = LINES, over = {}) => ({ url: ORDERS, title: "Orders", lines: [...lines], extra: ["Home", "Sign out"], password: false, ...over });
const back = { now: NOW }, front = { now: NOW, front: NOW - MINUTE };
const marks = marksOf(LINES, 77), at = (i: number, line: string) => LINES.map((l, k) => (k === i ? line : l));

describe("which pages", () => {
  it("allows an order, a booking or an application in an ordinary account", () => {
    for (const url of [ORDERS, "https://www.rail.example/my-trips/88", "https://forum.example/settings/jobs", "https://jobs.example/applications/12", "https://my.uni.example/results"]) expect(notSigned({ url }, free), url).toBeNull();
  });
  it("never a private tab or an agent's, whatever the page", () => {
    expect(notSigned({ url: ORDERS, private: true }, free)).toBe("private");
    expect(notSigned({ url: ORDERS, agent: true }, free)).toBe("private");
  });
  it("leaves out banks, health, mail, payments and signing in", () => {
    for (const url of ["https://www.paypal.com/home", "https://netbank.example/", "https://mail.google.com/mail", "https://citycredit.example/me", "https://sunrise-clinic.example/visits", "https://acme-insurance.example/claims", "https://pay.shop.example/x",
      "https://shop.example/account/billing", "https://shop.example/account/payment-methods", "https://shop.example/checkout", "https://care.example/medical-records/1", "https://shop.example/account/security", "https://shop.example/login"]) expect(notSigned({ url }, free), url).toMatch(/^(money|private_site)$/);
  });
  it("leaves out what the person or the organisation ruled out, sign-in links and the person's own network", () => {
    expect(notSigned({ url: ORDERS }, { ...free, never: ["shop.example"] })).toBe("private_site");
    expect(notSigned({ url: ORDERS }, { ...free, blocked: (u) => u.includes("shop.example") })).toBe("blocked");
    expect(notSigned({ url: "https://shop.example/x?access_token=abcdef0123456789abcdef" }, free)).toBe("sign_in_link");
    expect(notSigned({ url: "http://192.168.1.4/orders" }, free)).toBe("not_public");
  });
  it("looks for words or for anything new, and for nothing that needs a reader or a shop's price", () => {
    expect(signedRule("")).toEqual({ kind: "change" });
    expect(signedRule("when it says “Shipped”")).toEqual({ kind: "says", words: "Shipped" });
    for (const ask of ["when my order is on its way", "when the price drops", "when a time changes"]) expect(signedRule(ask), ask).toBeNull();
  });
  it("belongs to one site, one address and one profile", () => {
    const w = watch({ profile: "project-a" });
    expect(shows(w, { url: `${ORDERS}?utm_source=x`, profile: "project-a" })).toBe(true);
    expect(shows(w, { url: ORDERS })).toBe(false);
    expect(shows(w, { url: ORDERS, profile: "project-a", private: true })).toBe(false);
    expect(shows(w, { url: "https://help.shop.example/account/orders/4711", profile: "project-a" })).toBe(false);
    expect(allowedAt([w], "help.shop.example")).toBeUndefined();
  });
});

describe("what is kept", () => {
  it("is marks, and none of the page's words", () => {
    const got = readingOf(watch(), undefined, page(), back), kept = JSON.stringify(got);
    for (const word of ["Asha", "Oak", "Packed", "12,400", "warehouse"]) expect(kept).not.toContain(word);
    expect(got.marks?.every((m) => /^\+?[0-9a-z]{1,7}$/.test(m))).toBe(true);
    expect(got.watch.news).toBeUndefined();
  });
  it("has other marks for the same page in another watch", () => { expect(marksOf(LINES, 78)).not.toEqual(marks); });
  it("is nothing at all when it only waits for words, and goes when they came", () => {
    const w = watch({ rule: { kind: "says", words: "Shipped" } });
    expect(readingOf(w, undefined, page(), back)).toEqual({ watch: { ...w, readAt: NOW, met: false } });
    const got = readingOf(w, undefined, page(at(6, "Shipped")), back);
    expect(got).toMatchObject({ watch: { status: "done", news: { at: NOW } }, marks: null });
  });
  it("drops a stored watch whose site is not the one that was allowed, or that is broken", () => {
    expect(readSigned({ watches: [watch(), watch({ host: "other.example" }), { id: "x" }, null] })).toHaveLength(1);
    expect(readSigned("x")).toEqual([]);
  });
});

describe("one reading", () => {
  const tells = (lines: readonly string[]) => !!readingOf(watch(), marks, page(lines), back).watch.news;
  it("tells of a status, an amount, a new sentence or one that is gone", () => {
    expect(tells(at(6, "Shipped"))).toBe(true);
    expect(tells(at(4, "₹11,900"))).toBe(true);
    expect(tells([...LINES, "Your parcel waits at the post office on Hill Road."])).toBe(true);
    expect(tells(LINES.filter((_, i) => i !== 7))).toBe(true);
  });
  it("says nothing of a clock, a counter, the same page or lines in another order", () => {
    expect(tells(LINES)).toBe(false);
    expect(tells(at(9, "Ordered on 4 December 2026 at 11:40"))).toBe(false);
    expect(tells([...LINES, "12:04"])).toBe(false);
    expect(differs(marks, [...marks].reverse())).toBe(false);
  });
  it("is no news while the person looks at the page, and looking takes the news away", () => {
    const got = readingOf(watch({ news: { at: 1 } }), marks, page(at(6, "Shipped")), front);
    expect(got.watch.news).toBeUndefined();
    expect(got.watch).toMatchObject({ usedAt: NOW, readAt: NOW });
    expect(readingOf(got.watch, got.marks ?? undefined, page(at(6, "Shipped")), back).watch.news).toBeUndefined();
  });
  it("is news in the tab in front when it came after they came to it: they may be away from the computer", () => {
    const w = watch({ readAt: NOW - MINUTE }), lines = page(at(6, "Shipped"));
    expect(readingOf(w, marks, lines, { now: NOW, front: NOW - HOUR }).watch.news).toEqual({ at: NOW });
    expect(readingOf(w, marks, lines, { now: NOW, front: NOW - HOUR, loaded: NOW - 1000 }).watch.news).toBeUndefined();
    // It stays until they come back to the tab or load it again.
    const told = watch({ readAt: NOW - MINUTE, news: { at: NOW - MINUTE, toldAt: NOW - MINUTE } });
    expect(readingOf(told, marks, page(), { now: NOW, front: NOW - HOUR }).watch.news).toBeDefined();
    expect(readingOf(told, marks, page(), { now: NOW, front: NOW - 1000 }).watch.news).toBeUndefined();
  });
  it("tells once until the person has looked", () => {
    const one = readingOf(watch(), marks, page(at(6, "Shipped")), back), told = { ...one.watch, news: { at: NOW, toldAt: NOW } };
    expect(readingOf(told, one.marks ?? undefined, page(at(6, "Delivered")), { now: NOW + HOUR }).watch.news).toEqual({ at: NOW, toldAt: NOW });
  });
  it("waits for the words to come, not for words that are there already", () => {
    const first = readingOf(watch({ rule: { kind: "says", words: "Packed" }, met: undefined as never }), undefined, page(), back);
    expect(first.watch).toMatchObject({ met: true, status: "on" });
    expect(first.watch.news).toBeUndefined();
  });
});

describe("when the session ends", () => {
  const w = watch(), form = page(["Sign in", "Email", "Password", "Forgot it?"], { password: true });
  it("is signed out and never news, for every rule", () => {
    for (const rule of [{ kind: "change" }, { kind: "says", words: "Packed", not: true }, { kind: "says", words: "Shipped" }] as const) {
      const got = readingOf(watch({ rule }), marks, form, back);
      expect(got.watch.out).toBe("signed_out");
      expect(got.watch.news).toBeUndefined();
      expect(got.watch.status).toBe("on");
      expect(got.marks).toBeUndefined();
    }
  });
  it("knows a visitor's version of the page by its Sign in, though it has no password box", () => {
    expect(readingOf(w, marks, page(["Welcome to the shop", "Sign in", "Lamps, desks and chairs for every room in the house"]), back).watch.out).toBe("signed_out");
    // The words alone, on a page that is as it was, say nothing.
    expect(readingOf(w, marks, page([...LINES, "Sign in"]), back).watch.out).toBeUndefined();
  });
  it("goes on by itself after the person has signed in, and finds what happened meanwhile", () => {
    const out = readingOf(w, marks, form, back).watch, got = readingOf(out, marks, page(at(6, "Shipped")), back);
    expect(got.watch.out).toBeUndefined();
    expect(got.watch.news).toBeDefined();
  });
  it("takes a second look when nearly all of the page is gone", () => {
    const gone = page(["We are working on this page and will be back soon"]);
    const one = readingOf(w, marks, gone, back);
    expect(one.watch).toMatchObject({ doubtAt: NOW }); expect(one.watch.news).toBeUndefined(); expect(one.marks).toBeUndefined();
    expect(readingOf(one.watch, marks, page(), { now: NOW + HOUR }).watch).not.toHaveProperty("doubtAt");
    expect(readingOf(one.watch, marks, gone, { now: NOW + HOUR }).watch.news).toBeDefined();
  });
  it("reads nothing from a check for people or a page still being drawn", () => {
    expect(readingOf(w, marks, page(LINES, { check: "page" }), back)).toEqual({ watch: w });
    expect(readingOf(w, marks, page([]), back)).toEqual({ watch: w });
  });
  it("tells where a refresh was led", () => { expect(ledTo("https://shop.example/login?next=/x")).toBe("signed_out"); expect(ledTo("https://shop.example/help")).toBe("other"); });
});

describe("refreshing", () => {
  const w = watch({ usedAt: NOW - 2 * HOUR }), due = (o: Partial<SignedWatch>, url = ORDERS, loaded = NOW - 2 * HOUR) => refreshDue({ ...w, ...o }, url, loaded, NOW);
  it("comes an hour after the last load, for a day after the person last looked, and only when ticked", () => {
    expect(due({})).toBe(true);
    expect(due({ refresh: false })).toBe(false);
    expect(due({}, ORDERS, NOW - 59 * MINUTE)).toBe(false);
    expect(due({ refreshedAt: NOW - 30 * MINUTE })).toBe(false);
    expect(due({ usedAt: NOW - 25 * HOUR })).toBe(false);
    expect(due({ out: "signed_out" })).toBe(false);
    expect(due({ status: "paused" })).toBe(false);
  });
  it("never opens an address again that may do something", () => {
    for (const u of ["/logout", "/orders/4711/cancel", "/orders?action=confirm", "/order/confirm/88", "/list?delete=4", "/unsubscribe", "/app#/orders"]) expect(mayRefresh(`https://shop.example${u}`), u).toBe(false);
    for (const u of ["/account/orders", "/orders/4711?tab=status", "/bookings/88"]) expect(mayRefresh(`https://shop.example${u}`), u).toBe(true);
  });
  it("ends after its last day", () => { expect(over(watch({ until: NOW - 1 }), NOW).status).toBe("ended"); });
});

it("a notice has the site and the person's words, never the page's", () => {
  expect(signedNotice(watch({ title: "Asha's order" }))).toBe("Something changed on a page you watch at shop.example.");
  expect(signedNotice(watch({ rule: { kind: "says", words: "Shipped" } }))).toBe("shop.example says “Shipped” now.");
});
