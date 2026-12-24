// `kept.items` v1, the mix (docs/INTEGRATION.md rule 9): the REAL Notes client and panel lookup against fake providers
// built to the spec (developer/kept-items.md), served as Mini's host serves them. Every way a provider can be absent or
// misbehave shows nothing for that provider and leaves everything else standing.
import { describe, expect, it } from "vitest";
import { aboutSubject, type AboutSubject } from "../src/about/match";
import { clientFor, fakeHost, panelGroups, replying, specProblems, type FakeProvider } from "./kept-contract";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("Expected a value"); return v; };
const PAGE = must(aboutSubject({ url: "https://github.com/mini/mini#readme", title: "Mini" }));
const CHAT = must(aboutSubject({ title: "Trip planning" }, { id: "chat_1", appId: "dev.mini.agent" }));

/** What the spec's Agent would answer: memory and skills, memory private. */
const AGENT_LIST = { sources: [{ id: "memory", label: "Memory", icon: "agent", count: 2, private: true }, { id: "skills", label: "Skills", icon: "wand", count: 1 }], items: [{ id: "m_1", source: "memory", title: "Prefers metric units", open: { view: "memory", params: { id: "m_1" } } }], total: 3 };
const AGENT_ABOUT = { sections: [{ id: "memory", label: "Memory about this", total: 2, items: [
  { id: "m_1", source: "memory", title: "Prefers metric units", snippet: "Use km and kg", badge: "Preference", scope: "About you", updatedAt: 1_700_000_000_000, open: { view: "memory", params: { id: "m_1" } } },
  { id: "m_2", source: "memory", title: "Reads the Mini README first", open: { view: "memory", params: { id: "m_2" } } },
] }] };
const BROWSER_LIST = { sources: [{ id: "bookmarks", label: "Bookmarks", icon: "bookmark", count: 12 }], items: [] };
const BROWSER_ABOUT = { sections: [{ id: "bookmarks", label: "Bookmarks for this page", total: 1, items: [{ id: "b_9", source: "bookmarks", title: "Mini on GitHub", badge: "Work", open: { view: "main", params: { bookmark: "b_9" } } }] }] };

const agent = (extra: Partial<FakeProvider> = {}) => replying({ appId: "dev.mini.agent", appName: "Agent", ns: "agent" }, { about: AGENT_ABOUT, list: AGENT_LIST }, extra);
const browser = (extra: Partial<FakeProvider> = {}) => replying({ appId: "dev.mini.browser", appName: "Browser", ns: "browser" }, { about: BROWSER_ABOUT, list: BROWSER_LIST }, extra);

describe("the fake providers meet the spec (and so the check works)", () => {
  it("reports nothing for a clean answer and names what Notes would drop", () => {
    expect(specProblems("about", AGENT_ABOUT)).toEqual([]);
    expect(specProblems("list", AGENT_LIST)).toEqual([]);
    expect(specProblems("about", BROWSER_ABOUT)).toEqual([]);
    expect(specProblems("list", { ...AGENT_LIST, items: [{ ...AGENT_LIST.items[0], title: "x".repeat(300), html: "<b>" }] })).toEqual(["$.items[0].html: dropped", "$.items[0].title: changed"]);
    expect(specProblems("about", "nope")).toEqual(["$: not a kept.items answer"]);
  });
});

describe("one provider", () => {
  it("answers: its sections, labelled with the app Notes asked, with its sources", async () => {
    const groups = await panelGroups([agent()], PAGE);
    expect(groups.map((g) => [g.provider.appId, g.provider.appName, g.sections.map((s) => [s.label, s.total, s.items.map((i) => i.id)])])).toEqual([
      ["dev.mini.agent", "Agent", [["Memory about this", 2, ["m_1", "m_2"]]]],
    ]);
    expect(must(groups[0]).sources.get("memory")?.private).toBe(true);
    expect(groups.snapshots.at(-1)).toEqual({ groups: ["dev.mini.agent"], settled: true });
  });

  it("is asked with the spec's input: the subject and a small limit; its sources with a one-row list", async () => {
    const { client, host } = clientFor([agent()]);
    await panelGroups([], PAGE, { client });
    expect(host.calls).toEqual([
      { action: "agent.kept.about.v1", input: { subject: { kind: "page", url: "https://github.com/mini/mini", title: "Mini" }, limit: 5, source: "page:github.com/mini/mini" } },
      { action: "agent.kept.list.v1", input: { limit: 1 } },
    ]);
  });

  it("absent: nothing is called and the lookup settles at once", async () => {
    const { client, host } = clientFor([]);
    const groups = await panelGroups([], PAGE, { client });
    expect(groups).toEqual([]);
    expect(groups.snapshots).toEqual([{ groups: [], settled: true }]);
    expect(host.calls).toEqual([]);
  });

  it("disabled: Mini's catalogue leaves it out, so it is never called", async () => {
    const { client, host } = clientFor([agent({ disabled: true })]);
    expect(await client.providers()).toEqual([]);
    expect(await panelGroups([], PAGE, { client })).toEqual([]);
    expect(host.calls).toEqual([]);
  });

  it("uninstalled between the catalogue and the call: absent, nothing shown", async () => {
    const providers = [agent()];
    const { client } = clientFor(providers);
    const [p] = await client.providers();
    must(providers[0]).disabled = true;
    expect(await client.about(must(p), { kind: "page", url: "https://a.example" })).toEqual({ ok: false, reason: "absent" });
  });

  it("slow: time-boxed; shows nothing, and the late answer is dropped", async () => {
    const { client } = clientFor([agent({ delayMs: 400 })], { timeoutMs: 40 });
    const t = Date.now();
    const groups = await panelGroups([], PAGE, { client });
    expect(Date.now() - t).toBeLessThan(300);
    expect(groups).toEqual([]);
    expect(groups.snapshots).toEqual([{ groups: [], settled: true }]);
    const [p] = await client.providers();
    expect(await client.about(must(p), { kind: "page", url: "https://a.example" })).toEqual({ ok: false, reason: "timeout" });
  });

  it("erroring: its own error is not shown, and nothing is", async () => {
    const { client } = clientFor([agent({ throws: { code: "upstream_error", message: "memory store is locked" } })]);
    expect(await panelGroups([], PAGE, { client })).toEqual([]);
    const [p] = await client.providers();
    expect(await client.list(must(p))).toEqual({ ok: false, reason: "error" });
  });

  it("refused by a rule: nothing shown", async () => {
    const { client } = clientFor([agent({ rule: "deny" })]);
    expect(await panelGroups([], PAGE, { client })).toEqual([]);
    const [p] = await client.providers();
    expect(await client.about(must(p), { kind: "page", url: "https://a.example" })).toEqual({ ok: false, reason: "refused" });
  });

  it("held by an ask rule: asked once, then left alone for the life of the view (no prompt storm)", async () => {
    const { client, host } = clientFor([agent({ rule: "ask" })]);
    expect(await panelGroups([], PAGE, { client })).toEqual([]);
    const asked = host.calls.length;
    expect(asked).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) await panelGroups([], must(aboutSubject({ url: `https://a.example/${i}` })), { client });
    client.forget(); // even across a workspace switch
    await panelGroups([], PAGE, { client });
    expect(host.calls.length).toBe(asked);
  });

  it.each([
    ["undefined", undefined], ["null", null], ["a string", "<b>hello</b>"], ["an array", [AGENT_ABOUT]], ["no sections", { items: [] }],
    ["sections as an object", { sections: { 0: AGENT_ABOUT.sections[0] } }],
  ])("answering nonsense (%s): nothing shown", async (_name, raw) => {
    const groups = await panelGroups([replying({ appId: "x.app", appName: "X", ns: "x" }, { about: raw, list: raw })], PAGE);
    expect(groups).toEqual([]);
  });

  it("answering malformed rows: the bad rows go, the good ones stay", async () => {
    const good = must(must(AGENT_ABOUT.sections[0]).items[0]);
    const raw = { sections: [{ id: "memory", label: "Memory", total: 9, items: [
      good,
      { ...good, id: "" }, { ...good, id: "m_3", open: { view: "memory", params: { blob: "x".repeat(5000) } } },
      { ...good, id: "m_4", title: { html: "<script>" } }, { ...good, id: "m_5", source: "Not A Source" },
      { ...good, id: "m_6", open: null }, null, 7, "row",
    ] }, { id: "BAD ID", label: "x", total: 1, items: [good] }] };
    const groups = await panelGroups([replying({ appId: "x.app", appName: "X", ns: "x" }, { about: raw, list: AGENT_LIST })], PAGE);
    expect(groups.map((g) => g.sections.map((s) => [s.id, s.total, s.items.map((i) => i.id)]))).toEqual([[["memory", 9, ["m_1"]]]]);
  });

  it("answering oversized data: cut to the limits and capped", async () => {
    const items = Array.from({ length: 150 }, (_, i) => ({ id: `i_${i}`, source: "memory", title: `T${"x".repeat(1_000)}`, snippet: "s".repeat(2_000), open: { view: "memory" } }));
    const raw = { sections: Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, label: "L".repeat(1000), total: 1e9, items })) };
    const groups = await panelGroups([replying({ appId: "x.app", appName: "X".repeat(500), ns: "x" }, { about: raw, list: { sources: Array(1000).fill({ id: "memory", label: "M" }), items } })], PAGE, { timeoutMs: 5_000 });
    const g = must(groups[0]);
    expect(g.provider.appName.length).toBeLessThanOrEqual(60);
    expect(g.sections).toHaveLength(16);
    expect(g.sections[0]?.items).toHaveLength(5); // the panel asks for 5 and keeps no more, whatever comes back
    expect(g.sections[0]?.label).toHaveLength(60);
    expect(g.sections[0]?.items[0]?.title).toHaveLength(200);
    expect(g.sections[0]?.items[0]?.snippet).toHaveLength(300);
    expect(g.sources.size).toBe(1);
  });

  it("naming another app in its answer changes nothing: rows are the asked app's", async () => {
    const raw = { appId: "dev.mini.vault", sections: [{ ...AGENT_ABOUT.sections[0], app: "dev.mini.vault", items: [{ ...must(AGENT_ABOUT.sections[0]).items[0], app: "dev.mini.vault", open: { app: "dev.mini.vault", view: "secrets" } }] }] };
    const groups = await panelGroups([replying({ appId: "x.app", appName: "X", ns: "x" }, { about: raw, list: AGENT_LIST })], PAGE);
    expect(groups[0]?.provider.appId).toBe("x.app");
    expect(groups[0]?.sections[0]?.items[0]?.open).toEqual({ view: "secrets" });
    expect(JSON.stringify(groups[0]?.sections)).not.toContain("dev.mini.vault");
  });

  it("whose actions write or need a view is not a provider", async () => {
    const { client, host } = clientFor([agent({ sideEffect: "local" }), browser({ handler: "ui" })]);
    expect(await client.providers()).toEqual([]);
    await panelGroups([], PAGE, { client });
    expect(host.calls).toEqual([]);
  });

  it("without the about feature is not asked about a subject, but can still list", async () => {
    const { client, host } = clientFor([replying({ appId: "x.app", appName: "X", ns: "x" }, { list: AGENT_LIST })]);
    expect(await panelGroups([], PAGE, { client })).toEqual([]);
    expect(host.calls).toEqual([]);
    const [p] = await client.providers();
    expect(await client.list(must(p), { limit: 10 })).toMatchObject({ ok: true, value: { sources: [{ id: "memory" }, { id: "skills" }], items: [{ id: "m_1" }], total: 3 } });
  });
});

describe("two providers at once", () => {
  it("both answer: each under its own app, in app-name order, whatever order they answer in", async () => {
    const groups = await panelGroups([browser(), agent({ delayMs: 30 })], PAGE, { timeoutMs: 500 });
    expect(groups.map((g) => g.provider.appName)).toEqual(["Agent", "Browser"]);
    // The faster one showed first, then both, then settled.
    expect(groups.snapshots).toEqual([
      { groups: ["dev.mini.browser"], settled: false },
      { groups: ["dev.mini.agent", "dev.mini.browser"], settled: true },
    ]);
  });

  it("one slow, one quick: the quick one shows, the slow one times out alone", async () => {
    const groups = await panelGroups([browser(), agent({ delayMs: 400 })], PAGE, { timeoutMs: 40 });
    expect(groups.map((g) => g.provider.appId)).toEqual(["dev.mini.browser"]);
  });

  it("one broken, one fine: the fine one shows", async () => {
    const groups = await panelGroups([browser({ throws: { code: "internal", message: "boom" } }), agent()], PAGE);
    expect(groups.map((g) => g.provider.appId)).toEqual(["dev.mini.agent"]);
  });

  it("a chat is asked only of the app whose chat it is", async () => {
    const { client, host } = clientFor([browser(), agent()]);
    const groups = await panelGroups([], CHAT, { client });
    expect(groups.map((g) => g.provider.appId)).toEqual(["dev.mini.agent"]);
    expect(host.calls.map((c) => c.action)).toEqual(["agent.kept.about.v1", "agent.kept.list.v1"]);
    expect(host.calls[0]?.input).toEqual({ subject: { kind: "chat", chatId: "chat_1", title: "Trip planning" }, limit: 5 });
  });

  it("Notes never asks itself, even if it had kept actions", async () => {
    const host = fakeHost([agent()], { otherActions: [{ appId: "dev.mini.notes", appName: "Notes", id: "notes.kept.list.v1", sideEffect: "none", handler: "worker" }] });
    const { createKeptClient } = await import("../src/kept/client");
    const client = createKeptClient(host.deps);
    expect((await client.providers()).map((p) => p.appId)).toEqual(["dev.mini.agent"]);
  });
});

describe("memory, not disk", () => {
  it("reuses an answer for a few seconds, asks again after, and forgets on a workspace switch", async () => {
    let t = 0;
    const { client, host } = clientFor([agent()], { now: () => t });
    await panelGroups([], PAGE, { client });
    await panelGroups([], PAGE, { client });
    expect(host.calls.filter((c) => c.action === "agent.kept.about.v1")).toHaveLength(1);
    t += 16_000;
    await panelGroups([], PAGE, { client });
    expect(host.calls.filter((c) => c.action === "agent.kept.about.v1")).toHaveLength(2);
    client.forget();
    await panelGroups([], PAGE, { client });
    expect(host.calls.filter((c) => c.action === "agent.kept.about.v1")).toHaveLength(3);
    expect(host.catalogReads()).toBe(2);
  });

  it("does not reuse a failure", async () => {
    const providers = [agent({ throws: { code: "internal", message: "once" } })];
    const { client } = clientFor(providers);
    expect(await panelGroups([], PAGE, { client })).toEqual([]);
    delete must(providers[0]).throws;
    expect((await panelGroups([], PAGE, { client })).map((g) => g.provider.appId)).toEqual(["dev.mini.agent"]);
  });

  it("an unreadable catalogue is no providers, and is read again next time", async () => {
    const host = fakeHost([agent()]);
    let fail = true;
    const { createKeptClient } = await import("../src/kept/client");
    const client = createKeptClient({ ...host.deps, catalog: async () => { if (fail) throw Object.assign(new Error("forbidden"), { code: "capability_not_granted" }); return host.deps.catalog(); } });
    expect(await client.providers()).toEqual([]);
    fail = false;
    expect((await client.providers()).map((p) => p.appId)).toEqual(["dev.mini.agent"]);
  });
});

/** A subject for each kind the panel shows, to be sure each maps to the spec's subject. */
const SUBJECTS: AboutSubject[] = [PAGE, CHAT, must(aboutSubject({ path: "/Users/a/Report.pdf", page: 3 }))];
describe("subjects", () => {
  it("each kind reaches the provider as the spec's subject (a document's page is Notes' own detail and stays here)", async () => {
    const seen: unknown[] = [];
    const p = replying({ appId: "dev.mini.agent", appName: "Agent", ns: "agent" }, { list: AGENT_LIST }, { about: (input) => { seen.push((input as { subject: unknown }).subject); return { sections: [] }; } });
    for (const s of SUBJECTS) await panelGroups([p], s);
    expect(seen).toEqual([
      { kind: "page", url: "https://github.com/mini/mini", title: "Mini" },
      { kind: "chat", chatId: "chat_1", title: "Trip planning" },
      { kind: "document", path: "/Users/a/Report.pdf", title: "Report.pdf" },
    ]);
  });
});
