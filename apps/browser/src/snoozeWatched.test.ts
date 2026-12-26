// A page that is snoozed and also watched for something of its own: one change is one alert, nothing the person waits for goes unsaid
// because the page is away, and the site is asked once for both (docs/design/snooze-until-change.md, "A page that is also watched").
import { describe, expect, it } from "vitest";
import { describePart, type PartRef } from "./core/pagePart";
import { outlineScript, treeOfAnswer, treeOfHtml, type PageTree } from "./core/pagePartTree";
import type { TabAction } from "./core/tabs";
import { away, type Answer, host, opened, prose, START, time, until, useSnoozeTime } from "./snoozeWatch.fixture";
import { READ_SCRIPT } from "./watch/core/page";

useSnoozeTime();
type Host = ReturnType<typeof host>;
const PAGE = "https://a.example/tickets", day = (n: number, h: number, m = 0) => new Date(2026, 11, 24 + n, h, m).getTime();
const page = (title: string, inner: string, head = "") => ({ body: `<html><head><title>${title}</title>${head}</head><body><main>${prose}${inner}</main></body></html>` });
const lamp = (price: string, more = "Ships in two days", stock = "InStock") => page("Lamp", `<h1>Lamp</h1><p class="price">₹${price}</p><p>${more}</p>`,
  `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Lamp","offers":{"@type":"Offer","price":"${price}","priceCurrency":"INR","availability":"https://schema.org/${stock}"}}</script>`);
const parcel = (state: string, more = "") => page("Parcel", `<h2>Where it is</h2><table><tr><th>Status</th><td class="state">${state}</td></tr></table>${more}`);
const pick = (tree: PageTree | null, is: (e: PageTree["els"][number]) => boolean): PartRef => {
  const d = tree && describePart(tree, tree.els.find(is)?.i ?? -1);
  if (!d?.ok) throw new Error("no such part");
  return JSON.parse(JSON.stringify(d.ref)) as PartRef;
};
const STATE = pick(treeOfHtml(parcel("Packed").body), (e) => e.at.class === "state");
const texts = (h: Host) => h.toasts().map((t) => t.text as string);
/** Both nights and both summaries after it: what would be told a second time is told by then. */
const twoDays = async (h: Host) => { for (const n of [1, 2]) { time.now = day(n, 8, 50); await h.minutes(60); } };

type Kind = [name: string, before: () => Answer, after: () => Answer, watch: Record<string, unknown>, says: string];
const KINDS: Kind[] = [
  ["a price target", () => lamp("1299"), () => lamp("999"), { ask: "when it costs ₹1,000 or less" }, "Lamp costs ₹999 now. You asked for ₹1,000 or less."],
  ["a lower price", () => lamp("1299"), () => lamp("999", "Ships today for free"), { ask: "when the price drops" }, "Lamp went down from ₹1,299 to ₹999."],
  ["stock", () => lamp("1299", "Sold out", "OutOfStock"), () => lamp("1299", "Buy now"), { ask: "when it’s back in stock" }, "Lamp is back in stock, for ₹1,299."],
  ["one part", () => parcel("Packed"), () => parcel("Out for delivery"), { part: STATE }, "Status on Parcel changed from “Packed” to “Out for delivery”."],
  ["words", () => parcel("Packed"), () => parcel("Out for delivery"), { ask: 'when it says "Out for delivery"' }, "Parcel now says “Status Out for delivery”."],
  ["words that go", () => parcel("Packed"), () => parcel("Out for delivery"), { ask: 'when it no longer says "Packed"' }, "Parcel no longer says “Packed”."],
  ["an answer when it is another one", () => page("Baths", "<p>A day pass costs $12.</p>"), () => page("Baths", "<p>A day pass costs $15.</p>"), { ask: "price of a day pass", answer: "different" }, "$15"],
];
const HOW = [["right away", "notice"], ["in the summary", "summary"]] as const, PACE = [["every 15 minutes", "15m"], ["once a day", "day"]] as const;
const CASES = KINDS.flatMap((k) => HOW.flatMap(([how, tell]) => PACE.map(([pace, every]) => [k[0], how, pace, k, tell, every] as const)));

describe("a page that is away until it changes, and is watched for something of its own", () => {
  it.each(CASES)("%s, told %s, looked at %s: one alert, in the words of what was asked", async (_n, _h, _p, [, before, after, input, says], tell, every) => {
    const h = host(opened("a"), before);
    const { watch } = await h.watch({ url: PAGE, tell, every, ...input });
    h.act(until("a"));
    await h.now(); await h.minutes(62);
    expect(texts(h)).toEqual([]);
    h.web.site = after;
    await h.minutes(125);
    expect(h.tab("a")).toMatchObject({ snoozedUntil: null, snoozeBack: { why: "changed" } });
    expect(texts(h)).toEqual([expect.stringContaining(says)]);
    await twoDays(h);
    expect(texts(h)).toHaveLength(1);
    expect(h.watches().find((w) => w.id === watch.id)?.matches).toBe(1);
  });

  it.each(KINDS)("asks the site once for the snooze and for %s", async (_n, before, _after, input) => {
    const alone = away(before);
    await alone.now(); await alone.minutes(12 * 60);
    const both = away(before);
    await both.watch({ url: PAGE, every: "hour", ...input });
    await both.now(); await both.minutes(12 * 60);
    expect(both.seenBy("a")).toBeLessThanOrEqual(alone.seenBy("a") + 1); // the watch's own first look
  });

  it("opens a page that a script draws once for both, and finds the part in it", async () => {
    let rate = "84.91";
    const words = "Rates and news from the bank. ".repeat(30), outline = () => ({ v: 1, cut: false, page: ["body", 0, ["main", 0, ["p", 0, words], ["div", 0, ["span", 0, "One dollar: "], ["b", 0, rate]]]] });
    const part = pick(treeOfAnswer(outline()), (e) => e.tag === "b"), h = away(() => ({ body: "<html><body><p>Loading…</p></body></html>" }));
    h.web.open = (s) => (s === READ_SCRIPT ? { ready: "complete", bytes: 10, url: PAGE, title: "Rates", text: `${words}\nOne dollar: ${rate}\n${rate === "84.91" ? "Closed for the holidays" : "Open again from today on"}`, extra: [], data: [], password: false } : s === outlineScript() ? outline() : null);
    const opens = () => h.calls.filter((c) => c.cap === "host.webview" && c.op === "create").length;
    await h.watch({ url: PAGE, part, every: "hour", tell: "notice" });
    await h.now(); await h.minutes(10);
    const first = opens();
    await h.minutes(6 * 60);
    expect(opens() - first).toBeLessThanOrEqual(7);
    rate = "85.02";
    await h.minutes(90);
    expect(texts(h)).toEqual(["One dollar on Rates changed from “84.91” to “85.02”."]);
    expect(h.tab("a").snoozeBack?.why).toBe("changed");
  });

  it("does not take a watch's earlier find for the change that brings the page back", async () => {
    // A count is noise to a snooze, so the page stays away when it changes. The person who points at it wants to hear of it.
    const h = away(() => parcel("11 comments"));
    await h.watch({ url: PAGE, part: pick(treeOfHtml(parcel("11 comments").body), (e) => e.at.class === "state"), every: "15m", tell: "notice" });
    await h.now(); await h.minutes(62);
    h.web.site = () => parcel("12 comments");
    await h.minutes(125);
    expect(texts(h)).toEqual(["Status on Parcel changed from “11 comments” to “12 comments”."]);
    expect(h.tab("a").snoozedUntil).toBeTruthy();
    h.web.site = () => parcel("12 comments", "<p>Bring your passport to the front desk before noon.</p>");
    await h.minutes(200);
    expect(h.tab("a").snoozedUntil).toBeNull();
    expect(texts(h).slice(1)).toEqual(["Hall a changed: “Bring your passport to the front desk before noon.”"]);
  });

  it("brings an answer that is wanted every time at its times, and says that the page is back all the same", async () => {
    const baths = (n: string) => page("Baths", `<p>A day pass costs $12.</p><p>${n}</p>`);
    const h = away(() => baths("The big hall is closed for repairs."));
    await h.watch({ url: PAGE, ask: "price of a day pass", answer: "each", every: "hour", tell: "notice" });
    await h.now(); await h.minutes(62);
    h.web.site = () => baths("The big hall is open again for all.");
    await h.minutes(125);
    expect(h.tab("a").snoozedUntil).toBeNull();
    expect(texts(h).filter((t) => t.includes("The big hall is open again for all."))).toHaveLength(1);
  });

  it("knows a long line it has told of already", async () => {
    const long = "Tickets for the winter concert in the great hall are on sale from this morning at the front desk";
    const h = away(() => parcel("Packed"));
    await h.watch({ url: PAGE, ask: 'when it says "winter concert"', every: "15m", tell: "notice" });
    await h.now(); await h.minutes(62);
    h.web.site = () => parcel("Packed", `<p>${long}</p>`);
    await h.minutes(125); await twoDays(h);
    expect(texts(h)).toHaveLength(1);
  });

  it("says a price that was waited for when several pages are back at once", async () => {
    const h = host(opened("a", "b", "c"), (url) => (url.includes("//a.") ? lamp("1299") : parcel("Packed")));
    await h.watch({ url: PAGE, ask: "when it costs ₹1,000 or less", every: "day" });
    h.act(...["a", "b", "c"].map((id) => until(id)));
    Object.assign(h.settings, { updatesQuiet: true, updatesQuietFrom: "09:30", updatesQuietTo: "14:00" });
    await h.now(); await h.minutes(62);
    h.web.site = (url) => (url.includes("//a.") ? lamp("999") : parcel("Out for delivery"));
    await h.minutes(150);
    expect(texts(h)).toEqual([]);
    time.now = day(0, 13, 55); await h.minutes(10); await twoDays(h);
    expect(texts(h)).toEqual([expect.stringMatching(/^Lamp costs ₹999 now\. You asked for ₹1,000 or less\. Hall [bc] and 1 more tab are back\.$/)]);
    expect(h.toasts()[0].view.params).toEqual({ tabId: "a" });
  });

  it("says two things in one notice at most, and leaves the rest to their watches, each once", async () => {
    const ids = ["a", "b", "c", "d"], h = host(opened(...ids), () => parcel("Packed"));
    for (const id of ids.slice(0, 3)) await h.watch({ url: `https://${id}.example/tickets`, title: `Parcel ${id}`, part: STATE, every: "day", tell: "notice" });
    h.act(...ids.map((id) => until(id)));
    Object.assign(h.settings, { updatesQuiet: true, updatesQuietFrom: "09:30", updatesQuietTo: "14:00" });
    await h.now(); await h.minutes(62);
    h.web.site = () => parcel("Out for delivery");
    await h.minutes(150);
    time.now = day(0, 13, 55); await h.minutes(30); await twoDays(h);
    expect(texts(h)[0]).toMatch(/^Status on Parcel . changed .* Status on Parcel . changed .* Hall d is back\.$/);
    for (const id of ids.slice(0, 3)) expect(texts(h).join(" ").split(`Status on Parcel ${id} changed`)).toHaveLength(2);
    expect(texts(h)).toHaveLength(2);
  });

  it("leaves what a watch finds hours later, before quiet hours end, as news of its own", async () => {
    const h = away(() => parcel("Packed"));
    Object.assign(h.settings, { updatesQuiet: true, updatesQuietFrom: "09:30", updatesQuietTo: "14:00" });
    await h.watch({ url: PAGE, part: STATE, every: "15m", tell: "notice" });
    await h.now(); await h.minutes(62);
    h.web.site = () => parcel("Out for delivery");
    await h.minutes(60);
    h.web.site = () => parcel("Could not be delivered");
    await h.minutes(60);
    time.now = day(0, 13, 55); await h.minutes(30);
    expect(texts(h)).toEqual(["Hall a changed: “Status Out for delivery”", "Status on Parcel changed from “Out for delivery” to “Could not be delivered”."]);
  });

  it("stays quiet when the person has looked at the watch's news before the page is back", async () => {
    const h = away(() => parcel("Packed"));
    const { watch } = await h.watch({ url: PAGE, part: STATE, every: "15m" });
    Object.assign(h.settings, { updatesQuiet: true, updatesQuietFrom: "09:30", updatesQuietTo: "14:00" });
    await h.now(); await h.minutes(62);
    h.web.site = () => parcel("Out for delivery");
    await h.minutes(90);
    await h.seen(watch.id);
    time.now = day(0, 13, 55); await h.minutes(10); await twoDays(h);
    expect(h.tab("a").snoozedUntil).toBeNull();
    expect(texts(h)).toEqual([]);
  });

  it("waits a few minutes with the page for a watch that cannot look now, and no longer", async () => {
    // The part is drawn by a script, so its watch opens the page. The snooze reads the page's own text.
    let state = "Packed";
    const words = "The parcel is on its way to you. ".repeat(30), outline = () => ({ v: 1, cut: false, page: ["body", 0, ["main", 0, ["p", 0, words], ["div", 0, ["span", 0, "Status: "], ["b", 0, state]]]] });
    const part = pick(treeOfAnswer(outline()), (e) => e.tag === "b"), text = () => page("Parcel", `<p>${state === "Packed" ? "It leaves tomorrow morning." : "It arrives this afternoon."}</p>`);
    const run = async (full: number) => {
      state = "Packed";
      const h = away(text);
      h.web.open = (s) => (s === READ_SCRIPT ? { ready: "complete", bytes: 10, url: PAGE, title: "Parcel", text: `${words}\nStatus: ${state}`, extra: [], data: [], password: false } : s === outlineScript() ? outline() : null);
      await h.watch({ url: PAGE, part, every: "day" });
      await h.now(); await h.minutes(62);
      state = "Out for delivery";
      let looks = 0;
      h.web.site = () => { h.web.full = ++looks === 2; return text(); }; // full right after the look that settles it
      for (let i = 0; i < 90 && looks < 2; i++) await h.minutes(1);
      await h.minutes(full);
      h.web.full = false;
      await h.minutes(10);
      return h;
    };
    const soon = await run(2);
    expect(texts(soon)).toEqual(["Status on Parcel changed from “Packed” to “Out for delivery”."]);
    await twoDays(soon);
    expect(texts(soon)).toHaveLength(1);
    const late = await run(30);
    expect(late.tab("a").snoozedUntil).toBeNull();
    expect(texts(late)[0]).toBe("Hall a changed: “It arrives this afternoon.”");
  });

  it("says once that the page is gone", async () => {
    const h = away(() => parcel("Packed"));
    await h.watch({ url: PAGE, part: STATE, every: "15m", tell: "notice" });
    await h.now(); await h.minutes(62);
    h.web.site = () => ({ status: 404 });
    await h.minutes(24 * 60);
    expect(h.tab("a").snoozeBack?.why).toBe("gone");
    await twoDays(h);
    expect(texts(h)).toHaveLength(1);
  });
});

describe("a page that is snoozed to a time, and is watched", () => {
  it.each(CASES)("%s, told %s, looked at %s: the alert comes while the page is away, once, by the watch's own rules", async (_n, _h, _p, [, before, after, input, says], tell, every) => {
    const h = host(opened("a"), before);
    await h.watch({ url: PAGE, tell, every, ...input });
    h.act({ type: "snooze", id: "a", until: day(3, 12), now: START } as TabAction);
    await h.now(); await h.minutes(62);
    h.web.site = after;
    await h.minutes(125);
    expect(texts(h)).toHaveLength(tell === "notice" && every === "15m" ? 1 : 0);
    await twoDays(h);
    expect(h.tab("a").snoozedUntil).toBe(day(3, 12));
    expect(texts(h)).toEqual([expect.stringContaining(says)]);
    // The page is back at its time, and that is all there is to say of it.
    time.now = day(3, 11, 55); await h.minutes(10);
    expect(texts(h).slice(1)).toEqual(["Hall a is back"]);
  });
});
