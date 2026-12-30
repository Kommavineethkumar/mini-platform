// @vitest-environment happy-dom
// Marking voice messages as heard or as new in the list itself, for the ones that were read and not played.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";

const h = vi.hoisted(() => {
  const kv = new Map<string, unknown>(), subs = new Set<(e: { key: string }) => void>();
  const fail = { next: false };
  return { kv, subs, fail, store: {
    get: async (k: string) => structuredClone(kv.get(k)),
    set: async (k: string, v: unknown) => { kv.set(k, structuredClone(v)); for (const f of subs) f({ key: k }); },
    compareExchange: async (k: string, was: unknown, v: unknown) => {
      if (fail.next) { fail.next = false; throw new Error("The disk is busy"); }
      if (JSON.stringify(kv.get(k)) !== JSON.stringify(was)) return false;
      kv.set(k, structuredClone(v)); for (const f of subs) f({ key: k }); return true;
    },
  } };
});
vi.mock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: { context: {}, kv: h.store, on: (e: string, f: (x: { key: string }) => void) => { if (e === "storage.changed") h.subs.add(f); return () => h.subs.delete(f); } } }));
import { MESSAGES_KEY, readMessages, UNHEARD_MAX, unheardCount, type VoiceMessage } from "../src/core/messages";
import { MessageList, useMessages } from "../src/ui/Messages";
import worker from "../src/worker";

const host = document.createElement("div");
document.body.append(host);
afterEach(async () => { await act(async () => { render(null, host); }); h.kv.clear(); });
const flush = async () => { for (let i = 0; i < 12; i++) await act(async () => { await Promise.resolve(); }); };
const left = (id: string, over: Partial<VoiceMessage> = {}): VoiceMessage => ({ id, botId: "b1", who: "Scout", text: `Words of ${id}`, at: 1000 + Number(id.slice(1)), state: "left", ...over });
const Page = () => <MessageList list={useMessages()} call={async () => undefined} busy={false} />;
const mount = async (list: VoiceMessage[]) => { h.kv.set(MESSAGES_KEY, list); await act(async () => { render(<Page />, host); }); await flush(); };
const kept = () => readMessages(h.kv.get(MESSAGES_KEY));
const heard = (id: string) => kept().find((m) => m.id === id)?.heard === true;
const press = async (text: string) => {
  const el = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
  if (!el) throw new Error(`no button ${text}`);
  await act(async () => { el.click(); });
  await flush();
};
const menu = async (words: string) => { await act(async () => { host.querySelector<HTMLElement>(`[aria-label="More for the message “${words}”"]`)?.click(); }); await flush(); return [...document.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent); };

it("a message that was read is marked as heard from its menu, as new again, and Undo takes back the last of these", async () => {
  await mount([left("m1")]);
  expect(await menu("Words of m1")).toContain("Mark as heard");
  await press("Mark as heard");
  expect([heard("m1"), host.querySelector(".msg-dot")]).toEqual([true, null]);
  expect(host.textContent).toContain("Marked as heard.");
  await press("Undo");
  expect([heard("m1"), !!host.querySelector(".msg-dot")]).toEqual([false, true]);
  await menu("Words of m1"); await press("Mark as heard");
  expect(await menu("Words of m1")).toContain("Mark as new");
  await press("Mark as new");
  expect(heard("m1")).toBe(false);
  expect(host.textContent).toContain("Marked as new.");
});

it("offers neither for a message with nothing to hear, nor all at once for a single new one", async () => {
  await mount([left("m2"), left("m1", { state: "failed", why: "Not taken" })]);
  const rows = await menu("Words of m1");
  expect(rows).toContain("Copy");
  expect(rows.join()).not.toContain("Mark as");
  expect(host.textContent).not.toContain("Mark all as heard");
});

it("Mark all as heard lets bots leave messages again, keeps the rows in sight, and Undo makes only those new again", async () => {
  await mount([...Array.from({ length: UNHEARD_MAX }, (_, i) => left(`m${i + 1}`)), left("m99", { heard: true })]);
  const cap = async (_: string, op: string, i: { key: string; expected: { value?: unknown }; replacement: { value?: unknown } }) => (op === "get" ? { value: await h.store.get(i.key) } : { swapped: await h.store.compareExchange(i.key, i.expected.value, i.replacement.value) });
  const ctx = { actor: { kind: "external", name: "Codex" }, settings: {}, cap } as unknown as WorkerCtx;
  const leave = () => worker["voice.message.v1"]({ text: "One more" }, ctx);
  await expect(leave()).rejects.toMatchObject({ code: "conflict" });
  const before = host.querySelectorAll(".messages > li").length;
  await press("Mark all as heard");
  expect(unheardCount(kept())).toBe(0);
  expect(host.querySelectorAll(".messages > li").length).toBe(before);
  expect(host.textContent).toContain(`${UNHEARD_MAX} messages marked as heard.`);
  await press("Undo");
  expect([unheardCount(kept()), heard("m99")]).toEqual([UNHEARD_MAX, true]);
  await press("Mark all as heard");
  await expect(leave()).resolves.toBeDefined();
});

it("says so when it could not be marked, and the message stays new", async () => {
  await mount([left("m1"), left("m2")]);
  h.fail.next = true;
  await press("Mark all as heard");
  expect(unheardCount(kept())).toBe(2);
  expect(host.textContent).toContain("That did not work. Try again.");
  expect(host.textContent).not.toContain("marked as heard");
});
