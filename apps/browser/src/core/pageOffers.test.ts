// @vitest-environment happy-dom
// "Add from this page": the script run in made-up pages, what the Browser makes of its answer, and what the apps that receive it
// (their own readers, not copies of them) make of what is sent.
import { afterEach, describe, expect, it } from "vitest";
import { readSent } from "../../../cookbook/src/sent";
import { readHanded } from "../../../people/src/core/handed";
import { readTyped } from "../../../people/src/core/typed";
import { readBooking } from "../../../trips/src/paste";
import contactPage from "../test-support/offers/contact.html?raw";
import eventPage from "../test-support/offers/event.html?raw";
import recipePage from "../test-support/offers/recipe.html?raw";
import { cutBytes, detailLines, matches, offerText, plainText, readOffers, readWhen, sendOf, whenLine, type ContactOffer, type EventOffer, type Offer, type PageOffers, type PlaceOffer, type RecipeOffer } from "./pageOffers";
import { OFFER_LOOK, pageOffersScript } from "./pageOffersScript";
import { readPageBill } from "../../../bills/src/fromPage";
import { billOn } from "../shop/core/bill";
import { shopPage, shopScript } from "../shop/core/shopScript";
import { readTables } from "./pageTables";
import { pageTablesScript } from "./pageTablesScript";

const NOW = new Date("2027-03-01T09:00").getTime(), GB = "en-GB";
const run = (script: string): unknown => new Function(`return (${script})`)();
const answer = (html: string): Record<string, unknown> => {
  document.documentElement.innerHTML = html.replace(/<!doctype html>|<\/?html[^>]*>/gi, "");
  return run(pageOffersScript()) as Record<string, unknown>;
};
const read = (html: string, now = NOW): PageOffers => {
  const raw = answer(html), got = readOffers({ ...raw, url: "https://hall.example/spring?sessionid=77&utm_source=x" }, readTables(run(pageTablesScript()))?.tables ?? [], now);
  if (!got) throw new Error("not read");
  return got;
};
const of = <K extends Offer["kind"]>(p: PageOffers, kind: K) => p.offers.filter((o): o is Extract<Offer, { kind: K }> => o.kind === kind);
const ld = (x: unknown, body = "") => `<head><title>A page</title><script type="application/ld+json">${typeof x === "string" ? x : JSON.stringify(x).replace(/</g, "\\u003c")}</script></head><body>${body}</body>`;
const event = (x: object) => ({ "@type": "Event", name: "Fair", ...x });
afterEach(() => { document.documentElement.innerHTML = "<head></head><body></body>"; });

describe("an event", () => {
  it("in an @graph is read with its place named elsewhere in the data, and handed on with exactly these fields", () => {
    const p = read(eventPage), [e] = of(p, "event");
    expect(p.offers).toHaveLength(1); // not the trust in the hidden data, not the mail address in the footer
    expect(e).toEqual({ kind: "event", title: "Spring workshop", seen: true, start: "2027-03-27T10:00", end: "2027-03-27T12:00", where: "Harbour Hall, 1 Quay Street, Leeds, LS1 1AA, United Kingdom", about: "Bring an apron & a friend.\nTea is on us." });
    expect(detailLines(e as Offer, NOW, GB)).toEqual(["Sat 27 Mar, 10:00 to 12:00", "Harbour Hall, 1 Quay Street, Leeds, LS1 1AA, United Kingdom"]);
    const url = "https://hall.example/spring";
    expect(sendOf(e as Offer, p.page, NOW)).toEqual({ intent: "create.event", data: {
      title: "Spring workshop", start: "2027-03-27T10:00", end: "2027-03-27T12:00", url,
      notes: `Where: Harbour Hall, 1 Quay Street, Leeds, LS1 1AA, United Kingdom\n\nBring an apron & a friend.\nTea is on us.\n\nFrom: Spring workshop · Harbour Hall, ${url}`,
      back: { view: "main", params: { url, quote: "Spring workshop" } },
    } });
  });
  it("with a zone becomes a moment; without one, or as a day alone, it stays what the page wrote", () => {
    const start = (startDate: string, endDate?: string) => { const [e] = of(read(ld(event({ startDate, endDate }))), "event"); return [e?.start, e?.end]; };
    expect(start("2027-03-27T10:00:00+01:00", "2027-03-27T11:30:00Z")).toEqual([Date.UTC(2027, 2, 27, 9), Date.UTC(2027, 2, 27, 11, 30)]);
    expect(start("2027-03-27T10:00-0500")).toEqual([Date.UTC(2027, 2, 27, 15), undefined]);
    expect(start("2027-03-27 10:00:00")).toEqual(["2027-03-27T10:00", undefined]);
    expect(start("2027-03-27", "2027-03-29")).toEqual(["2027-03-27", "2027-03-29"]);
    // Midnight to midnight is how sites write a day.
    expect(start("2027-03-27T00:00:00Z", "2027-03-27T00:00:00Z")).toEqual(["2027-03-27", undefined]);
  });
  it("never gets a date or an end that the page does not give, or that can't be", () => {
    for (const startDate of [undefined, "", "Saturday", "27/03/2027", "2027-02-30", "2027-03-27T25:00", 20270327, ["x"], {}]) expect(of(read(ld(event({ startDate }))), "event")[0]).toEqual({ kind: "event", title: "Fair" });
    for (const endDate of ["2027-03-27T09:00", "2027-03-27T10:00", "2027-03-28", "soon"]) expect(of(read(ld(event({ startDate: "2027-03-27T10:00", endDate }))), "event")[0]?.end).toBeUndefined();
    expect(readWhen("2028-02-29")).toEqual({ day: "2028-02-29" });
  });
  it("takes the time the page shows when the hidden data plainly says another, and says so", () => {
    const page = (hidden: string, shown: string) => of(read(ld(event({ startDate: hidden, endDate: `${hidden.slice(0, 11)}23:00` }), `<main><article><h1>Fair</h1><p><time datetime="${shown}">then</time></p></article><h2>Other</h2><time datetime="2027-12-24T10:00">x</time></main>`)), "event");
    expect(page("2027-03-27T10:00", "2027-03-28T11:00")).toEqual([{ kind: "event", title: "Fair", seen: true, start: "2027-03-28T11:00", shownTime: true }]);
    expect(page("2027-03-27T10:00", "2027-03-27")[0]).toMatchObject({ start: "2027-03-27T10:00", end: "2027-03-27T23:00" });
    // A zone on one side only: the same hour of the day is no disagreement.
    expect(page("2027-03-27T10:00", "2027-03-27T10:00:00+05:30")[0]).toMatchObject({ start: "2027-03-27T10:00" });
    // The day something was written says nothing about when it takes place.
    expect(page("2027-03-27T10:00", "2027-01-05T08:00")[0]).toMatchObject({ start: "2027-03-27T10:00" });
  });
  it("can be one the page only shows: a time to come beside the main heading, and the address there", () => {
    const html = (day: string) => `<head><title>Fair</title></head><body><main><header><h1>Village fair</h1><time datetime="${day}T10:00">10</time> to <time datetime="${day}T16:00">16</time><address>The Green<br>Church Lane 4<br>Otley</address></header></main></body>`;
    expect(read(html("2027-06-05")).offers).toEqual([{ kind: "event", title: "Village fair", seen: true, start: "2027-06-05T10:00", end: "2027-06-05T16:00", where: "The Green, Church Lane 4, Otley" }]);
    expect(of(read(html("2026-06-05")), "event")).toEqual([]);
  });
  it("in microdata is read once, also when the page says it twice", () => {
    const micro = `<main><div itemscope itemtype="https://schema.org/MusicEvent"><h1 itemprop="name">Quay concert</h1><time itemprop="startDate" datetime="2027-04-02T19:30">2 April</time><span itemprop="location" itemscope itemtype="https://schema.org/Place"><b itemprop="name">Boat House</b> <span itemprop="address">3 Dock Road, Hull</span></span><input itemprop="description" value="typed"></div></main>`;
    const want = [{ kind: "event", title: "Quay concert", seen: true, start: "2027-04-02T19:30", where: "Boat House, 3 Dock Road, Hull" }];
    expect(read(`<body>${micro}</body>`).offers).toEqual(want);
    expect(read(ld({ "@type": "MusicEvent", name: "Quay concert", startDate: "2027-04-02T19:30", location: { "@type": "Place", name: "Boat House", address: "3 Dock Road, Hull" } }, micro)).offers).toEqual(want);
  });
  it("that is off is not offered to a calendar; one online says where", () => {
    const [off, late] = ["EventCancelled", "https://schema.org/EventPostponed"].map((eventStatus) => read(ld(event({ startDate: "2027-05-01", eventStatus, location: { "@type": "VirtualLocation", url: "https://meet.example/a?token=abc" } }))));
    expect(sendOf((off as PageOffers).offers[0] as Offer, (off as PageOffers).page, NOW)).toBeNull();
    expect(detailLines((off as PageOffers).offers[0] as Offer, NOW, GB)[0]).toBe("Cancelled. Sat 1 May, no time given");
    expect(sendOf((late as PageOffers).offers[0] as Offer, (late as PageOffers).page, NOW)?.data).toMatchObject({ notes: expect.stringContaining("The page says this was postponed.\n\nWhere: Online, https://meet.example/a\n") });
  });
  it("on a programme page: the next one first, at most 20, what is over last", () => {
    const day = (n: number) => new Date(Date.UTC(2027, 1, 20 + n, 12)).toISOString().slice(0, 10);
    const list = Array.from({ length: 40 }, (_, n) => ({ "@type": "ListItem", item: { "@type": "Event", name: `Talk ${n}`, startDate: `${day(n)}T18:00` } })).reverse();
    const p = read(ld({ "@type": "ItemList", itemListElement: list })), events = of(p, "event");
    expect(events).toHaveLength(20); expect(p.more).toBe(20);
    expect(events[0]).toMatchObject({ title: "Talk 9", start: "2027-03-01T18:00" }); // later today is still to come
    const few = of(read(ld({ "@type": "Festival", name: "Week of talks", startDate: "2027-02-27", endDate: "2027-03-03", subEvent: [event({ name: "B", startDate: "2027-02-28T10:00" }), event({ name: "A", startDate: "2027-02-27T10:00" }), event({ name: "C", startDate: "2027-03-02T10:00" }), event({ name: "D" })] })), "event");
    expect(few.map((e) => [e.title, !!e.past])).toEqual([["Week of talks", false], ["C", false], ["D", false], ["B", true], ["A", true]]);
  });
  it("says its times in words", () => {
    const say = (start?: number | string, end?: number | string) => whenLine({ start, end } as EventOffer, NOW, GB);
    expect(say()).toBe("No date given on the page");
    expect(say("2028-03-25", "2028-03-26")).toBe("Sat, 25 Mar 2028 to Sun, 26 Mar 2028");
    expect(say("2027-03-27T22:00", "2027-03-28T02:00")).toBe("Sat 27 Mar, 22:00 to Sun 28 Mar, 2:00");
  });
});

describe("a recipe", () => {
  it("is read from the page's main thing, and Cookbook's own reader fills every field from what is sent", () => {
    const p = read(recipePage), [r] = of(p, "recipe") as [RecipeOffer];
    expect(p.offers).toHaveLength(1); // its author is no one to add
    expect(detailLines(r, NOW)).toEqual(["8 servings, 45 min, 5 ingredients"]);
    const send = sendOf(r, p.page, NOW);
    expect(send?.intent).toBe("share.text");
    expect(Object.keys(send?.data ?? {}).sort()).toEqual(["app", "back", "text", "title", "url"]);
    expect(readSent(send)?.fields).toEqual({
      name: "Lemon tart", serves: 8, minutes: 45, source: "https://hall.example/spring", tags: [],
      ingredients: ["200 g plain flour", "100 g cold butter", "4 lemons", "5 eggs", "150 g sugar"],
      steps: ["Rub the butter into the flour and chill it.", "Whisk the eggs, sugar and lemon juice.", "Fill the case and bake for 25 minutes."],
      notes: "Makes 1 tart\nSharp, sweet and quick.",
    });
  });
  it("does not take a number of pieces for a number of people", () => {
    const y = (recipeYield: unknown) => { const [r] = of(read(ld({ "@type": "Recipe", name: "Buns", recipeYield, recipeInstructions: "1. Mix.\n2. Bake." })), "recipe"); return [r?.serves, r?.makes, r?.steps]; };
    expect(y("24 buns")).toEqual([undefined, "24 buns", ["Mix.", "Bake."]]);
    expect(y(6)).toEqual([6, undefined, ["Mix.", "Bake."]]);
    expect(y("Serves 4")[0]).toBe(4);
  });
});

describe("people, businesses and places", () => {
  const p = () => read(contactPage);
  it("are each found once, and the mail address and phone the page shows win over its hidden data", () => {
    const list = of(p(), "contact") as ContactOffer[];
    expect(list.map((c) => [c.title, c.role, c.emails, c.phones])).toEqual([
      ["Harbour Bakery", undefined, ["hello@bakery.example"], ["0113 496 0000"]],
      ["Maya Lind", "Head baker", ["maya@bakery.example"], []],
      ["Tom Okoro", "Shop manager", ["tom@bakery.example"], ["0113 496 0001"]],
    ]);
    expect(list[0]).toMatchObject({ business: true, address: "1 Quay Street, Leeds, LS1 1AA", site: "https://bakery.example/" });
  });
  it("fill People's own form from what is sent", () => {
    const page = p(), typed = (n: number) => {
      const send = sendOf(of(page, "contact")[n] as Offer, page.page, NOW), handed = readHanded(send?.intent, send?.data);
      expect(Object.keys(send?.data ?? {}).sort()).toEqual(["app", "back", "text", "title", "url"]);
      if (handed?.kind !== "text") throw new Error("not taken as text");
      return readTyped(handed.text, "2027-03-01").draft;
    };
    expect(typed(2)).toMatchObject({ name: "Tom Okoro", role: "Shop manager", emails: [{ value: "tom@bakery.example" }], phones: [{ value: "0113 496 0001" }], links: [{ value: "https://hall.example/spring" }] });
    expect(typed(0)).toMatchObject({ name: "Harbour Bakery", emails: [{ value: "hello@bakery.example" }], addresses: [{ value: "1 Quay Street, Leeds, LS1 1AA" }], links: [{ value: "https://bakery.example/" }] });
  });
  it("fill Trips' own form: a place from the page, a hotel as a stay, and a business taken to a trip", () => {
    const page = p(), place = of(page, "place") as PlaceOffer[];
    expect(place).toEqual([{ kind: "place", title: "Market stall", name: "Market stall", seen: true, sort: "venue", address: "Stall 14, Market Hall, Vicar Lane, Leeds LS2 7HY" }]);
    const taken = (o: Offer, as?: "place") => { const s = sendOf(o, page.page, NOW, as); return s?.intent === "share.text" ? readBooking(s.data.text) : null; };
    expect(taken(place[0] as Offer)).toMatchObject({ title: "Market stall", place: "Stall 14, Market Hall, Vicar Lane, Leeds LS2 7HY" });
    expect(taken(of(page, "contact")[0] as Offer, "place")).toMatchObject({ title: "Harbour Bakery", place: "1 Quay Street, Leeds, LS1 1AA", phone: "0113 496 0000" });
    const hotel = read(ld({ "@type": "Hotel", name: "Hotel Lune", telephone: "+33 1 23 45 67 89", address: "5 Rue des Quais, Lyon" }));
    expect(taken(hotel.offers[0] as Offer)).toMatchObject({ type: "stay", title: "Hotel Lune", place: "5 Rue des Quais, Lyon", phone: "+33 1 23 45 67 89" });
  });
  it("leave out the author of an article, the company behind the site, links that are no contact, and what stands in menus", () => {
    const html = ld([{ "@type": "NewsArticle", headline: "Tides", author: { "@type": "Person", name: "Ann Pell", email: "ann@paper.example" } }, { "@type": "Organization", name: "Paper Ltd", telephone: "+44 113 000 0000" }, { "@type": "Person", name: "Just A Name" }],
      `<nav><a href="tel:01134960000">Call</a></nav><main><h1>Tides</h1><a href="mailto:">x</a><a href="mailto:not an address">x</a><a href="tel:abc">x</a><a href="tel:12">x</a></main>`);
    expect(read(html).offers).toEqual([]);
  });
  it("take no name that the page does not give: a heading over a form of contact is not one", () => {
    const [c] = of(read(`<body><main><section><h2>Contact us</h2><a href="mailto:post@somewhere.example">Email us</a></section></main></body>`), "contact");
    expect(c).toEqual({ kind: "contact", title: "post@somewhere.example", emails: ["post@somewhere.example"], phones: [], business: false });
    const table = read(`<body><table><tr><th>Name</th><th>Job</th><th>Mail</th></tr><tr><td>Ida Berg</td><td>Cook</td><td><a href="mailto:ida@x.example">mail</a></td></tr><tr><td>Leo Ng</td><td>Host</td><td><a href="mailto:leo@x.example">mail</a></td></tr></table></body>`);
    expect((of(table, "contact") as ContactOffer[]).map((x) => [x.name, x.role])).toEqual([["Ida Berg", "Cook"], ["Leo Ng", "Host"]]);
  });
});

describe("tables, and a page with nothing", () => {
  it("lists a table by its caption and size; no other app takes one yet", () => {
    const page = read(contactPage), [t] = of(page, "table");
    expect(t?.title).toBe("Opening hours"); expect(detailLines(t as Offer, NOW)).toEqual(["3 columns, 3 rows"]);
    expect(sendOf(t as Offer, page.page, NOW)).toBeNull();
  });
  it("finds nothing where there is nothing, and no answer in what is none", () => {
    expect(read("<head><title>Empty</title></head><body><main><h1>Hello</h1><p>Words.</p></main></body>").offers).toEqual([]);
    for (const x of [null, undefined, 3, "x", [], {}, { v: 2 }, { v: 1 }, { v: 1, url: 7 }, { v: 1, url: "https://a.example/", failed: true }]) expect(readOffers(x, [], NOW)).toBeNull();
    for (const x of [{ things: 3 }, { things: [null, 3, "x", { "@type": 5 }] }, { links: {}, addresses: "x", times: { a: 1 } }]) expect(readOffers({ v: 1, url: "https://a.example/", ...x }, [], NOW)?.offers).toEqual([]);
  });
  it("narrows a list by words in any row, whatever their accents", () => {
    const o: Offer = { kind: "event", title: "Café concert", where: "Otley" };
    expect([matches(o, "cafe otl", NOW), matches(o, "cafe hull", NOW)]).toEqual([true, false]);
  });
});

describe("a page that lies, is broken or is huge", () => {
  it("mends the usual slips in its data, and skips what is beyond that", () => {
    const good = JSON.stringify(event({ startDate: "2027-05-01" }));
    for (const x of [`<!-- ${good} -->`, `//<![CDATA[\n${good}\n//]]>`, good.replace("Fair", "Fair\n"), good.replace("}", ",}")]) expect(of(read(ld(x)), "event")[0]?.title, x).toBe("Fair");
    expect(read(ld("{ not json", `<script type="application/ld+json">${good}</script>`)).offers).toHaveLength(1);
  });
  it("sends only text: markup, control characters and turned-round letters are gone from every field", () => {
    const bad = `<img src=x onerror=alert(1)>Fair\u0000\u202e\u200b &lt;script&gt;alert(1)&lt;/script&gt;<script>alert(2)</script>`;
    const page = read(ld({ "@graph": [event({ name: bad, startDate: "2027-05-01", location: bad, description: bad, url: "javascript:alert(1)" }), { "@type": "Person", name: bad, email: "javascript:alert(1)", telephone: "<b>1</b>", url: "javascript:alert(1)", address: `${bad} 12 Road` }] }));
    const all = JSON.stringify(page.offers.map((o) => sendOf(o, page.page, NOW)));
    expect(page.offers).toHaveLength(2);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what must not be there
    expect(all).not.toMatch(/<img|onerror|javascript:|[\u0000-\u001f\u200b\u202e]/);
    expect(page.offers[0]?.title).toBe("Fair <script>alert(1)</script> alert(2)"); // letters, never markup: it is only ever text
  });
  it("cuts fields of a megabyte, stays under what an engine sends back, and never sends more than an intent takes", () => {
    const mb = "é".repeat(1_000_000 / 4), html = ld([event({ name: mb, description: mb, startDate: mb }), ...Array.from({ length: 100 }, (_, n) => ({ "@type": "Recipe", name: `R${n} ${mb.slice(0, 900)}`, recipeInstructions: mb.slice(0, 900) }))]);
    const raw = answer(html);
    expect(new TextEncoder().encode(JSON.stringify(raw)).length).toBeLessThan(1_000_000);
    const p = read(html), [e] = of(p, "event"), send = sendOf(e as Offer, p.page, NOW), bytes = (v: unknown) => new TextEncoder().encode(String(v)).length;
    if (send?.intent !== "create.event") throw new Error("no event");
    expect(bytes(send.data.title)).toBeLessThanOrEqual(500); expect(bytes(send.data.notes)).toBeLessThanOrEqual(20_000); expect(bytes(JSON.stringify(send.data.back))).toBeLessThanOrEqual(4096);
    expect(p.offers.length).toBeLessThanOrEqual(25);
  });
  it("skips data too large to read and data that goes round in circles", () => {
    expect(read(ld(JSON.stringify(event({ description: "x".repeat(OFFER_LOOK.tag) })))).offers).toEqual([]);
    const deep = `${'{"@type":"Event","name":"Deep","subEvent":'.repeat(500)}1${"}".repeat(500)}`;
    expect(read(ld(deep)).offers.length).toBeLessThan(20);
    expect(of(read(ld({ "@graph": [{ "@id": "#a", "@type": "Event", name: "Loop", location: { "@id": "#b" } }, { "@id": "#b", "@type": "Place", name: "Here", address: { "@id": "#a" } }] })), "event")[0]?.title).toBe("Loop");
  });
  it("does nothing with an address that carries a sign-in, and leaves one it can't use out", () => {
    const p = read(eventPage);
    expect(JSON.stringify(p.offers.map((o) => sendOf(o, p.page, NOW)))).not.toMatch(/sessionid|utm_/);
    expect(sendOf(p.offers[0] as Offer, { url: "", title: "x" }, NOW)).toBeNull();
    expect(offerText(p.offers[0] as EventOffer, p.page, NOW, GB)).toBe("Spring workshop\nSat 27 Mar, 10:00 to 12:00\nHarbour Hall, 1 Quay Street, Leeds, LS1 1AA, United Kingdom\nhttps://hall.example/spring");
  });
  it("cuts text by bytes and never inside a letter", () => {
    expect(cutBytes("aé€", 3)).toBe("aé"); expect(cutBytes("🙂🙂", 5)).toBe("🙂");
    expect(plainText("a<br>b &amp;amp; &#x1F642; &#0; &nope;", 100)).toBe("a\nb &amp; 🙂 &nope;");
  });
});

describe("a subscription or a bill", () => {
  const bill = (body: string, url = "https://www.tunes.example/account?token=9&lang=en", title = "Tunes") => {
    const raw = answer(`<html lang="en-IN"><head><title>${title}</title></head><body>${body}</body></html>`);
    document.documentElement.lang = "en-IN";
    const words = shopPage(run(shopScript()), url), found = words && billOn(words, { today: "2027-03-01" }), p = readOffers({ ...raw, url }, [], NOW, found);
    if (!p) throw new Error("not read");
    return p;
  };
  /** What Bills itself makes of what is sent. */
  const inBills = (p: PageOffers) => { const [o] = of(p, "bill"), sent = o && sendOf(o, p.page, NOW); return sent && readPageBill({ ...sent, from: "dev.mini.browser" }, "2027-03-01"); };
  const PLANS = "<nav>Sign in ₹1/month</nav><h1>Plans</h1><section><h2>Solo</h2><p>₹119 / month</p></section><section><h2>Family</h2><p>₹179 / month</p></section><footer>Next payment 5 January 2020</footer>";

  it("with several plans goes to Bills with all of them, and says that the choice is made there", () => {
    const p = bill(PLANS, "https://www.tunes.example/plans"), [o] = of(p, "bill");
    expect(detailLines(o as Offer, NOW, GB)).toEqual(["2 prices on this page. You choose yours in Bills."]);
    expect(offerText(o as Exclude<Offer, { kind: "table" }>, p.page, NOW, GB)).toBe("Tunes\nSolo: ₹119 every month\nFamily: ₹179 every month\nhttps://www.tunes.example/plans");
    expect(inBills(p)).toMatchObject({ name: "Tunes", site: "tunes.example", watch: "https://www.tunes.example/plans", prices: [{ plan: "Solo", amount: 11900 }, { plan: "Family", amount: 17900 }] });
  });
  it("of the person's own is handed on with its day, and with nothing else that stands on the page", () => {
    const p = bill("<h1>Your plan</h1><p>Solo</p><p>₹119 per month</p><dl><dt>Next payment</dt><dd>5 April 2027</dd></dl><p>Ann Example, ann@mail.example</p><p>Visa ending in 4242</p><p>Customer 123456789012</p>"), [o] = of(p, "bill");
    expect(detailLines(o as Offer, NOW, GB)).toEqual(["₹119 every month", "Next payment Mon 5 Apr"]);
    const sent = sendOf(o as Offer, p.page, NOW);
    expect(Object.keys((sent as { data: object }).data).sort()).toEqual(["next", "prices", "title", "url"]);
    expect(JSON.stringify(sent)).not.toMatch(/4242|Ann|1234567|token/);
    expect(inBills(p)).toMatchObject({ next: "2027-04-05", url: "https://www.tunes.example/account?lang=en" });
    expect(inBills(p)?.watch).toBeUndefined();
  });
  it("to pay once says what and by when, and a trial says when it ends", () => {
    expect(detailLines(of(bill("<h1>Your bill</h1><p>Amount due: ₹1,240.50</p><p>Due date: 10 March 2027</p>"), "bill")[0] as Offer, NOW, GB)).toEqual(["₹1,240.50 to pay", "Due Wed 10 Mar"]);
    expect(detailLines(of(bill("<p>₹119 per month</p><p>Your free trial ends on 24 March 2027</p>"), "bill")[0] as Offer, NOW, GB)).toEqual(["₹119 every month", "Free trial until Wed 24 Mar"]);
  });
  it("is not there on a page that sells a thing once", () => {
    expect(of(bill("<h1>Desk lamp</h1><p>₹1,299</p><p>EMI from ₹217/month</p><button>Add to cart</button>"), "bill")).toEqual([]);
  });
});
