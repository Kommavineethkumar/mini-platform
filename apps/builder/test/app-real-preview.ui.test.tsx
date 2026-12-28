// @vitest-environment happy-dom
// "Use my data" under the app (Labs, docs/design/builder-real-preview.md): offered only with the switch on, on only from the
// person's press, and off again as soon as the app reads something new, is changed by hand or is another app.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import type { HostModel } from "../src/core/app/model";
import { draftOf } from "../src/core/blueprints";
import { type KvLike, Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import type { InstalledAction } from "../src/core/visual";
import { App, type Host } from "../src/ui/App";

const header: AppHeader = { name: "My day", description: "One page.", icon: "calendar", permissions: [] };
const page = (reads: string[]) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>My day</title></head><body><main><h1>My day</h1><p id="out"></p></main><script>${reads.map((id) => `mini.use("${id}", {}).then((r) => { document.getElementById("out").textContent = JSON.stringify(r); });`).join("\n")}</script></body></html>`;
const NOTES = "notes.list.v1", TASKS = "teamboard.tasks.list.v1";
const actions: InstalledAction[] = [[NOTES, "Notes"], [TASKS, "Board"]].map(([id = "", appName = ""]) => ({ id, title: id, appName, sideEffect: "none", handler: "worker" }));
const SECRET = "Packing for Goa";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { render(null, root); root.remove(); document.getElementById("mini-overlay-root")?.remove(); });

const button = (name: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const press = (name: string) => act(async () => { const b = button(name); if (!b) throw new Error(`No button ${name}`); b.click(); });
const frame = () => root.querySelector('iframe[title="Your app"]') as HTMLIFrameElement;
const locked = () => frame().srcdoc.includes("bootLocked") || (frame().getAttribute("srcdoc") ?? "").includes("bootLocked");

/** The frame says something to Builder over the channel of the document it shows. */
const say = (payload: object, on = frame()) => act(async () => {
  const channel = /"channel":"([^"]+)"/.exec(on.getAttribute("srcdoc") ?? on.srcdoc)?.[1];
  window.dispatchEvent(new MessageEvent("message", { source: on.contentWindow as never, origin: "null", data: { miniPreview: 1, channel, payload: JSON.stringify(payload) } }));
  await new Promise((r) => setTimeout(r, 5));
});

async function openBuilder(over: { settings?: Record<string, unknown>; draft?: Partial<Draft>; mine?: boolean; reads?: string[]; reply?: string } = {}) {
  const app = await commit(undefined, { html: page(over.reads ?? [NOTES]), header, ask: "My day", status: "done", ...(over.mine === false ? {} : { mine: true }) });
  const seen: string[] = [];
  const complete = vi.fn(async function* (messages: { role: string; content: string }[]) {
    seen.push(...messages.map((m) => m.content));
    if (over.reply) yield { type: "text" as const, text: over.reply };
    yield { type: "done" as const };
  });
  const kept = new Map<string, unknown>();
  const kv: KvLike = { get: async (k) => kept.get(k), set: async (k, v) => { kept.set(k, v); } };
  const model: HostModel = { complete, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) };
  const readApp = vi.fn(async () => ({ notes: [{ title: SECRET }] }));
  const smoke = vi.fn(async (_html: string) => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} }));
  const host: Host = {
    store: new Store(kv), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, model, actions, readApp, smoke,
    settings: () => ({ labsRealPreview: true, ...over.settings }),
  };
  await act(async () => { render(h(App, { initial: { ...withApp(draftOf("focus"), app), name: "My day", surfaces: ["main"], ...over.draft }, host }), root); });
  await vi.waitFor(() => expect(frame()).not.toBeNull());
  return { readApp, smoke, seen, kept };
}
const send = async (words: string) => {
  const box = root.querySelector("textarea") as HTMLTextAreaElement;
  await act(async () => { box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Send");
};

describe("Use my data", () => {
  it("is not there with the switch off, for a page made elsewhere, or for a teammate's app", async () => {
    for (const over of [{ settings: { labsRealPreview: false } }, { mine: false }, { draft: { fromTeam: { app: "app~a~b", number: 1, version: "0".repeat(64) } } }]) {
      await openBuilder(over);
      expect(button("Use my data")).toBeUndefined();
      expect(root.querySelector(".bd-real")).toBeNull();
      act(() => render(null, root));
    }
  });

  it("reads nothing until it is pressed, then exactly what the app asks for, in a frame of its own, until it is put back", async () => {
    const { readApp, kept, seen } = await openBuilder();
    const sample = frame();
    expect(root.querySelector(".bd-real")?.textContent).toContain("This is not your own data yet.");
    // The page asks before the press: nobody answers.
    await say({ type: "use", id: 1, action: NOTES, input: {} });
    expect(readApp).not.toHaveBeenCalled();

    await press("Use my data");
    expect(frame()).not.toBe(sample);
    expect(frame().getAttribute("sandbox")).toBe("allow-scripts allow-forms allow-modals");
    expect(locked()).toBe(true);
    expect(root.querySelector(".bd-real")?.textContent).toContain("This is your own data from Notes. It stays in this preview.");
    expect(document.head.querySelector("meta[data-mini-frames]")?.getAttribute("content")).toBe("frame-src 'none'");
    const win = frame().contentWindow;
    const answers = vi.spyOn(win as Window, "postMessage").mockImplementation(() => {});
    await say({ type: "use", id: 1, action: NOTES, input: { limit: 2 } });
    await say({ type: "use", id: 2, action: TASKS, input: {} });
    // Whatever else the page says with the data in it is not heard.
    for (const type of ["ask", "error", "toast", "title", "pointed", "retext", "marks", "call"]) await say({ type, id: 3, prompt: SECRET, message: SECRET, text: SECRET, title: SECRET, kind: "log", what: SECRET, before: SECRET, after: SECRET, path: "p" });
    await say({ type: "views", names: ["My day", SECRET], at: 1 });
    expect(readApp.mock.calls).toEqual([[NOTES, { limit: 2 }]]);
    expect(answers.mock.calls.map((c) => c[0]).filter((m) => (m as { type?: string }).type === "use-result")).toEqual([
      expect.objectContaining({ id: 1, output: JSON.stringify({ notes: [{ title: SECRET }] }) }),
      expect.objectContaining({ id: 2, error: "This shows once the app is in your Mini." }),
    ]);

    const own = frame();
    await press("Back to sample data");
    expect(frame()).not.toBe(own);
    expect(locked()).toBe(false);
    expect(root.innerHTML).not.toContain(SECRET);
    expect(JSON.stringify([...kept])).not.toContain(SECRET);
    expect(seen.join("\n")).not.toContain(SECRET);
  });

  it("goes back to samples when a change makes the app read something more, and does not come back by itself", async () => {
    const more = page([NOTES, TASKS]);
    const reply = `@@APP\n${JSON.stringify(header)}\n@@END\n${more}`;
    const { smoke, seen } = await openBuilder({ reply });
    await press("Use my data");
    expect(locked()).toBe(true);
    await send("Show my tasks from Board too");
    await vi.waitFor(() => expect(button("Allow")).toBeDefined());
    expect(smoke.mock.calls.every(([html]) => !html.includes("bootLocked") && !html.includes(SECRET))).toBe(true);
    // Still the version they pressed it for, until the new one is kept.
    expect(locked()).toBe(true);
    await press("Allow");
    await vi.waitFor(() => { expect(button("Use my data")).toBeDefined(); expect(locked()).toBe(false); });
    expect(root.querySelector(".bd-real")?.textContent).toContain("This is not your own data yet.");
    await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-label^="Undo"], button[title^="Undo"]')?.click(); });
    expect(locked()).toBe(false);
    expect(seen.join("\n")).not.toContain(SECRET);
  });

  it("goes back to samples when the app is changed by hand or compared", async () => {
    await openBuilder({ settings: { labsWords: true, labsNoCode: false } });
    await press("Use my data");
    expect(locked()).toBe(true);
    await press("Edit text");
    expect(locked()).toBe(false);
    await press("Edit text");
    expect(button("Use my data")).toBeDefined();
    expect(locked()).toBe(false);
  });
});
