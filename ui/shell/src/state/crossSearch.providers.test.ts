// Search providers apps declare in their manifest (`search`, CONTRACT § 3.17): the palette asks each installed app's own
// read-only worker action, shows a few rows per app, gives each a timeout, and a slow or failing one never holds the rest.
import { REEL_STOPS } from "../frame/palette/reel";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import moldable from "../../../../apps/moldable/manifest.json";
import reader from "../../../../apps/reader/manifest.json";
import { MAX_PROVIDERS, PROVIDER_ROWS_READ, SEARCH_SOURCE_TIMEOUT_MS, currentHits, hitTarget, hitsFromProvider, searchSources, searchWorkspace, type CrossKind, type SearchSource } from "./crossSearch";

const act = (id: string, appId: string, extra: Record<string, unknown> = {}): ActionInfo => ({ id, appId, appName: appId.replace(/^.*\./, ""), title: id, sideEffect: "none", handler: "worker", input: {}, ...extra } as unknown as ActionInfo);
const ok = (output: unknown): InvokeResponse => ({ status: "ok", output, invocation: "i" });
const app = (id: string, name: string, search: unknown, enabled = true) => ({ id, enabled, manifest: { name, search, views: [{ id: "main" }] } });

const MOLD = "dev.mini.moldable", READER = "dev.mini.reader", ACME = "com.acme.wiki";
const ACTIONS = [
  act("moldable.search.v1", MOLD), act("reader.library.search.v1", READER), act("wiki.find.v1", ACME),
  act("notes.search.v1", "dev.mini.notes"), act("browser.tabs.list.v1", "dev.mini.browser"),
];
const APPS = [
  app(MOLD, "Moldable", { action: "moldable.search.v1", label: "Notebook pages", fields: { id: "page", title: "page", snippet: "excerpt" }, open: { param: "page" } }),
  app(READER, "Reader", { action: "reader.library.search.v1", limit: "limit", fields: { id: "path", snippet: "where" }, open: { view: "main", param: "path" } }),
  app(ACME, "Acme Wiki", { action: "wiki.find.v1", query: "q", results: "pages" }),
];

afterEach(() => { vi.useRealTimers(); });

describe("which providers are asked", () => {
  it("reads them from installed apps' manifests, in app order", () => {
    const s = searchSources(APPS, ACTIONS);
    expect(s.map((x) => [x.appId, x.appName, x.label, x.action])).toEqual([[MOLD, "Moldable", "Notebook pages", "moldable.search.v1"], [READER, "Reader", "Reader", "reader.library.search.v1"], [ACME, "Acme Wiki", "Acme Wiki", "wiki.find.v1"]]);
    expect(s[0]).toMatchObject({ query: "query", results: "results", id: "page", title: "page", snippet: "excerpt", openParam: "page" });
    expect(s[1]).toMatchObject({ limit: "limit", id: "path", title: "title", openView: "main", openParam: "path" });
    expect(s[2]).toMatchObject({ query: "q", results: "pages", id: "id", title: "title" });
  });

  it("leaves out an app that is switched off, and a provider whose action is not that app's own read-only worker action", () => {
    const names = (apps: unknown[], actions = ACTIONS) => searchSources(apps as never, actions).map((s) => s.appId);
    expect(names([app(MOLD, "Moldable", { action: "moldable.search.v1" }, false)])).toEqual([]);
    // Another app's action.
    expect(names([app(ACME, "Acme", { action: "moldable.search.v1" })])).toEqual([]);
    // Not in the catalog (the app is not offered here).
    expect(names([app(ACME, "Acme", { action: "wiki.gone.v1" })])).toEqual([]);
    // Something that changes things is never run because a person typed.
    expect(names([app(ACME, "Acme", { action: "wiki.find.v1" })], [act("wiki.find.v1", ACME, { sideEffect: "local" })])).toEqual([]);
    // A view-handled action would mount the app's view for every keystroke.
    expect(names([app(ACME, "Acme", { action: "wiki.find.v1" })], [act("wiki.find.v1", ACME, { handler: "ui" })])).toEqual([]);
  });

  it("ignores a declaration that is not a plain set of property names", () => {
    const bad = (search: unknown) => searchSources([app(ACME, "Acme", search)] as never, ACTIONS);
    expect(bad("wiki.find.v1")).toEqual([]);
    expect(bad({ action: 7 })).toEqual([]);
    expect(bad({ action: "wiki.find.v1", results: "__proto__" })).toEqual([]);
    expect(bad({ action: "wiki.find.v1", fields: { title: "a.b" } })).toEqual([]);
    expect(bad({ action: "wiki.find.v1", open: { param: "constructor.prototype" } })).toEqual([]);
    expect(bad({ action: "wiki.find.v1", query: "q", limit: "q" })).toEqual([]);
    // A label that is not short plain text falls back to the app's name.
    expect(bad({ action: "wiki.find.v1", label: "x".repeat(200) })[0]?.label).toBe("Acme");
  });

  it("keeps the built-in sources for the apps that have one: a declared provider for the same action is not asked twice", () => {
    const s = searchSources([app("dev.mini.notes", "Notes", { action: "notes.search.v1" }), ...APPS], ACTIONS);
    expect(s.map((x) => x.appId)).toEqual([MOLD, READER, ACME]);
  });

  it("asks a bounded number of providers", () => {
    const many = Array.from({ length: MAX_PROVIDERS + 5 }, (_, i) => `com.acme.a${i}`);
    const s = searchSources(many.map((id) => app(id, id, { action: `${id}.find.v1` })), many.map((id) => act(`${id}.find.v1`, id)));
    expect(s).toHaveLength(MAX_PROVIDERS);
  });
});

describe("the bundled apps that declare a provider", () => {
  it("Reader and Moldable are asked through their manifests", () => {
    const apps = [reader, moldable].map((m) => ({ id: m.id, enabled: true, manifest: m }));
    const actions = [reader, moldable].flatMap((m) => m.actions.map((a) => ({ ...a, appId: m.id, appName: m.name }) as unknown as ActionInfo));
    expect(searchSources(apps, actions)).toEqual([
      { appId: "dev.mini.reader", appName: "Reader", label: "Recent PDFs", action: "reader.library.search.v1", query: "query", limit: "limit", results: "results", id: "path", title: "title", snippet: "where", openParam: "path", openView: "main" },
      { appId: "dev.mini.moldable", appName: "Moldable", label: "Notebook pages", action: "moldable.search.v1", query: "query", results: "results", id: "id", title: "page", snippet: "excerpt", openParam: "page", openView: "main" },
    ]);
  });
});

describe("the rows of a provider", () => {
  const [mold, reader, acme] = searchSources(APPS, ACTIONS) as [SearchSource, SearchSource, SearchSource];

  it("are read by the declared shape and named after where they came from", () => {
    const hits = hitsFromProvider({ results: [{ page: "Roadmap", excerpt: "ship   the\npalette" }, { page: "Plans" }] }, mold);
    expect(hits).toEqual([
      { id: `found:${MOLD}:Roadmap`, kind: "found", title: "Roadmap", sub: "Moldable · Notebook pages · ship the palette", appId: MOLD, ref: "Roadmap", hay: "ship the palette", openParam: "page" },
      { id: `found:${MOLD}:Plans`, kind: "found", title: "Plans", sub: "Moldable · Notebook pages", appId: MOLD, ref: "Plans", hay: "", openParam: "page" },
    ]);
    expect(hitsFromProvider({ pages: [{ id: 42, title: "Home" }] }, acme)[0]).toMatchObject({ id: `found:${ACME}:42`, ref: "42", title: "Home", sub: "Acme Wiki" });
  });

  it("are bounded per app, however many the app returns", () => {
    const rows = Array.from({ length: 5000 }, (_, i) => ({ path: `p${i}.pdf`, title: `Paper ${i}` }));
    const hits = hitsFromProvider({ results: rows }, reader);
    expect(hits).toHaveLength(5);
    // Rows without a title do not use up the app's share, but only the first few rows are read at all.
    const sparse = [...Array.from({ length: PROVIDER_ROWS_READ - 1 }, () => ({ path: "x" })), { path: "a.pdf", title: "A" }, { path: "b.pdf", title: "B" }];
    expect(hitsFromProvider({ results: sparse }, reader).map((h) => h.title)).toEqual(["A"]);
  });

  it("leave out anything that is not a row with a title, and clip long text", () => {
    const hits = hitsFromProvider({ results: [null, "x", 3, { title: "  " }, { title: 9 }, { path: { a: 1 }, title: "T".repeat(500), where: "w".repeat(900) }] }, reader);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.title.length).toBeLessThanOrEqual(80);
    expect(hits[0]?.sub?.length).toBeLessThanOrEqual(140);
    // An id that is not a string or number: the row is named by its title.
    expect(hits[0]?.ref).toBe(hits[0]?.title);
    for (const out of [null, undefined, "nope", 4, [], { results: "nope" }, { results: { length: 3 } }]) expect(hitsFromProvider(out, reader)).toEqual([]);
  });

  it("open in the app's view with the row's id in the declared param", () => {
    const [a] = hitsFromProvider({ results: [{ path: "docs/a.pdf", title: "A" }] }, reader);
    expect(a && hitTarget(a, () => true)).toEqual({ appId: READER, viewId: "main", params: { path: "docs/a.pdf" } });
    const [b] = hitsFromProvider({ pages: [{ id: "home", title: "Home" }] }, acme);
    // No `open`: the app's main view, with nothing passed.
    expect(b && hitTarget(b, () => true)).toEqual({ appId: ACME, params: {} });
  });
});

describe("searching with providers", () => {
  const sources = searchSources(APPS, ACTIONS);
  const OUT: Record<string, unknown> = {
    "moldable.search.v1": { results: [{ page: "Plan of record", excerpt: "the plan" }] },
    "reader.library.search.v1": { results: [{ path: "plan.pdf", title: "Plan.pdf", where: "Page 3 of 9" }] },
    "wiki.find.v1": { pages: [{ id: "p1", title: "Planning" }] },
    "notes.search.v1": { notes: [{ id: "n1", title: "Plan notes" }] },
    "browser.tabs.list.v1": { tabs: [{ id: "t1", title: "Plan board", url: "https://plan.example" }] },
  };
  const host = (over: Record<string, (r: InvokeRequest) => Promise<InvokeResponse>> = {}) =>
    vi.fn(async (r: InvokeRequest): Promise<InvokeResponse> => (over[r.action]?.(r) ?? ok(OUT[r.action])));

  it("asks every provider beside the built-in sources, with the typed text where each wants it", async () => {
    const invoke = host();
    const r = await searchWorkspace("plan", ACTIONS, invoke, { workspace: "w1" } as never, undefined, undefined, { sources });
    const sent = Object.fromEntries(invoke.mock.calls.map((c) => [c[0].action, c[0].input]));
    expect(sent["moldable.search.v1"]).toEqual({ query: "plan" });
    expect(sent["reader.library.search.v1"]).toEqual({ query: "plan", limit: 8 });
    expect(sent["wiki.find.v1"]).toEqual({ q: "plan" });
    expect(invoke.mock.calls.every((c) => (c[0].context as { workspace?: string } | undefined)?.workspace === "w1")).toBe(true);
    expect(r.hits.map((h) => h.kind)).toEqual(["tab", "note", "found", "found", "found"]);
    expect(r.hits.filter((h) => h.kind === "found").every((h) => h.workspace === "w1")).toBe(true);
    expect(r.failed).toEqual([]);
    expect(currentHits(r, "w2")).toEqual([]);
  });

  it("without providers the search is what it was", async () => {
    const invoke = host();
    const r = await searchWorkspace("plan", ACTIONS, invoke);
    expect(invoke.mock.calls.map((c) => c[0].action).sort()).toEqual(["browser.tabs.list.v1", "notes.search.v1"]);
    expect(r.hits.map((h) => h.kind)).toEqual(["tab", "note"]);
  });

  it("a failing provider is named and the rest still answer", async () => {
    const invoke = host({
      "moldable.search.v1": async () => { throw new Error("boom"); },
      "wiki.find.v1": async () => ({ status: "error", error: { code: "internal", message: "no" }, invocation: "i" } as unknown as InvokeResponse),
    });
    const r = await searchWorkspace("plan", ACTIONS, invoke, undefined, undefined, undefined, { sources });
    expect(r.hits.map((h) => h.title)).toEqual(["Plan board", "Plan notes", "Plan.pdf"]);
    expect(r.failed).toEqual(["Moldable", "Acme Wiki"]);
  });

  it("a provider that answers with the wrong shape just has no rows", async () => {
    const invoke = host({ "wiki.find.v1": async () => ok({ pages: "<script>" }), "moldable.search.v1": async () => ok(null) });
    const r = await searchWorkspace("plan", ACTIONS, invoke, undefined, undefined, undefined, { sources });
    expect(r.hits.filter((h) => h.kind === "found").map((h) => h.appId)).toEqual([READER]);
    expect(r.failed).toEqual([]);
  });

  it("a slow provider never blocks the rest: the others are delivered first, and it is given up on after the timeout", async () => {
    vi.useFakeTimers();
    const invoke = host({ "wiki.find.v1": () => new Promise<InvokeResponse>(() => { /* never answers */ }) });
    const seen: string[][] = [];
    let done: Awaited<ReturnType<typeof searchWorkspace>> | undefined;
    void searchWorkspace("plan", ACTIONS, invoke, undefined, undefined, (s) => { seen.push(s.hits.map((h) => h.title)); }, { sources }).then((r) => { done = r; });
    await vi.advanceTimersByTimeAsync(10);
    // Everyone else has been shown while the slow one is still out.
    expect(seen.at(-1)).toEqual(["Plan board", "Plan notes", "Plan of record", "Plan.pdf"]);
    expect(done).toBeUndefined();
    await vi.advanceTimersByTimeAsync(SEARCH_SOURCE_TIMEOUT_MS);
    expect(done?.hits.map((h) => h.title)).toEqual(["Plan board", "Plan notes", "Plan of record", "Plan.pdf"]);
    expect(done?.failed).toEqual(["Acme Wiki"]);
  });

  it("on one app's stop only that provider is asked", async () => {
    const invoke = host();
    const r = await searchWorkspace("plan", ACTIONS, invoke, undefined, new Set<CrossKind>(["found"]), undefined, { sources, app: READER });
    expect(invoke.mock.calls.map((c) => c[0].action)).toEqual(["reader.library.search.v1"]);
    expect(r.hits.map((h) => h.title)).toEqual(["Plan.pdf"]);
  });

  it("on a built-in stop no provider is asked", async () => {
    const invoke = host();
    await searchWorkspace("plan", ACTIONS, invoke, undefined, new Set<CrossKind>(["note"]), undefined, { sources });
    expect(invoke.mock.calls.map((c) => c[0].action)).toEqual(["notes.search.v1"]);
  });
});

describe("who is asked, and under what name (security review M4)", () => {
  const outside = (label?: string) => app(ACME, "Acme Wiki", { action: "wiki.find.v1", ...(label ? { label } : {}) });

  it("an app the person switched off in its settings is not asked", () => {
    expect(searchSources(APPS, ACTIONS, new Set([ACME])).map((x) => x.appId)).toEqual([MOLD, READER]);
    expect(searchSources(APPS, ACTIONS, new Set()).map((x) => x.appId)).toEqual([MOLD, READER, ACME]);
  });

  it("until the person's choices are read, only what came with Mini is asked", () => {
    const apps = APPS.map((a, i) => (i === 0 ? { ...a, firstParty: true } : i === 1 ? { ...a, firstParty: false } : a));
    expect(searchSources(apps, ACTIONS, null).map((x) => x.appId)).toEqual([MOLD]);
  });

  it("a label that is the name of one of Mini's own places, or of another installed app, is not used", () => {
    for (const label of REEL_STOPS.map((x) => x.label).concat(["notes", " FILES ", "Reader", "moldable"])) {
      const [found] = searchSources([...APPS.slice(0, 2), outside(label)], ACTIONS).filter((x) => x.appId === ACME);
      expect(found?.label, label).toBe("Acme Wiki");
    }
    // Its own name, or a name nobody else has, is kept.
    expect(searchSources([outside("Acme Wiki")], ACTIONS)[0]?.label).toBe("Acme Wiki");
    expect(searchSources([outside("Wiki pages")], ACTIONS)[0]?.label).toBe("Wiki pages");
  });

  it("every row says which app it came from, beside whatever the app calls its rows", () => {
    const [found] = searchSources([outside("Passwords")], ACTIONS) as [SearchSource];
    expect(hitsFromProvider({ results: [{ id: "1", title: "Bank" }] }, found)[0]?.sub).toBe("Acme Wiki · Passwords");
  });
});

