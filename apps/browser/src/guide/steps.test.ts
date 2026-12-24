import { describe, expect, it } from "vitest";
import type { Press } from "./listen";
import { add, addressWords, dropStep, guideAddress, joinStep, label, MAX_STEPS, moveStep, NAME_MAX, openStep, partAround, pickShot, placeIn, said, sameWords, sentence, shows, suggestTitle, wentThere, type Did, type Guide, type Step } from "./steps";

let no = 0;
const press = (by: Partial<Press> = {}): Press => ({
  id: `p${++no}`, kind: "press", t: 1000 + no * 5000, name: "Book a room", role: "button", field: "", near: "", picked: "", rect: { x: 100, y: 200, w: 80, h: 30 }, fixed: false,
  sx: 0, sy: 0, vw: 1000, vh: 600, n: 1, host: "", newTab: false, on: null, seen: true, doc: "d1", url: "https://hall.example/", ...by,
});
const run = (...ps: Press[]) => ps.reduce<Did[]>((l, p) => add(l, p), []);
const texts = (...ps: Press[]) => run(...ps).map((d) => d.text);
const one = (by: Partial<Press>) => texts(press(by))[0];

describe("a page's words", () => {
  it("are one short plain line, whatever the page put in them", () => {
    expect(said("  Book\n\ta \u0000room\u202e \u200b ")).toBe("Book a room");
    expect(said("He said “go” and \"stop\"")).toBe("He said ’go’ and ’stop’");
    expect([...said("word ".repeat(400))].length).toBeLessThanOrEqual(NAME_MAX + 1);
    expect(said("<img src=x onerror=alert(1)>")).toBe("<img src=x onerror=alert(1)>");
    expect(said("\ue001")).toBe(""); expect(said("• · |")).toBe(""); expect(said("+")).toBe("+");
  });
  it("lose the addresses and numbers of people", () => {
    expect(said("Signed in as rosa.marsh@elmfield.example")).toBe("Signed in as …");
    expect(one({ name: "rosa.marsh@elmfield.example" })).toBe("Press the marked button");
    expect(one({ name: "Call 020 7946 0958" })).toBe("Press “Call …”");
  });
  it("a field's label loses its star and colon", () => { expect([label("Email *"), label("* City:"), label("Phone (required)")]).toEqual(["Email", "City", "Phone"]); });
});

describe("sentences", () => {
  it.each<[string, Partial<Press>]>([
    ["Press “Book a room”", {}],
    ["Press “Book” for “Garden room”", { name: "Book", near: "Garden room" }],
    ["Press “Map”, which opens maps.example in a new tab", { name: "Map", role: "link", host: "www.maps.example", newTab: true }],
    ["Open the “Prices” tab", { name: "Prices", role: "tab" }],
    ["Choose “Duplicate”", { name: "Duplicate", role: "menuitem" }],
    ["Open “More filters”", { name: "More filters", role: "summary", on: false }],
    ["Turn on “Reminders”", { name: "Reminders", role: "switch", on: false }],
    ["Press the marked link", { name: "", role: "link" }],
    ["Choose “Lisbon” in “City”", { kind: "pick", role: "select", name: "City", picked: "Lisbon" }],
    ["Choose what fits in “Expires”", { kind: "pick", role: "select", name: "Expires" }],
    ["Tick “I agree”", { kind: "check", role: "checkbox", name: "I agree *", on: true }],
    ["Untick “Send me news”", { kind: "check", role: "checkbox", name: "Send me news", on: false }],
    ["Tick “Balcony”", { role: "checkbox", name: "Balcony", on: false }],
    ["Choose “Morning” for “Time of day”", { kind: "check", role: "radio", name: "Morning", near: "Time of day", on: true }],
    ["Type your email in “Email address”", { kind: "type", field: "email", name: "Email address:" }],
    ["Type your password", { kind: "type", field: "password", name: "" }],
    ["Type your card details in “Card number”", { kind: "type", field: "card", name: "Card number" }],
    ["Choose a date in “Arrival”", { kind: "type", field: "date", name: "Arrival" }],
    ["Fill in “Reason”, then press Enter", { kind: "enter", field: "text", name: "Reason" }],
    ["Use the “Calendar” part of the page", { kind: "frame", role: "frame", name: "Calendar" }],
  ])("%s", (says, by) => { expect(one(by)).toBe(says); });
});

describe("presses into steps", () => {
  const at = (t: number, by: Partial<Press> = {}) => press({ t, ...by });
  it("a double press is one, more are counted, and slower ones too", () => {
    expect(texts(at(0), at(200))).toEqual(["Press “Book a room”"]);
    expect(texts(at(0), at(200), at(400))).toEqual(["Press “Book a room” 3 times"]);
    expect(texts(at(0), at(900))).toEqual(["Press “Book a room” twice"]);
    expect(texts(at(0), at(200, { rect: { x: 400, y: 200, w: 80, h: 30 } }))).toHaveLength(2);
    expect(texts(at(0), at(200, { doc: "d2" }))).toHaveLength(2);
  });
  it("pressing a field, filling it and Enter are one step, with the place it had before", () => {
    const f = { name: "Search", field: "search" as const, role: "" };
    const [d, ...rest] = run(at(0, { ...f, kind: "maybe", n: 3 }), at(500, { ...f, kind: "type", n: 9, rect: { x: 100, y: 260, w: 80, h: 30 } }), at(900, { ...f, kind: "enter" }), at(1500, { ...f, kind: "maybe" }));
    expect(rest).toEqual([]);
    expect(d).toMatchObject({ kind: "type", text: "Type what you are looking for in “Search”, then press Enter", press: { n: 3, rect: { y: 200 } } });
  });
  it("only the last choice counts, and a tick taken back is none", () => {
    const city = { kind: "pick" as const, role: "select", name: "City" }, part = { kind: "check" as const, role: "radio", near: "Time of day", on: true };
    expect(texts(press({ ...city, picked: "Porto" }), press({ ...city, picked: "Lisbon" }))).toEqual(["Choose “Lisbon” in “City”"]);
    expect(texts(press({ ...part, name: "Morning" }), press({ ...part, name: "Evening", rect: { x: 300, y: 200, w: 60, h: 20 } }))).toEqual(["Choose “Evening” for “Time of day”"]);
    expect(texts(press({ kind: "check", role: "checkbox", name: "Ok", on: true }), press({ kind: "check", role: "checkbox", name: "Ok", on: false }))).toEqual([]);
  });
  it("holds no more than it can", () => {
    let l: Did[] = [];
    for (let i = 0; i < MAX_STEPS + 20; i++) l = add(l, press({ name: `Thing ${i}` }));
    expect(l).toHaveLength(MAX_STEPS);
  });
});

describe("opening a page", () => {
  it("gives an address without searches, sessions or people", () => {
    expect(openStep("o", "https://www.hall.example/rooms/?session=abc&email=rosa%40x.example#top", 1)).toMatchObject({ text: "Open hall.example/rooms", link: { url: "https://www.hall.example/rooms/" } });
    expect(guideAddress("https://user:secret@hall.example/a")).toBe("https://hall.example/a");
    expect(guideAddress("https://hall.example/u/rosa@marsh.example/bookings")).toBe("https://hall.example/");
    expect(guideAddress("https://hall.example/b/9f8e7d6c5b4a39281706f5e4d3c2b1a0")).toBe("https://hall.example/");
    expect(guideAddress("https://hall.example/how-to-book-a-room-in-2026-for-clubs")).toBe("https://hall.example/how-to-book-a-room-in-2026-for-clubs");
    expect([guideAddress("javascript:alert(1)"), guideAddress("nonsense"), addressWords("")]).toEqual(["", "", ""]);
    expect(openStep("o", "mini://history", 1)).toBeNull();
  });
  it("is a step only when no press led there", () => {
    const list = run(press({ t: 10_000 })), was = { url: "https://hall.example/", born: 1000 };
    expect(wentThere(list, 10_200, was, "https://hall.example/book")).toBe(false);
    expect(wentThere(list, 40_000, was, "https://hall.example/book")).toBe(true);
    expect(wentThere(list, 40_000, was, was.url)).toBe(false);
    expect(wentThere(list, 40_000, { url: "https://a.example/", born: 38_000 }, "https://b.example/")).toBe(false);
  });
});

describe("which picture", () => {
  const area = { x: 0, y: 0, w: 1000, h: 600 }, word = (t: string, x: number, y: number) => ({ t, r: { x, y, w: 40, h: 16 } });
  const shot = (id: string, to: number, by = {}) => ({ id, doc: "d1", from: to - 50, to, n: 1, area, words: [word("Book", 105, 205)], ...by });
  it("is the last one before the press that shows the thing", () => {
    const p = press({ t: 5000, n: 4 });
    expect(pickShot([shot("a", 1000), shot("b", 4000), shot("c", 5200, { n: 5 })], p)).toMatchObject({ shot: { id: "b" }, late: false });
    // Taken around the press, of a page that had not changed when it was done: as good as before it.
    expect(pickShot([shot("a", 1000), shot("c", 5040, { n: 4 })], p)).toMatchObject({ shot: { id: "c" }, late: false });
    // The menu it is in was not open yet.
    expect(pickShot([shot("a", 1000), shot("b", 4000, { words: [word("Prices", 105, 205)] })], p)).toMatchObject({ shot: { id: "a" }, late: false });
  });
  it("owns up when none shows it, and never takes another page's", () => {
    const p = press({ t: 5000, n: 4 });
    expect(pickShot([shot("b", 4000, { area: { ...area, y: 900 }, words: [] })], p)).toMatchObject({ shot: { id: "b" }, late: true });
    expect(pickShot([shot("b", 4000, { doc: "d0" })], p)).toBeNull();
  });
  it("finds a thing that stays put while the page scrolls", () => {
    const p = press({ fixed: true, sy: 300, rect: { x: 100, y: 310, w: 80, h: 30 }, seen: false });
    expect(placeIn(p, { ...area, y: 50 })).toMatchObject({ y: 60 });
    expect(shows({ area: { ...area, y: 50 }, words: [] }, p)).toBe(true);
    expect(shows({ area: { ...area, y: 50 }, words: [] }, { ...p, fixed: false, rect: { ...p.rect, y: 900 } })).toBe(false);
  });
  it("is cut to the thing and what is around it, never through a word, and not at all when little is left out", () => {
    const words = [{ r: { x: 20, y: 40, w: 60, h: 20 } }, { r: { x: 680, y: 210, w: 60, h: 20 } }, { r: { x: 200, y: 330, w: 60, h: 20 } }], c = partAround({ x: 100, y: 200, w: 80, h: 30 }, area, words);
    expect(c).toMatchObject({ x: 0, y: 0 });
    const right = (c?.x ?? 0) + (c?.w ?? 0);
    expect(right <= 675 || right >= 745).toBe(true); expect(c?.h).toBeLessThan(400);
    // One line begins where another ends: the edge goes back to where neither is cut.
    const rows = [600, 640, 680, 720, 760].map((x, i) => ({ r: { x, y: 210 + i * 20, w: 60, h: 16 } })), e = partAround({ x: 100, y: 200, w: 80, h: 30 }, area, rows);
    expect(rows.every(({ r }) => r.x >= (e?.w ?? 0) || r.x + r.w <= (e?.w ?? 0))).toBe(true);
    // "Extra tables   +": the label at the far end of the line comes along.
    expect(partAround({ x: 860, y: 300, w: 30, h: 30 }, { ...area, w: 1600, h: 900 }, [{ r: { x: 260, y: 306, w: 50, h: 16 } }])?.x).toBeLessThanOrEqual(250);
    expect(partAround({ x: 0, y: 0, w: 900, h: 500 }, area)).toBeNull();
    const low = partAround({ x: 900, y: 560, w: 80, h: 30 }, area);
    expect(low && low.x + low.w <= 1000 && low.y + low.h <= 600).toBe(true);
  });
});

describe("the guide's name", () => {
  it("says what a page or a button says one does, else where it is", () => {
    expect(suggestTitle(run(press({ name: "Garden room" }), press({ name: "Request this booking" })), ["Garden room"], "Hall")).toBe("How to request a booking");
    expect(suggestTitle(run(press({ name: "Add to calendar" })), ["Book a room", "Thank you"], "Hall")).toBe("How to book a room");
    expect(suggestTitle(run(press({ name: "Next" })), [], "Elmfield Hall")).toBe("How to use Elmfield Hall");
  });
});

describe("editing", () => {
  const step = (id: string, by: Partial<Step> = {}): Step => ({ id, text: `Press “${id}”`, shot: `s${id}`, part: null, doc: { marks: [], cut: null, shown: [] }, ...by });
  const g: Guide = { title: "How to", steps: [step("a"), step("b"), step("c")] };
  it("moves, drops and joins steps", () => {
    expect(moveStep(g, 2, 0).steps.map((s) => s.id)).toEqual(["c", "a", "b"]);
    expect(moveStep(g, 0, -1)).toBe(g);
    expect(dropStep(g, 1).steps.map((s) => s.id)).toEqual(["a", "c"]);
    expect(joinStep(g, 1).steps).toMatchObject([{ id: "a", text: "Press “a”, then press “b”", shot: "sa" }, { id: "c" }]);
    const bare: Guide = { ...g, steps: [{ id: "o", text: "Open hall.example", part: null, doc: g.steps[0]?.doc ?? { marks: [], cut: null, shown: [] }, link: { words: "hall.example", url: "https://hall.example/" } }, step("b")] };
    expect(joinStep(bare, 1).steps).toMatchObject([{ text: "Open hall.example, then press “b”", shot: "sb", link: { words: "hall.example" } }]);
    expect(joinStep(g, 0)).toBe(g);
  });
  it("finds the same words in another picture, and leaves common ones alone", () => {
    const w = (t: string, x: number) => ({ t, r: { x, y: 0, w: 10, h: 10 } }), page = [w("Hello", 0), w("Rosa", 10), w("Marsh,", 20), w("Rosa", 30), w("Klee", 40), w("rosa", 50), w("marsh", 60)];
    expect(sameWords([{ t: "Rosa" }, { t: "Marsh" }], page).map((r) => r.map((x) => x.r.x))).toEqual([[10, 20], [50, 60]]);
    expect(sameWords([{ t: "at" }], page)).toEqual([]);
    expect(sameWords([], page)).toEqual([]);
  });
});
it("a sentence never repeats the same name as what it is for", () => { expect(sentence({ kind: "press", times: 1, press: press({ name: "Garden room", near: "Garden room" }) })).toBe("Press “Garden room”"); });
