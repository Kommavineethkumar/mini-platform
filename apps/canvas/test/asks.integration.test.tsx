// @vitest-environment happy-dom
// Asking a teammate to look, with two real people: one Portal, a Mini host for each, and the Canvas's own page as each of them.
// Ben gets one row in his inbox that names the board and the question; opening it brings up the thread; Asha sees that Ben is on it.
// Runs only with MINI_E2E_BINARY (tools/e2e/two-people.ts); it needs `pnpm build` first.
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const CANVAS = "dev.mini.canvas";
Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? 800 : 0; } });
Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? 600 : 0; } });
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;

async function page(m: Mini, params: Record<string, unknown> = {}) {
  vi.resetModules();
  const seen = new Proxy(m, { get: (t, k) => (k === "view" ? { ...t.view, params } : Reflect.get(t, k)) });
  vi.doMock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: seen }));
  const [{ render, h }, { App }] = await Promise.all([import("preact"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  render(h(App, {}), root);
  await until("the board", () => root.querySelector("canvas:not([hidden])"));
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.textContent?.trim() === name || b.getAttribute("aria-label")?.startsWith(name)) && !b.disabled);
  return {
    text: () => root.textContent ?? "", root,
    press: async (name: string) => { (await until(name, () => button(name))).click(); },
    leave() { render(null, root); root.remove(); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a question to Ben reaches his inbox once, opens at its thread, and Asha sees that he is on it", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [CANVAS], project: "Launch" });
  const pages: { leave(): void }[] = [];
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), a = await asha.mini(CANVAS), b = await ben.mini(CANVAS);
    const shapes = await a.collab.room("canvas");
    await shapes.update("seed:1", { kind: "frame", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 400, h: 300, rot: 0, fill: "none", stroke: "neutral", text: "Pricing" });
    const comments = await a.collab.room("canvas-feedback");
    await comments.update("t:aaaaaaaaaaaaaaaa", { kind: "thread", frame: "seed:1", author: { id: asha.id, name: "Asha" }, text: "Draft prices", created: 1, resolved: null });

    const pa = await page(a); pages.push(pa);
    await until("the marker", () => pa.root.querySelector<HTMLButtonElement>(".fb-pin")?.click() === undefined && pa.root.querySelector(".feedback .chat-compose textarea:not([readonly])"));
    const field = pa.root.querySelector<HTMLTextAreaElement>(".feedback .chat-compose textarea");
    if (!field) throw new Error("no field");
    field.value = "@Ben is 14 right?"; field.dispatchEvent(new Event("input", { bubbles: true }));
    await pa.press("Ask Ben");
    await until("the ask", () => pa.text().includes("Waiting for Ben"));

    // biome-ignore lint/suspicious/noExplicitAny: the Portal's rows, read field by field
    const inbox = async () => ((await ben.call("GET", `/portal/${ben.account}/orgs/${ben.context.org}/notifications`)) as any).notifications as { kind: string; body: string; title: string; messageId: string }[];
    const [note] = await until("Ben's inbox", async () => { const n = await inbox(); return n.length ? n : null; });
    expect(note).toMatchObject({ kind: "message", body: `@{user:${ben.id}} Question on the Launch board, about Pricing: is 14 right?` });
    expect(note?.title).toMatch(/^canvas:/);

    const pb = await page(b, { chat: true, message: note?.messageId }); pages.push(pb);
    await until("the thread", () => pb.text().includes("Asha asked you"));
    await pb.press("I am on it");
    await until("Asha to see it", () => pa.text().includes("Ben is on it"));
    expect(await inbox()).toHaveLength(1);

    // He answers in the inbox's own row, and does not have to say it a second time on the board.
    const all = ((await ben.call("GET", `/portal/${ben.account}/orgs/${ben.context.org}/notifications`)) as { notifications: { conversationId: string }[] }).notifications;
    await ben.call("POST", `/portal/${ben.account}/orgs/${ben.context.org}/conversations/${all[0]?.conversationId}/messages`, { body: `@{user:${asha.id}} Yes, 14`, clientId: "inb-1", replyTo: note?.messageId });
    await until("Asha to have his answer", () => pa.text().includes("Ben answered") && pa.text().includes("Yes, 14"));
  } finally {
    for (const p of pages) p.leave();
    await t.end();
  }
}, 120_000);
