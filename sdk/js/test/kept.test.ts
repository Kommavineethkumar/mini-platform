// `kept.items` v1: the boundary parsers every consumer (Notes) and provider (Agent, Browser) share. They never throw,
// keep only what the spec names, drop what cannot be trusted, cut what can be cut and cap every count.
import { describe, expect, it } from "vitest";
import {
  KEPT_LIMITS, atKeptPlace, boundedJson, findKeptProviders, keptLine, keptSourceOf, keptText, parseKeptAbout, parseKeptDetail, parseKeptItem, parseKeptItemInput, parseKeptList, parseKeptOpen, parseKeptPlace, parseKeptSource, parseKeptSubject,
} from "../src/kept";
import * as sdk from "../src/index";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };
const item = (o: Record<string, unknown> = {}) => ({ id: "m_1", source: "memory", title: "Prefers metric units", open: { view: "memory", params: { id: "m_1" } }, ...o });
const list = (o: Record<string, unknown> = {}) => ({ sources: [{ id: "memory", label: "Memory", icon: "agent", count: 3, private: true }], items: [item()], ...o });

describe("parseKeptList: a well-formed answer comes through as it was", () => {
  it("keeps every field the spec names, and nothing else", () => {
    const raw = list({
      items: [item({ snippet: "Use km and kg", badge: "Preference", scope: "About you", updatedAt: 1_700_000_000_000, pinned: true, extra: "x" })],
      total: 7, nextCursor: "c:2", unknown: { a: 1 },
    });
    expect(parseKeptList(raw)).toEqual({
      sources: [{ id: "memory", label: "Memory", icon: "agent", count: 3, private: true }],
      items: [{ id: "m_1", source: "memory", title: "Prefers metric units", snippet: "Use km and kg", badge: "Preference", scope: "About you", updatedAt: 1_700_000_000_000, pinned: true, open: { view: "memory", params: { id: "m_1" } } }],
      total: 7, nextCursor: "c:2",
    });
  });
  it("is exported from the package root and from @mini/sdk/kept", () => {
    expect(sdk.parseKeptList).toBe(parseKeptList);
    expect(sdk.KEPT_INTERFACE).toBe("kept.items");
  });
});

describe("parseKeptList: nonsense is null, never a throw", () => {
  it.each([
    ["undefined", undefined], ["null", null], ["a string", "{}"], ["a number", 4], ["an array", [list()]],
    ["no sources", { items: [] }], ["no items", { sources: [] }], ["sources not an array", { sources: {}, items: [] }],
    ["a class instance", new (class { sources = []; items = []; })()], ["a Map", new Map()], ["a Date", new Date()],
  ])("%s", (_name, raw) => {
    expect(parseKeptList(raw)).toBeNull();
  });
  it("an object whose getters throw", () => {
    const evil = { get sources(): unknown[] { throw new Error("boom"); }, items: [] };
    expect(() => parseKeptList(evil)).not.toThrow();
    expect(parseKeptList(evil)).toBeNull();
    const evilItem = { sources: [{ id: "a", label: "A" }], items: [{ get id(): string { throw new Error("boom"); } }] };
    expect(parseKeptList(evilItem)).toEqual({ sources: [{ id: "a", label: "A" }], items: [] });
  });
  it("a Proxy that throws on every trap", () => {
    const p = new Proxy({}, { get() { throw new Error("trap"); }, getPrototypeOf() { throw new Error("trap"); }, ownKeys() { throw new Error("trap"); } });
    expect(parseKeptList(p)).toBeNull();
    expect(parseKeptAbout(p)).toBeNull();
    expect(parseKeptSubject(p)).toBeNull();
    expect(findKeptProviders(p)).toEqual([]);
  });
});

describe("rows: drop what cannot be trusted, cut what can be cut", () => {
  const one = (o: Record<string, unknown>) => parseKeptList(list({ items: [item(o)] }))?.items ?? [];
  it("drops a row whose id, source, title or open cannot be used", () => {
    for (const bad of [
      { id: "" }, { id: 5 }, { id: "x".repeat(129) }, { id: "a\u0000b" }, { id: " padded" }, { id: { toString: () => "m_1" } },
      { source: "Memory" }, { source: "bookmarks" /* not a listed source */ }, { source: ["memory"] },
      { title: "" }, { title: "   \n\t" }, { title: 42 }, { title: { text: "obj" } }, { title: ["a"] },
      { open: undefined }, { open: "memory" }, { open: { view: "" } }, { open: { view: "../x" } }, { open: { view: "v", params: [1] } },
      { open: { view: "v", params: "id=1" } }, { open: { view: "v", params: { big: "x".repeat(2000) } } },
    ]) expect(one(bad), JSON.stringify(bad)).toEqual([]);
  });
  it("keeps ids exactly as sent (an id cut short would name another item)", () => {
    expect(one({ id: "x".repeat(128) })[0]?.id).toHaveLength(128);
  });
  it("cuts text fields to their limits, to one line, without control or direction characters", () => {
    const [r] = one({
      title: `  Line one\nline\ttwo\u0000‮evil​  ${"t".repeat(300)}`,
      snippet: "s".repeat(1000), badge: "b".repeat(100), scope: "c".repeat(100),
    });
    expect(r?.title.startsWith("Line one line two evil t")).toBe(true);
    expect(r?.title).toHaveLength(KEPT_LIMITS.title);
    expect(r?.snippet).toHaveLength(KEPT_LIMITS.snippet);
    expect(r?.badge).toHaveLength(KEPT_LIMITS.badge);
    expect(r?.scope).toHaveLength(KEPT_LIMITS.scope);
  });
  it("leaves out optional fields of the wrong type instead of dropping the row", () => {
    const [r] = one({ snippet: { html: "<b>x</b>" }, badge: 3, scope: ["Acme"], updatedAt: "yesterday", pinned: "yes" });
    expect(r).toEqual({ id: "m_1", source: "memory", title: "Prefers metric units", open: { view: "memory", params: { id: "m_1" } } });
    expect(one({ updatedAt: Number.NaN })[0]?.updatedAt).toBeUndefined();
    expect(one({ updatedAt: -1 })[0]?.updatedAt).toBeUndefined();
    expect(one({ updatedAt: 1e20 })[0]?.updatedAt).toBeUndefined();
  });
  it("keeps markup as text: the parser does not render, and nobody should", () => {
    expect(one({ title: "<img src=x onerror=alert(1)>" })[0]?.title).toBe("<img src=x onerror=alert(1)>");
  });
  it("does not split a surrogate pair when it cuts", () => {
    const [r] = one({ title: `${"a".repeat(199)}😀` });
    expect(r?.title).toBe("a".repeat(199));
  });
  it("drops a repeated row (same source and id), keeping the first", () => {
    const rows = parseKeptList(list({ items: [item({ title: "first" }), item({ title: "second" })] }))?.items;
    expect(rows?.map((r) => r.title)).toEqual(["first"]);
  });
});

describe("open.params: plain JSON of at most 1 KB, copied", () => {
  it("accepts plain values and returns a fresh copy", () => {
    const params = { id: "b_1", nested: { list: [1, "two", true, null] } };
    const open = parseKeptOpen({ view: "bookmarks", params });
    expect(open).toEqual({ view: "bookmarks", params });
    expect(open?.params).not.toBe(params);
    expect((open?.params as { nested: unknown } | undefined)?.nested).not.toBe(params.nested);
  });
  it("counts bytes, not characters", () => {
    expect(parseKeptOpen({ view: "v", params: { s: "é".repeat(510) } })).toBeNull(); // 1020 bytes of é, and `{"s":""}`
    expect(parseKeptOpen({ view: "v", params: { s: "e".repeat(1000) } })).not.toBeNull();
  });
  it.each([
    ["a prototype key", JSON.parse('{"__proto__": {"polluted": true}}')],
    ["a constructor key", { constructor: { prototype: { x: 1 } } }],
    ["a getter", Object.defineProperty({}, "id", { get: () => "x", enumerable: true })],
    ["a function", { f: () => 1 }],
    ["undefined", { u: undefined }],
    ["NaN", { n: Number.NaN }],
    ["Infinity", { n: Number.POSITIVE_INFINITY }],
    ["a bigint", { n: BigInt(1) }],
    ["a Date", { d: new Date() }],
    ["a class instance", { c: new (class { a = 1; })() }],
    ["a sparse array", { a: Object.assign(new Array(3), { 0: 1, 2: 3 }) }],
    ["too deep", JSON.parse(`${'{"a":'.repeat(20)}1${"}".repeat(20)}`)],
    ["a huge array", { a: new Array(100_000).fill(0) }],
  ])("refuses %s", (_name, params) => {
    expect(parseKeptOpen({ view: "v", params })).toBeNull();
  });
  it("leaves no trace on Object.prototype", () => {
    parseKeptList(JSON.parse('{"sources":[{"id":"a","label":"A","__proto__":{"polluted":1}}],"items":[{"id":"1","source":"a","title":"t","open":{"view":"v","params":{"__proto__":{"polluted":1}}}}],"__proto__":{"polluted":1}}'));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it("stops early on a value far over the budget", () => {
    const t = performance.now();
    expect(boundedJson({ a: "x".repeat(5_000_000) }, 1024)).toBeNull();
    expect(boundedJson(Object.fromEntries(Array.from({ length: 50_000 }, (_, i) => [`k${i}`, i])), 1024)).toBeNull();
    expect(performance.now() - t).toBeLessThan(500);
  });
  it("matches JSON.stringify when it accepts", () => {
    const v = { a: [1, 2.5, -3e-7, "q\"uote", "😀", null, true], b: { c: "" } };
    expect(boundedJson(v, 1024)).toBe(JSON.stringify(v));
  });
});

describe("sources", () => {
  it("drops a source with a bad id or label; leaves out a bad icon or count", () => {
    expect(parseKeptSource({ id: "Memory", label: "M" })).toBeNull();
    expect(parseKeptSource({ id: "a".repeat(33), label: "M" })).toBeNull();
    expect(parseKeptSource({ id: "m", label: 1 })).toBeNull();
    expect(parseKeptSource({ id: "m", label: "M", icon: "<svg>", count: -1 })).toEqual({ id: "m", label: "M" });
    expect(parseKeptSource({ id: "m", label: "M", count: 1.5 })).toEqual({ id: "m", label: "M" });
    expect(parseKeptSource({ id: "m", label: "L".repeat(80) })?.label).toHaveLength(KEPT_LIMITS.sourceLabel);
  });
  it("reads anything but absent or false as private", () => {
    expect(parseKeptSource({ id: "m", label: "M", private: false })?.private).toBeUndefined();
    expect(parseKeptSource({ id: "m", label: "M" })?.private).toBeUndefined();
    for (const p of [true, "true", 1, {}, null]) expect(parseKeptSource({ id: "m", label: "M", private: p })?.private).toBe(true);
  });
  it("caps sources at 16 and drops a repeated id", () => {
    const sources = Array.from({ length: 40 }, (_, i) => ({ id: `s${i % 20}`, label: `S${i}` }));
    const out = parseKeptList({ sources, items: [] });
    expect(out?.sources).toHaveLength(KEPT_LIMITS.sources);
    expect(new Set(out?.sources.map((s) => s.id)).size).toBe(KEPT_LIMITS.sources);
  });
});

describe("counts", () => {
  it("caps items at 100, or at what the caller asked for", () => {
    const items = Array.from({ length: 1_000 }, (_, i) => item({ id: `m_${i}` }));
    expect(parseKeptList(list({ items }))?.items).toHaveLength(100);
    expect(parseKeptList(list({ items }), 10)?.items).toHaveLength(10);
    expect(parseKeptList(list({ items }), 1e9)?.items).toHaveLength(100);
  });
  it("looks at only so many rows of a huge answer", () => {
    const items = new Array(2_000_000).fill(0);
    items[0] = item();
    const t = performance.now();
    expect(parseKeptList(list({ items }))?.items).toHaveLength(1);
    expect(performance.now() - t).toBeLessThan(200);
  });
  it("never says fewer in all than it shows; drops a total or cursor that is not one", () => {
    expect(parseKeptList(list({ total: 0 }))?.total).toBe(1);
    expect(parseKeptList(list({ total: "9" }))?.total).toBeUndefined();
    expect(parseKeptList(list({ nextCursor: 5 }))?.nextCursor).toBeUndefined();
    expect(parseKeptList(list({ nextCursor: "x".repeat(513) }))?.nextCursor).toBeUndefined();
    expect(parseKeptList(list({ nextCursor: "a\nb" }))?.nextCursor).toBeUndefined();
  });
});

describe("parseKeptAbout", () => {
  const sec = (o: Record<string, unknown> = {}) => ({ id: "memory", label: "Memory about this", total: 4, items: [item()], ...o });
  it("keeps usable sections and items", () => {
    expect(parseKeptAbout({ sections: [sec()] })).toEqual({ sections: [{ id: "memory", label: "Memory about this", total: 4, items: [parseKeptItem(item())] }] });
  });
  it("is empty for a provider that knows nothing", () => {
    expect(parseKeptAbout({ sections: [] })).toEqual({ sections: [] });
  });
  it("drops a section with a bad id or label or no usable item; caps sections and items", () => {
    const out = parseKeptAbout({ sections: [sec({ id: "Bad id" }), sec({ label: "" }), sec({ items: [{ id: 1 }] }), sec({ items: "x" }), sec({ id: "ok" }), sec({ id: "ok" })] });
    expect(out?.sections.map((s) => s.id)).toEqual(["ok"]);
    const many = parseKeptAbout({ sections: Array.from({ length: 50 }, (_, i) => sec({ id: `s${i}`, items: Array.from({ length: 80 }, (_, j) => item({ id: `i${j}` })) })) }, 5);
    expect(many?.sections).toHaveLength(KEPT_LIMITS.sections);
    expect(many?.sections[0]?.items).toHaveLength(5);
    expect(many?.sections[0]?.total).toBe(5); // never fewer than shown
  });
  it.each([[null], [[]], [{ sections: "x" }], [{ sections: { 0: {} } }]])("nonsense %#", (raw) => {
    expect(parseKeptAbout(raw)).toBeNull();
  });
});

describe("parseKeptSubject", () => {
  it("reads each kind with its field, and a title cut to one line", () => {
    expect(parseKeptSubject({ kind: "page", url: "https://a.example/x?y#z", title: " A\npage ", other: 1 })).toEqual({ kind: "page", url: "https://a.example/x?y#z", title: "A page" });
    expect(parseKeptSubject({ kind: "chat", chatId: "c_1" })).toEqual({ kind: "chat", chatId: "c_1" });
    expect(parseKeptSubject({ kind: "document", path: "/Users/a/Report 1.pdf", title: 5 })).toEqual({ kind: "document", path: "/Users/a/Report 1.pdf" });
    expect(parseKeptSubject({ kind: "page", url: "https://a.example", title: "t".repeat(500) })?.title).toHaveLength(200);
  });
  it.each([
    [{ kind: "page", url: "javascript:alert(1)" }], [{ kind: "page", url: "file:///etc/passwd" }], [{ kind: "page", url: "https://a b.example" }],
    [{ kind: "page", url: `https://a.example/${"x".repeat(2100)}` }], [{ kind: "page", url: "https://user@a.example" }], [{ kind: "page" }],
    [{ kind: "chat", chatId: "a b" }], [{ kind: "chat", chatId: "x".repeat(201) }], [{ kind: "chat", chatId: 7 }],
    [{ kind: "document", path: "a\u0000b" }], [{ kind: "document", path: "" }], [{ kind: "document", path: "p".repeat(1025) }],
    [{ kind: "tab", url: "https://a.example" }], [{ url: "https://a.example" }], [null], ["https://a.example"], [JSON.parse('{"__proto__": {"kind": "page", "url": "https://a.example"}}')],
  ])("refuses %j", (raw) => {
    expect(parseKeptSubject(raw)).toBeNull();
  });
});

describe("findKeptProviders: the apps the action catalogue says answer kept.items", () => {
  const act = (appId: string, id: string, o: Record<string, unknown> = {}) => ({ appId, appName: appId.split(".").pop(), id, title: id, sideEffect: "none", handler: "worker", ...o });
  it("pairs each app's list and about actions under one namespace, sorted by name", () => {
    const catalog = [
      act("dev.mini.notes", "notes.kept.list.v1"),
      act("dev.mini.browser", "browser.kept.list.v1", { appName: "Browser" }),
      act("dev.mini.agent", "agent.kept.about.v1", { appName: "Agent" }),
      act("dev.mini.agent", "agent.kept.list.v1", { appName: "Agent" }),
      act("dev.mini.agent", "agent.memory.list.v1", { appName: "Agent" }),
    ];
    expect(findKeptProviders(catalog, { exclude: "dev.mini.notes" })).toEqual([
      { appId: "dev.mini.agent", appName: "Agent", list: "agent.kept.list.v1", about: "agent.kept.about.v1" },
      { appId: "dev.mini.browser", appName: "Browser", list: "browser.kept.list.v1" },
    ]);
    expect(findKeptProviders({ actions: catalog }).map((p) => p.appId)).toEqual(["dev.mini.agent", "dev.mini.browser", "dev.mini.notes"]);
  });
  it("leaves out an action that writes or needs a view, and an about without its list", () => {
    expect(findKeptProviders([act("a.b", "x.kept.list.v1", { sideEffect: "local" })])).toEqual([]);
    expect(findKeptProviders([act("a.b", "x.kept.list.v1", { handler: "ui" })])).toEqual([]);
    expect(findKeptProviders([act("a.b", "x.kept.about.v1")])).toEqual([]);
    expect(findKeptProviders([act("a.b", "x.kept.list.v1"), act("a.b", "y.kept.about.v1")])).toEqual([{ appId: "a.b", appName: "b", list: "x.kept.list.v1" }]);
    expect(findKeptProviders([act("a.b", "x.kept.list.v1"), act("a.b", "x.kept.about.v1", { sideEffect: "external" })])).toEqual([{ appId: "a.b", appName: "b", list: "x.kept.list.v1" }]);
    expect(findKeptProviders([act("a.b", "x.kept.list.v2")])).toEqual([]);
    expect(findKeptProviders([act("a.b", "kept.list.v1")])).toEqual([]);
  });
  it("names an app by the catalogue, cut to one line, or by its id", () => {
    expect(findKeptProviders([act("a.b", "x.kept.list.v1", { appName: "Evil\nApp‮" })])[0]?.appName).toBe("Evil App");
    expect(findKeptProviders([act("a.b", "x.kept.list.v1", { appName: 5 })])[0]?.appName).toBe("a.b");
  });
  it("is empty for anything that is not a catalogue", () => {
    for (const c of [null, undefined, "x", 3, {}, { actions: "x" }, [null, 1, "a"]]) expect(findKeptProviders(c)).toEqual([]);
  });
});

describe("keptLine", () => {
  it("keeps the joiners that a word or an emoji is written with, and none that only hide", () => {
    for (const word of ["می\u200cخواهم", "ವಿ\u200cಜಯ", "ශ්\u200dරී", "\u{1F468}\u200d\u{1F469}\u200d\u{1F467}", "❤️\u200d\u{1F525}"]) {
      expect(keptLine(word, 80)).toBe(word);
      expect(keptText(`${word}\n${word}`, 80)).toBe(`${word}\n${word}`);
    }
    expect(keptLine("pay\u200cpal\u200d.com", 80)).toBe("paypal.com");
    expect(keptLine("می\u200c\u200c\u200dخ", 80)).toBe("می\u200cخ");
    for (const nothing of ["\u200c", "\u200d \u200c\u200d", "\u200b\u200c\u2060\u200d"]) expect(keptLine(nothing, 80)).toBeNull();
  });
  it("bounds the work on a huge string", () => {
    const t = performance.now();
    expect(keptLine(`${"a ".repeat(5_000_000)}`, 10)).toBe("a a a a a");
    expect(performance.now() - t).toBeLessThan(100);
  });
});

describe("parseKeptDetail (1.1, the optional item action)", () => {
  it("keeps the row, its fuller text with line breaks and the facts", () => {
    const raw = { item: item({ badge: "Fact" }), text: "First line\r\nsecond\u0007line\n\n\n\nthird \u202Eline", facts: [{ label: "Applies to", value: "This project" }, { label: "Used", value: "6 times" }], extra: 1 };
    expect(parseKeptDetail(raw, { source: "memory", id: "m_1" })).toEqual({
      item: { id: "m_1", source: "memory", title: "Prefers metric units", badge: "Fact", open: { view: "memory", params: { id: "m_1" } } },
      text: "First line\nsecond line\n\nthird line",
      facts: [{ label: "Applies to", value: "This project" }, { label: "Used", value: "6 times" }],
    });
  });
  it("item null, an unusable row, or another row than the one asked is no row", () => {
    expect(parseKeptDetail({ item: null })).toEqual({ item: null });
    expect(parseKeptDetail({ item: item({ open: { view: "bad view" } }), text: "x" })).toEqual({ item: null });
    expect(parseKeptDetail({ item: item(), text: "x" }, { source: "memory", id: "m_2" })).toEqual({ item: null });
    expect(parseKeptDetail({ item: item(), text: "x" }, { source: "skills", id: "m_1" })).toEqual({ item: null });
  });
  it("nonsense is null, never a throw", () => {
    for (const raw of [undefined, null, "x", [], { item: "m_1" }, { item: [] }, { text: "x" }, new Date()]) expect(parseKeptDetail(raw), String(raw)).toBeNull();
    const evil = { get item(): unknown { throw new Error("boom"); } };
    expect(parseKeptDetail(evil)).toBeNull();
  });
  it("cuts text and facts, and drops a fact missing a part", () => {
    const facts = [...Array.from({ length: 20 }, (_, i) => ({ label: `L${i}${"x".repeat(80)}`, value: "v".repeat(500) })), { label: "only" }];
    const d = parseKeptDetail({ item: item(), text: "t".repeat(50_000), facts: [{ value: "no label" }, ...facts] });
    expect(d?.text?.length).toBe(KEPT_LIMITS.itemText);
    expect(d?.facts).toHaveLength(KEPT_LIMITS.facts);
    expect(d?.facts?.[0]?.label.length).toBe(KEPT_LIMITS.factLabel);
    expect(d?.facts?.[0]?.value.length).toBe(KEPT_LIMITS.factValue);
    expect(parseKeptDetail({ item: item(), text: 5, facts: "x" })).toEqual({ item: parseKeptItem(item()) });
  });
  it("keptText keeps line breaks and nothing that is not text", () => {
    expect(keptText("a\u2028b\tc", 100)).toBe("a\nb c");
    expect(keptText("   \n\n ", 100)).toBeNull();
    expect(keptText(4, 100)).toBeNull();
  });
  it("parseKeptItemInput takes a source id and an exact item id", () => {
    expect(parseKeptItemInput({ source: "memory", id: "m_1", x: 1 })).toEqual({ source: "memory", id: "m_1" });
    for (const raw of [null, {}, { source: "Memory", id: "m_1" }, { source: "memory", id: " m_1" }, { source: "memory", id: "x".repeat(129) }, { source: "memory", id: 5 }]) expect(parseKeptItemInput(raw)).toBeNull();
  });
  it("findKeptProviders names the item action of the same namespace, held to the same rules", () => {
    const act = (appId: string, id: string, o: Record<string, unknown> = {}) => ({ appId, appName: "A", id, sideEffect: "none", handler: "worker", ...o });
    expect(findKeptProviders([act("a.b", "x.kept.list.v1"), act("a.b", "x.kept.item.v1")])).toEqual([{ appId: "a.b", appName: "A", list: "x.kept.list.v1", item: "x.kept.item.v1" }]);
    expect(findKeptProviders([act("a.b", "x.kept.list.v1"), act("a.b", "y.kept.item.v1")])[0]?.item).toBeUndefined();
    expect(findKeptProviders([act("a.b", "x.kept.list.v1"), act("a.b", "x.kept.item.v1", { sideEffect: "local" })])[0]?.item).toBeUndefined();
    expect(findKeptProviders([act("a.b", "x.kept.item.v1")])).toEqual([]);
  });
});

// ---------------------------------------------------------------- what was made from a place (1.2)

describe("asking what was made from a place", () => {
  const key = (url: string) => keptSourceOf({ kind: "page", url });

  it("names a page or PDF by its source key, and a chat or an unusable address by none", () => {
    expect(key("https://www.example.com/a/?utm_source=x&id=2#part")).toBe("page:example.com/a/?id=2");
    expect(keptSourceOf({ kind: "document", path: "papers/tides.pdf" })).toBe("document:papers/tides.pdf");
    expect(keptSourceOf({ kind: "chat", chatId: "c1" })).toBeNull();
    expect(key("about:blank")).toBeNull();
  });

  it("finds a stored page whatever its scheme, www, tracking fields or the order of its query, and tells pages apart by it", () => {
    const place = must(parseKeptPlace(key("https://www.example.com/a/?b=1&a=2")));
    for (const url of ["http://example.com/a?a=2&b=1", "https://example.com/a?b=1&a=2&utm_medium=mail#x", "https://example.com/a"]) expect(atKeptPlace({ kind: "page", url }, place), url).toBe(true);
    for (const url of ["https://example.com/a?b=2&a=2", "https://example.com/ab?b=1&a=2", "https://other.com/a?b=1&a=2", "nonsense"]) expect(atKeptPlace({ kind: "page", url }, place), url).toBe(false);
  });

  it("finds a PDF by its whole path on any page, never by its name alone", () => {
    const place = must(parseKeptPlace("document:papers/tides.pdf"));
    expect(atKeptPlace({ kind: "document", path: "papers/tides.pdf", page: 7 }, place)).toBe(true);
    expect(atKeptPlace({ kind: "document", path: "old/papers/tides.pdf" }, place)).toBe(false);
    expect(atKeptPlace({ kind: "page", url: "https://papers/tides.pdf" }, place)).toBe(false);
  });

  it.each([undefined, 5, "", "page:", "document:", "note:n1", "document:a\u0000b", "page:a b"])("takes no other text for a place: %s", (raw) => { expect(parseKeptPlace(raw)).toBeNull(); });

  it("compares nothing it cannot read", () => {
    const place = must(parseKeptPlace("document:a.pdf"));
    for (const v of [null, "a.pdf", [], {}, { kind: "document" }]) expect(atKeptPlace(v, place)).toBe(false);
  });

  it("keeps what an answer says of its sections and itself, and only when it says exactly that", () => {
    const item = { id: "b", source: "boards", title: "Kitchen", open: { view: "main" } };
    expect(parseKeptAbout({ sections: [{ id: "boards", label: "Boards", total: 1, items: [item], uses: true }], partial: true })).toMatchObject({ partial: true, sections: [{ uses: true }] });
    const loose = must(parseKeptAbout({ sections: [{ id: "boards", label: "Boards", total: 1, items: [item], uses: "yes" }], partial: 1 }));
    expect(loose).not.toHaveProperty("partial");
    expect(loose.sections[0]).not.toHaveProperty("uses");
  });
});
