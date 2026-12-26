// The manifest against the worker, who may call, and what Mini draws from Articles without its window: the widget and the launcher.
import { checkLauncherScreen, checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import type { WorkerCtx } from "@mini/sdk/worker";
import type { WidgetData } from "@mini/types";
import { launcherActionAllowed, launcherCommandsOf, launcherSearchOf, type LauncherItem } from "@mini/types/launcher";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import manifest from "../manifest.json";
import { NEW_DAYS } from "../src/core/cadence";
import { KEYS, LIMITS } from "../src/core/types";
import worker, { NO_AGENTS, NOT_THIS_APP } from "../src/worker";
import { BROWSER, fake, rss, YOU } from "./fake";

const FROM_BROWSER = ["articles.site.find.v1", "articles.site.follow.v1", "articles.saved.put.v1", "articles.saved.picture.v1", "articles.saved.done.v1"];
type Any = Record<string, (input: unknown, ctx: WorkerCtx) => Promise<unknown>>;
const run = worker as unknown as Any;
const sideOf = (id: string) => manifest.actions.find((a) => a.id === id)?.sideEffect;

describe("the manifest", () => {
  it("is valid, and names just what the worker does", () => {
    expect(checkManifest(manifest)).toEqual([]);
    expect(Object.keys(worker).sort()).toEqual(manifest.actions.map((a) => a.id).sort());
    expect(manifest.capabilities.map((c) => c.id)).toEqual(["storage.kv", "net.fetch", "schedule", "condense"]);
    expect(manifest.capabilities[1]).toMatchObject({ hosts: ["*"], publicOnly: true });
  });
  it("is honest about what an action does", () => {
    for (const id of ["articles.site.find.v1", "articles.site.follow.v1", "articles.refresh.v1", "articles.page.fetch.v1", "articles.picture.fetch.v1", "articles.line.write.v1", "articles.copies.keep.v1", "articles.copies.check.v1"]) expect(sideOf(id), id).toBe("external");
    for (const id of ["articles.site.unfollow.v1", "articles.saved.remove.v1", "articles.highlight.remove.v1"]) expect(sideOf(id), id).toBe("destructive");
    // Undo runs its action from Mini's bar, which never offers one that reaches out of Mini.
    for (const id of ["articles.site.restore.v1", "articles.saved.restore.v1", "articles.highlight.restore.v1"]) expect(sideOf(id), id).toBe("local");
  });
  it("an action that reads writes nothing and asks no site", async () => {
    for (const a of manifest.actions.filter((x) => x.sideEffect === "none")) {
      const f = fake({ web: { "https://river.example/feed": rss([{ n: 1, daysAgo: 1 }]) } });
      const { site } = await f.worker["articles.site.follow.v1"]({ feed: "https://river.example/feed" }, f.ctx);
      const post = (await f.worker["articles.posts.list.v1"]({ scope: "new" }, f.ctx)).posts[0];
      const saved = (await f.worker["articles.saved.put.v1"]({ url: "https://a.example/", title: "x", blocks: [{ t: "p", spans: [{ text: "x" }] }] }, f.ctx)).page;
      const before = JSON.stringify([...f.store]), asked = f.asked.length;
      await run[a.id]?.({ keys: [`mine:${saved.id}`], pages: [{ url: "https://a.example/", quotes: ["x"] }], scope: "new", items: [{ siteId: site.id, id: post?.id }], siteId: site.id, id: a.id.includes("saved") ? saved.id : post?.id }, f.ctx);
      expect([a.id, JSON.stringify([...f.store]) === before, f.asked.length]).toEqual([a.id, true, asked]);
    }
  });
  it("keeps the numbers that are written twice the same", () => expect(NEW_DAYS).toBe(LIMITS.newDays));
});

describe("who may call", () => {
  const refusedBy = async (id: string, actor: WorkerCtx["actor"]) => {
    const f = fake();
    const e = await run[id]?.({}, f.as(actor)).then(() => null, (x: Error & { code?: string }) => x);
    return e?.code === "forbidden" ? e.message : null;
  };
  it.each(manifest.actions.map((a) => a.id))("%s", async (id) => {
    expect(await refusedBy(id, YOU)).toBeNull();
    expect(await refusedBy(id, { kind: "app", appId: "dev.mini.articles" })).toBeNull();
    // Mini's agent, also when it runs in Articles' name, and one from outside.
    expect(await refusedBy(id, { kind: "agent", runId: "run_1", appId: "dev.mini.agent" })).toBe(NO_AGENTS);
    expect(await refusedBy(id, { kind: "agent", runId: "run_1", appId: "dev.mini.articles" })).toBe(NO_AGENTS);
    expect(await refusedBy(id, { kind: "external", agentId: "a", name: "Helper" })).toBe(NO_AGENTS);
    // Recipes has three small ones of its own, behind the person's switch: recipes.test.ts.
    if (!id.startsWith("articles.recipes.")) expect(await refusedBy(id, { kind: "app", appId: "dev.mini.recipes" })).toBe(NOT_THIS_APP);
    expect(await refusedBy(id, BROWSER)).toBe(FROM_BROWSER.includes(id) ? null : NOT_THIS_APP);
  });
  it("a refusal touches nothing", async () => {
    const f = fake();
    for (const a of manifest.actions) await run[a.id]?.({ id: "s1", url: "https://a.example/", feed: "https://a.example/" }, f.as({ kind: "external", agentId: "a", name: "x" })).catch(() => {});
    expect([f.store.size, f.asked.length]).toEqual([0, 0]);
  });
});

const setUp = async () => {
  const web: Record<string, string> = {};
  const feeds = { busy: 0.05, slow: 20, middle: 4 };
  for (const [name, every] of Object.entries(feeds)) web[`https://${name}.example/feed`] = rss(Array.from({ length: 30 }, (_, i) => ({ n: `${name}-${i}`, title: `${name} ${i}`, daysAgo: i * every + 0.01 })), { title: name });
  const f = fake({ web });
  for (const name of Object.keys(feeds)) await f.worker["articles.site.follow.v1"]({ feed: `https://${name}.example/feed` }, f.ctx);
  return f;
};

describe("the widget", () => {
  it("shows a preview Mini can draw", () => {
    const w = manifest.widgets[0];
    expect(checkWidgetData(w?.preview)).toBeNull();
    expect(w?.action).toBe("articles.widget.new.v1");
  });
  it("shows new posts, quiet sites first, and says no number", async () => {
    const f = await setUp();
    const read = (limit?: number) => f.worker["articles.widget.new.v1"](limit ? { limit } : {}, f.ctx);
    const d = await read();
    expect(checkWidgetData(d)).toBeNull();
    expect(d.items?.map((i) => i.title)).toEqual(["slow 0", "middle 0", "busy 0", "slow 1", "middle 1"]);
    expect(d.items?.[0]).toMatchObject({ subtitle: "slow", private: true, open: { app: "dev.mini.articles", view: "main", params: { site: expect.any(String), post: expect.any(String) } } });
    expect(JSON.stringify([d.title, d.glance, d.footer])).not.toMatch(/\d/);
    expect((await read(2)).items).toHaveLength(2);
    expect(f.widgets.length).toBeGreaterThan(0);
    for (const pushed of f.widgets) expect(checkWidgetData(pushed)).toBeNull();
  });
  it("follows what is read, renamed and unfollowed, without reading a list of posts", async () => {
    const f = await setUp();
    const { posts } = await f.worker["articles.posts.list.v1"]({ scope: "new" }, f.ctx);
    const { sites } = await f.worker["articles.sites.list.v1"]({}, f.ctx);
    const slow = sites.find((s) => s.title === "slow")?.id ?? "";
    await f.worker["articles.site.update.v1"]({ id: slow, title: "Quiet one" }, f.ctx);
    await f.worker["articles.posts.mark.v1"]({ items: posts.filter((p) => p.siteId !== slow).map((p) => ({ siteId: p.siteId, id: p.id })), read: true }, f.ctx);
    for (const key of [...f.store.keys()]) if (key.startsWith("posts:")) f.store.delete(key);
    const d: WidgetData = await f.worker["articles.widget.new.v1"]({}, f.ctx);
    expect(new Set(d.items?.map((i) => i.subtitle))).toEqual(new Set(["Quiet one"]));
    await f.worker["articles.site.unfollow.v1"]({ id: slow }, f.ctx);
    const none = await f.worker["articles.widget.new.v1"]({}, f.ctx);
    expect(checkWidgetData(none)).toBeNull();
    expect(none.empty?.text).toBe("Nothing new. New posts show here when a site you follow has one.");
    expect((await worker["articles.widget.new.v1"]({}, fake().ctx)).empty?.text).toMatch(/^Follow a site/);
  });
});

describe("in Mini's launcher", () => {
  const checked = (answer: unknown) => {
    expect(checkLauncherScreen(answer)).toBeNull();
    const s = answer as { items?: LauncherItem[]; sections?: { title: string; items: LauncherItem[] }[]; empty: { title: string } };
    const items = s.items ?? s.sections?.flatMap((x) => x.items) ?? [];
    for (const a of items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(answer))).toBeLessThan(512 * 1024);
    return { ...s, items };
  };
  it("declares its commands, found by the words people know", () => {
    const commands = launcherCommandsOf(manifest);
    expect(commands.map((c) => [c.id, c.mode, c.title])).toEqual([["add", "open", "Add a site or page"], ["bring", "open", "Bring sites from another reader"], ["words", "open", "Words to watch or leave out"], ["saved", "screen", "Search saved pages"], ["new", "screen", "Show new posts"]]);
    for (const word of ["rss", "feed", "atom", "read later", "news", "opml", "import", "filter", "mute"]) expect(commands.some((c) => c.keywords?.includes(word)), word).toBe(true);
    // The words of the trade stay in the keywords.
    expect(JSON.stringify([manifest.launcher.commands.map((c) => [c.title, c.subtitle]), manifest.widgets, manifest.description, manifest.capabilities, manifest.intents])).not.toMatch(/\b(?:RSS|feeds?|atom|OPML|unread|cache)\b/i);
  });
  it("shows new posts by site, each of which opens", async () => {
    // At noon: how often a site posts is counted by calendar day, and soon after midnight its last day has hardly begun.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 24, 12) });
    onTestFinished(() => { vi.useRealTimers(); });
    const f = await setUp();
    const s = checked(await f.worker["articles.launcher.new.v1"]({}, f.ctx));
    expect(s.sections?.map((x) => x.title)).toEqual(["slow · About twice a month", "middle · About twice a week", "busy · About 20 a day"]);
    expect(s.items[0]).toMatchObject({ title: "slow 0", actions: [{ do: "open", view: "main", params: { site: expect.any(String), post: expect.any(String) } }, { do: "link" }, { do: "copy" }, { do: "run", action: "articles.posts.mark.v1" }] });
    expect(checked(await worker["articles.launcher.new.v1"]({}, fake().ctx)).empty.title).toBe("No sites yet");
  });
  it("finds a site and a saved page by name for the launcher's search, and Return opens them", async () => {
    const f = await setUp();
    await f.worker["articles.saved.put.v1"]({ url: "https://a.example/1", title: "Slow bread", blocks: [{ t: "p", spans: [{ text: "x" }] }] }, f.ctx);
    expect(launcherSearchOf(manifest)?.action).toBe("articles.launcher.find.v1");
    const { items } = checked(await f.worker["articles.launcher.find.v1"]({ query: "slow" }, f.ctx));
    const { sites } = await f.worker["articles.sites.list.v1"]({}, f.ctx);
    const first = (title: string) => items.find((i) => i.title === title)?.actions?.[0];
    expect(first("slow")).toMatchObject({ do: "open", view: "main", params: { tab: "sites", site: sites.find((s) => s.title === "slow")?.id } });
    expect(first("Slow bread")).toMatchObject({ do: "open", view: "main", params: { saved: expect.any(String) } });
  });
  it("searches saved pages", async () => {
    const f = fake();
    for (const n of [1, 2]) await f.worker["articles.saved.put.v1"]({ url: `https://a.example/${n}`, title: `Page ${n}`, blocks: [{ t: "p", spans: [{ text: "words ".repeat(400) }] }] }, f.ctx);
    const s = checked(await f.worker["articles.launcher.saved.v1"]({ query: "2" }, f.ctx));
    expect(s.items.map((i) => [i.title, i.subtitle, i.tags])).toEqual([["Page 2", "a.example", [{ text: "2 min" }]]]);
    // It opens where the words stand, and shows that line.
    const words = checked(await f.worker["articles.launcher.saved.v1"]({ query: "WORDS page" }, f.ctx));
    expect(words.items).toHaveLength(2);
    expect(words.items[0]).toMatchObject({ detail: { text: expect.stringMatching(/^words words/) }, actions: [{ do: "open", view: "main", params: { saved: words.items[0]?.id, find: "WORDS page" } }, { do: "link" }, { do: "copy" }, { do: "run" }] });
    expect(checked(await f.worker["articles.launcher.saved.v1"]({ query: "zz" }, f.ctx)).empty.title).toBe("No saved pages match");
    expect(checked(await worker["articles.launcher.saved.v1"]({}, fake().ctx)).empty.title).toBe("No saved pages yet");
  });
  it("fits whatever a site writes", async () => {
    const f = fake(), nasty = "\u202e\u200b漢字😀".repeat(80);
    for (let i = 0; i < 30; i++) {
      f.store.set(KEYS.site(`s${i}`), { id: `s${i}`, title: nasty, home: "", feed: `https://x${i}.example/`, addedAt: 1, perWeek: 100 });
      f.store.set(KEYS.posts(`s${i}`), Array.from({ length: 20 }, (_, k) => ({ id: `p${k}`, siteId: `s${i}`, title: nasty.slice(0, 300), url: `https://x.example/${"y".repeat(k === 1 ? 3000 : 900)}`, at: Date.now(), seenAt: Date.now(), summary: nasty.slice(0, 280), words: 5 })));
    }
    expect(checked(await f.worker["articles.launcher.new.v1"]({}, f.ctx)).items.length).toBeGreaterThan(50);
  });
});
