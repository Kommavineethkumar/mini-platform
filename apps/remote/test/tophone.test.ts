import { describe, expect, it } from "vitest";
import {
  DONE_KEEP_MS, KEEP_MS, MAX_ITEMS, NAME_MAX, TEXT_MAX, TITLE_MAX, URL_MAX,
  checkLink, cleanText, emptyToPhone, heldItem, hold, linesOf, markDone, markSeen, newItemId, nextExpiry, parseToPhone, parseToPhoneWire,
  phoneWord, reachOf, readShare, siteOf, takeBack, takeToPhone, toPhoneCommand, toPhoneItem, unexpired, webLink, whereItIs, withTicks,
  type PhoneItem, type SendItem, type ToPhone,
} from "../src/tophone";
import { normalizeSnapshot } from "../src/model";

const NOW = 1_800_000_000_000;
const link = (id: string, over: Partial<Extract<PhoneItem, { kind: "link" }>> = {}): PhoneItem => ({ id, kind: "link", title: "Ferry times", url: "https://ferry.example/times", from: "Browser", at: NOW, ...over });
const text = (id: string, body = `list ${id}`, over: Partial<Extract<PhoneItem, { kind: "text" }>> = {}): PhoneItem => ({ id, kind: "text", title: "Packing list", text: body, from: "Notes", at: NOW, ...over });

describe("only a plain web address is a link", () => {
  it("takes http and https, and says why not otherwise", () => {
    expect(checkLink(" https://ferry.example/times?day=fri#a ")).toEqual({ ok: true, url: "https://ferry.example/times?day=fri#a" });
    expect(webLink("http://192.168.1.4:8080/x")).toBe("http://192.168.1.4:8080/x");
    for (const bad of [
      "javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<b>x</b>", "file:///etc/passwd", "mini://open?app=x", "tel:+100", "intent://x#Intent;end",
      "//ferry.example", "ferry.example", "https:ferry.example", "https:///ferry.example", "https://", "https://a b.example", "https://ferry.example/a b",
      "https://ferry.example\\@elsewhere.test", "https://ferry.example/\u202Egpj.exe", "https://ferry.example/\nx", "", null, undefined, 7, {}, ["https://ferry.example"],
    ]) expect(checkLink(bad), String(bad)).toEqual({ ok: false, why: "not-web" });
    // What is before the @ reads as the site and is not.
    expect(checkLink("https://bank.example@elsewhere.test/pay")).toEqual({ ok: false, why: "sign-in" });
    expect(checkLink("https://me:secret@ferry.example")).toEqual({ ok: false, why: "sign-in" });
  });
  it("refuses a long address rather than cutting it, also one that grows when it is written out", () => {
    const base = "https://ferry.example/";
    expect(webLink(base + "a".repeat(URL_MAX - base.length))).toHaveLength(URL_MAX);
    expect(checkLink(base + "a".repeat(URL_MAX))).toEqual({ ok: false, why: "too-long" });
    expect(checkLink(base + "é".repeat(500))).toEqual({ ok: false, why: "too-long" });
  });
  it("names the site as the browser reads it, so a look-alike shows as what it is", () => {
    expect(siteOf("https://www.ferry.example/x")).toBe("ferry.example");
    expect(siteOf(webLink("https://аpple.com/") ?? "")).toMatch(/^xn--/);
    expect(siteOf("nonsense")).toBe("");
  });
});

describe("text is kept as text, and small", () => {
  it("keeps the lines, drops hidden and direction characters, and keeps an emoji whole", () => {
    expect(cleanText("\uFEFF\n\nOne\r\n  Two\t.\u0000\u202E \u200Bthree  \n\n\n\n\n\nfour 👩‍👩‍👧\n\n")).toEqual({ text: "One\n  Two\t. three\n\n\nfour 👩‍👩‍👧", cut: false });
    expect(cleanText("<img src=x onerror=alert(1)>").text).toBe("<img src=x onerror=alert(1)>");
    expect(cleanText(7)).toEqual({ text: "", cut: false });
  });
  it("cuts at the limit and says so, never in the middle of a character, and quickly", () => {
    expect(cleanText("x".repeat(TEXT_MAX))).toMatchObject({ cut: false });
    const long = cleanText(`${"x".repeat(TEXT_MAX - 1)}😀 end`);
    expect(long).toEqual({ text: "x".repeat(TEXT_MAX - 1), cut: true });
    const t = performance.now();
    expect(cleanText(`${" ".repeat(3_000_000)}x`).cut).toBe(true);
    expect(cleanText("a ".repeat(1_500_000)).text.length).toBeLessThanOrEqual(TEXT_MAX);
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

describe("what an app sent, read as untrusted", () => {
  it("a page is its address and title; its excerpt and anything else stay here", () => {
    const r = readShare("share.url", { url: "https://ferry.example/times", title: " Ferry\n times ", excerpt: "private words", back: { view: "main" }, extra: 1 }, "dev.mini.browser", "tp_1");
    expect(r).toEqual({ ok: true, item: { id: "tp_1", kind: "link", app: "dev.mini.browser", title: "Ferry times", url: "https://ferry.example/times" } });
    expect(readShare("share.url", { url: "https://ferry.example/times" }, undefined, "tp_1")).toMatchObject({ item: { title: "ferry.example", app: "" } });
  });
  it("a text is its title and words; one that is only an address goes as a link", () => {
    expect(readShare("share.text", { text: "# Packing list\n- [ ] Socks\n- [x] Tent", title: "Packing list" }, "dev.mini.notes", "tp_1"))
      .toEqual({ ok: true, item: { id: "tp_1", kind: "text", app: "dev.mini.notes", title: "Packing list", text: "# Packing list\n- [ ] Socks\n- [x] Tent" } });
    expect(readShare("share.text", { text: "- [ ] Socks\n- [ ] Tent" }, "x", "tp_1")).toMatchObject({ item: { title: "Socks" } });
    expect(readShare("share.text", { text: " https://ferry.example/times " }, "x", "tp_1")).toMatchObject({ item: { kind: "link", url: "https://ferry.example/times" } });
    expect(readShare("share.text", { text: "x".repeat(TEXT_MAX + 5), title: "t".repeat(400) }, "x", "tp_1")).toMatchObject({ item: { cut: true, text: "x".repeat(TEXT_MAX), title: `${"t".repeat(TITLE_MAX - 1)}…` } });
  });
  it("refuses in plain words what is not a web link or has no words", () => {
    for (const [intent, data] of [["share.url", { url: "javascript:alert(1)" }], ["share.url", {}], ["share.url", null], ["share.text", { text: "  \n " }], ["share.text", { text: { a: 1 } }], ["share.file", { path: "/etc/passwd" }]] as const) {
      const r = readShare(intent, data, "x", "tp_1");
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toMatch(/not sent|nothing was sent/);
    }
    expect(readShare("share.url", { url: "https://a.example" }, "<script>", "tp_1")).toMatchObject({ item: { app: "" } });
  });
});

describe("the few held items", () => {
  it("keeps the newest, the same thing once, and no more than the limit", () => {
    let s = emptyToPhone();
    for (let i = 0; i < MAX_ITEMS + 3; i++) s = hold(s, text(`t${i}`));
    expect(s.items.map((x) => x.id)).toEqual(["t7", "t6", "t5", "t4", "t3"]);
    s = hold(s, text("again", "list t5"));
    expect(s.items.map((x) => x.id)).toEqual(["again", "t7", "t6", "t4", "t3"]);
  });
  it("is seen once, by the first phone, and done takes it away and remembers it", () => {
    let s = hold(hold(emptyToPhone(), link("a")), text("b"));
    s = markSeen(s, "a", "iPhone", NOW + 1);
    expect(markSeen(s, "a", "iPad", NOW + 2)).toBe(s);
    expect(s.items[1]).toMatchObject({ id: "a", seen: { phone: "iPhone", at: NOW + 1 } });
    s = markDone(s, "a", "iPhone", NOW + 3);
    expect(s).toMatchObject({ items: [{ id: "b" }], done: [{ id: "a", phone: "iPhone" }] });
    expect(markDone(s, "a", "iPhone", NOW + 4)).toBe(s);
    expect(markSeen(s, "nope", "iPhone", NOW)).toBe(s);
    expect(takeBack(s, "nope")).toBe(s);
    expect(takeBack(s, "b").items).toEqual([]);
  });
  it("lets go after three days, and of anything dated from far in the future", () => {
    const s: ToPhone = { v: 1, items: [link("a"), text("b", "b", { at: NOW + 1000 }), text("c", "c", { at: NOW + 10 * KEEP_MS })], done: [{ id: "z", phone: "iPhone", at: NOW }] };
    expect(nextExpiry(s)).toBe(NOW + DONE_KEEP_MS);
    expect(unexpired(s, NOW + 10).items.map((x) => x.id)).toEqual(["a", "b"]);
    expect(unexpired(s, NOW + KEEP_MS)).toEqual({ v: 1, items: [s.items[1]], done: [] });
    const fresh = { ...s, items: s.items.slice(0, 2) };
    expect(unexpired(fresh, NOW + 10)).toBe(fresh);
    expect(nextExpiry(emptyToPhone())).toBeNull();
  });
});

describe("what crosses, checked again on arrival", () => {
  const digest: ToPhone = { v: 1, items: [link("a", { seen: { phone: "iPhone", at: NOW } }), text("b", "- [ ] Socks", { cut: true })], done: [{ id: "z", phone: "iPhone", at: NOW }] };
  it("goes in a status item of its own and comes out of the snapshot's top bar", () => {
    expect(parseToPhone(JSON.parse(JSON.stringify(digest)))).toEqual(digest);
    const other = { appId: "dev.mini.focus", appName: "Focus", icon: "clock" };
    expect(takeToPhone([other, toPhoneItem(digest)])).toEqual({ digest, rest: [other] });
    const s = normalizeSnapshot({ version: 1, shell: { statusItems: [toPhoneItem(digest), other] } });
    expect(s.tophone).toEqual(digest);
    expect(s.shell.statusItems).toEqual([other]);
    expect(normalizeSnapshot({}).tophone).toBeNull();
  });
  it("drops what is hostile or malformed and cuts what is oversized", () => {
    expect(parseToPhone({ v: 2, items: [] })).toBeNull();
    expect(parseToPhone({ v: 1 })).toBeNull();
    const p = parseToPhone({ v: 1, done: "x", items: [
      { ...link("ok"), title: "x".repeat(9999), from: "y".repeat(9999), at: "soon", extra: { a: 1 } },
      { ...link("js"), url: "javascript:alert(1)" },
      { ...text("empty"), text: " " },
      { ...text("bad id") },
      { ...text("late", "x".repeat(99_999)) },
      { ...link("sixth") },
    ] });
    expect(p?.items.map((x) => x.id)).toEqual(["ok", "late"]);
    expect(p?.items[0]).toEqual({ id: "ok", kind: "link", title: `${"x".repeat(TITLE_MAX - 1)}…`, url: "https://ferry.example/times", from: `${"y".repeat(NAME_MAX - 1)}…`, at: 0 });
    expect(p?.items[1]).toMatchObject({ cut: true });
    expect(p?.done).toEqual([]);
    expect(parseToPhone({ v: 1, items: [{ ...link("a"), kind: "html", html: "<b>" }] })?.items).toEqual([]);
  });
  it("the most that can be held stays small on the wire", () => {
    let s = emptyToPhone();
    for (let i = 0; i < 20; i++) s = hold(s, text(newItemId(), "x".repeat(TEXT_MAX) + i));
    expect(JSON.stringify(toPhoneItem(s)).length).toBeLessThan(MAX_ITEMS * (TEXT_MAX + 600));
  });
});

describe("the wire: who may say what", () => {
  const item: SendItem = { id: "tp_1", kind: "link", app: "dev.mini.browser", title: "Ferry times", url: "https://ferry.example/times" };
  it("this computer sends and takes back; it goes as a core focus that opens nothing", () => {
    const w = { tophone: 1 as const, kind: "send" as const, item };
    expect(parseToPhoneWire(w, false)).toEqual(w);
    expect(parseToPhoneWire({ tophone: 1, kind: "takeback", id: "tp_1" }, false)).toEqual({ tophone: 1, kind: "takeback", id: "tp_1" });
    expect(toPhoneCommand(w)).toEqual({ op: "focus_app", appId: "core", viewId: "tophone", openIfClosed: false, target: "host", params: w });
  });
  it("a paired phone only says seen or done; it can never put something on, or take something back from, another phone", () => {
    expect(parseToPhoneWire({ tophone: 1, kind: "send", item }, true)).toBeNull();
    expect(parseToPhoneWire({ tophone: 1, kind: "takeback", id: "tp_1" }, true)).toBeNull();
    expect(parseToPhoneWire({ tophone: 1, kind: "seen", id: "tp_1", phone: "iPhone\u202E", item }, true)).toEqual({ tophone: 1, kind: "seen", id: "tp_1", phone: "iPhone" });
    expect(parseToPhoneWire({ tophone: 1, kind: "done", id: "tp_1" }, true)).toEqual({ tophone: 1, kind: "done", id: "tp_1", phone: "your phone" });
    expect(parseToPhoneWire({ tophone: 1, kind: "seen", id: "tp_1", phone: "iPhone" }, false)).toBeNull();
  });
  it("a paired phone says which one it opened, and only this computer asks to take what is on screen", () => {
    expect(parseToPhoneWire({ tophone: 1, kind: "open", id: "a", phone: "iPhone", text: "x" }, true)).toEqual({ tophone: 1, kind: "open", id: "a", phone: "iPhone" });
    expect(parseToPhoneWire({ tophone: 1, kind: "open", id: "a", phone: "iPhone" }, false)).toBeNull();
    expect(parseToPhoneWire({ tophone: 1, kind: "take" }, false)).toEqual({ tophone: 1, kind: "take" });
    expect(parseToPhoneWire({ tophone: 1, kind: "take" }, true)).toBeNull();
  });
  it("keeps the way back for the shell, and what is held for the phone goes without it", () => {
    const back = { view: "main", params: { noteId: "n1" } }, w = parseToPhoneWire({ tophone: 1, kind: "send", item: { id: "a", kind: "text", title: "T", text: "x", app: "dev.mini.notes", back } }, false);
    expect(w).toMatchObject({ item: { back } });
    expect(w?.kind === "send" && JSON.stringify(heldItem(w.item, "Notes", 1))).not.toContain("n1");
  });
  it("ignores anything else", () => {
    for (const bad of [null, [], "x", {}, { tophone: 2, kind: "send", item }, { tophone: 1, kind: "opened", id: "a" }, { tophone: 1, kind: "send" }, { tophone: 1, kind: "send", item: { ...item, url: "file:///x" } }, { tophone: 1, kind: "takeback", id: "../x" }]) {
      expect(parseToPhoneWire(bad, false)).toBeNull();
      expect(parseToPhoneWire(bad, true)).toBeNull();
    }
    // What the sender claims about time, name or having been seen is not taken.
    const w = parseToPhoneWire({ tophone: 1, kind: "send", item: { ...item, from: "Mini", at: 9e15, seen: { phone: "x", at: 1 } } }, false);
    expect(w).toEqual({ tophone: 1, kind: "send", item });
    if (w?.kind === "send") expect(heldItem(w.item, "Browser", NOW)).toEqual({ id: "tp_1", kind: "link", title: "Ferry times", url: "https://ferry.example/times", from: "Browser", at: NOW });
  });
});

describe("what the computer says", () => {
  it("knows which phones can show it, from how they were paired", () => {
    expect(reachOf(null)).toBe("unknown");
    expect(reachOf({ devices: [], scope: "full" })).toBe("none");
    const one = [{ id: "d" }];
    expect([undefined, "full", "read_only", "approvals_only", "selected_apps"].map((scope) => reachOf({ devices: one, ...(scope ? { scope } : {}) }))).toEqual(["yes", "yes", "quiet", "cannot", "cannot"]);
  });
  it("in one plain sentence", () => {
    expect(whereItIs({}, "yes")).toBe("On its way. It shows when your phone opens Mini.");
    expect(whereItIs({ seen: { phone: "iPhone", at: 1 } }, "yes")).toBe("Seen on iPhone.");
    expect(whereItIs({}, "yes", "15:57")).toBe("On its way. Open Mini on your phone by 15:57 to see it.");
    expect(whereItIs({}, "none")).toBe("No phone is paired now. Kept here for the next one you pair.");
    expect(phoneWord("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iPhone");
    expect(phoneWord("Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari")).toBe("Android phone");
    expect(phoneWord("")).toBe("your phone");
  });
});

describe("a list on the phone", () => {
  const list = "Trip\n- [ ] Socks\n  - [x] Wool\n* [ ] Tent\n- plain\n- [ ]\n[ ] no";
  it("reads - [ ] lines as boxes, with the person's own ticks over them", () => {
    expect(linesOf(list, [1, 2])).toEqual([
      { text: "Trip" }, { text: "Socks", box: { indent: 0, done: true } }, { text: "Wool", box: { indent: 1, done: false } }, { text: "Tent", box: { indent: 0, done: false } },
      { text: "- plain" }, { text: "- [ ]" }, { text: "[ ] no" },
    ]);
  });
  it("reads a heading without its marks, and a tag as it is", () => {
    expect(linesOf("## Food\n#shop\n- [ ] Tea")).toEqual([{ text: "Food", head: true }, { text: "#shop" }, { text: "Tea", box: { indent: 0, done: false } }]);
  });
  it("puts the ticks in what is copied, and changes nothing else", () => {
    expect(withTicks(list, [1, 2, 4, 99])).toBe("Trip\n- [x] Socks\n  - [ ] Wool\n* [ ] Tent\n- plain\n- [ ]\n[ ] no");
    expect(withTicks(list, [])).toBe(list);
  });
});
