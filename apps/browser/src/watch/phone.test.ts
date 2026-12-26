// What of a watched page goes to the person's paired phone: one line, no address that could let somebody in, and nothing while it is off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Watch } from "./core/types";
import { PHONE_UPDATES_MAX, phoneLink, phoneUpdates } from "./phone";
import { UPDATES_KV } from "./updates";
import { WATCH_KV } from "./store";

const NOW = new Date(2026, 11, 24, 12, 0).getTime();
let now = NOW;
beforeEach(() => { now = NOW; vi.spyOn(Date, "now").mockImplementation(() => now); });
afterEach(() => { vi.restoreAllMocks(); });
const watch = (id: string, o: Partial<Watch> = {}): Watch => ({ id, url: `https://${id}.example/tickets`, title: `Page ${id}`, ask: "", rule: { kind: "change" }, every: 60, once: false, tell: "summary", allowModel: false, owner: { kind: "person" }, status: "on", createdAt: 1, updatedAt: 1, until: NOW * 2, nextAt: null, fails: 0, matches: 1, ...o }) as Watch;
const host = (watches: Watch[], o: { settings?: object; actor?: object; task?: string; seen?: object } = {}) => ({
  settings: { ...o.settings }, actor: o.actor ?? { kind: "user" }, ...(o.task ? { task: o.task } : {}),
  cap: async (_c: string, _op: string, args: { key?: string } = {}) => ({ value: args.key === WATCH_KV.list ? { v: 1, watches } : args.key === WATCH_KV.events
    ? { v: 1, next: 99, events: watches.map((w, i) => ({ seq: i + 1, kind: "match", at: NOW - (i + 1) * 60_000, watch: { id: w.id, url: w.url, title: w.title, ask: "" }, quote: "On sale now", added: ["On sale now", "A second line"], gone: ["Sold out before"] })) }
    : args.key === UPDATES_KV.seen ? { v: 1, pages: o.seen ?? {} } : null }),
}) as never;
const ask = (...a: Parameters<typeof host>) => phoneUpdates["browser.watch.phone.v1"]({}, host(...a));

it("gives one line of what is new, and nothing the page said before or that the person asked for", async () => {
  const out = await ask([watch("w_a", { tell: "notice", ask: "when my private words show" }), watch("w_b")]);
  expect(out).toEqual({ on: true, more: 0, quietUntil: null, updates: [
    { id: "w_a", title: "Page w_a", what: "“On sale now”", site: "w_a.example", at: NOW - 60_000, rightAway: true, link: "https://w_a.example/tickets#:~:text=On%20sale%20now" },
    { id: "w_b", title: "Page w_b", what: "“On sale now”", site: "w_b.example", at: NOW - 120_000, link: "https://w_b.example/tickets#:~:text=On%20sale%20now" },
  ] });
  for (const kept of ["Sold out", "second line", "private words"]) expect(JSON.stringify(out)).not.toContain(kept);
});

it("leaves out what was looked at, and counts what does not fit", async () => {
  expect((await ask([watch("a"), watch("b")], { seen: { a: NOW } })).updates.map((u) => u.id)).toEqual(["b"]);
  const many = await ask(Array.from({ length: PHONE_UPDATES_MAX + 3 }, (_, i) => watch(`w${i}`)));
  expect([many.updates.length, many.more]).toEqual([PHONE_UPDATES_MAX, 3]);
});

it("says when quiet hours end, and gives no page while the person has it off", async () => {
  now = new Date(2026, 11, 24, 23, 0).getTime();
  expect((await ask([watch("a")])).quietUntil).toBe(new Date(2026, 11, 25, 8, 0).getTime());
  expect(await ask([watch("a")], { settings: { updatesOnPhone: false, updatesQuiet: false } })).toEqual({ on: false, updates: [], more: 0, quietUntil: null });
});

it("gives no address that signs somebody in or holds a key", () => {
  for (const url of [
    "https://shop.example/list?token=abc", "https://shop.example/a?sessionid=1", "https://me:pw@shop.example/", "https://accounts.shop.example/", "https://shop.example/login",
    "https://shop.example/invite/8f3kq92mzx81ab77c", "https://shop.example/share/Zx81ab77c8f3kq92mPPqR7tYw2Lk0", "https://shop.example/a?d=Zx81ab77c8f3kq92mPPqR7tYw2Lk0", "file:///home/me/a", "not an address",
  ]) expect([url, phoneLink(url)]).toEqual([url, null]);
  expect(phoneLink("https://shop.example/a?size=M&utm_source=x")).toBe("https://shop.example/a?size=M");
  expect(phoneLink("https://app.example/#/guide", "New words")).toBe("https://app.example/#/guide:~:text=New%20words");
});

it("answers Mini itself, and no agent and no other app", async () => {
  await expect(ask([], { actor: { kind: "app", appId: "dev.mini.browser" } })).resolves.toMatchObject({ on: true });
  for (const o of [{ actor: { kind: "agent" } }, { actor: { kind: "external" } }, { actor: { kind: "app", appId: "dev.mini.dashboard" } }, { task: "run_1" }]) await expect(ask([watch("a")], o)).rejects.toMatchObject({ code: "forbidden" });
});
