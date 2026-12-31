// @vitest-environment happy-dom
// Work that was cut off (docs/design/builder-go-on.md): what the person sees of it, and Go on, which writes only what is missing.
import type { ModelChunk } from "@mini/sdk";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { Thread, type ThreadProps } from "../src/ui/Thread";

const rows = Array.from({ length: 80 }, (_, i) => `<p>Line ${i} of the page, with a few words in it.</p>`).join("\n");
const PAGE = `<!doctype html>\n<html lang="en">\n<head><title>Bikes</title></head>\n<body>\n<main>\n<h1>Bikes</h1>\n${rows}\n</main>\n</body>\n</html>`;
const REPLY = `@@SAY Made a bike list.\n@@APP {"name":"Bikes","description":"Lend out bikes","icon":"box","permissions":[]}\n${PAGE}`;
const PLAN = "APP: Bikes - lends out bikes\nFOR: a bike club\nDATA: bikes\nSCREEN: a list\nDONE WHEN:\n- The list shows";
const CUT = Math.floor(REPLY.length * 0.6);

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });
const settle = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const find = (words: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === words || b.getAttribute("aria-label") === words);
const press = async (words: string) => { const b = find(words); if (!b) throw new Error(`No ${words}: ${root.textContent}`); await act(async () => { b.click(); }); await settle(); };
const box = () => root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea")?.value;
const type = async (words: string) => {
  const b = root.querySelector<HTMLTextAreaElement>("textarea");
  if (!b) throw new Error("no box");
  await act(async () => { b.value = words; b.dispatchEvent(new Event("input", { bubbles: true })); });
};

type Step = string | { text: string; end: "wait" | Error };
/** A model that gives one scripted answer for each call, and Mini's storage as a map that outlives the screen. */
function world(steps: Step[], kv = new Map<string, unknown>()) {
  const asked: string[] = [];
  const complete = async function* (m: readonly { content: string }[], o: { signal: AbortSignal }): AsyncIterable<ModelChunk> {
    // Its icon and its pictures are drawn beside the writing, in calls of their own.
    if (/^You draw/.test(m[0]?.content ?? "")) { yield { type: "text", text: "None." }; yield { type: "done" }; return; }
    const s = steps[asked.length];
    asked.push(m.at(-1)?.content ?? "");
    if (s === undefined) throw new Error("Nothing scripted");
    const text = typeof s === "string" ? s : s.text;
    for (let i = 0; i < text.length; i += 900) yield { type: "text", text: text.slice(i, i + 900) };
    if (typeof s !== "string") {
      if (s.end !== "wait") throw s.end;
      await new Promise<void>((_r, no) => o.signal.addEventListener("abort", () => no(new Error("aborted"))));
    }
    yield { type: "done" };
  };
  const store = () => new Store({ get: async (k: string) => structuredClone(kv.get(k) ?? null), set: async (k: string, v: unknown) => { if (v === null) kv.delete(k); else kv.set(k, structuredClone(v)); } } as never);
  const typed = { get: async () => structuredClone(kv.get("typed")), set: async (b: unknown) => { kv.set("typed", structuredClone(b)); } };
  const host = (): Host => ({
    typedWords: typed as never, store: store(), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model: { complete: complete as never, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) },
  });
  const show = async (initial: Draft) => { await act(async () => { render(h(App, { initial, host: host() }), root); }); await settle(); };
  const left = () => [...kv].filter(([k]) => k.startsWith("builder:unfinished:")).map(([, v]) => v as { ask: string; reply?: string; why?: string });
  return { asked, kv, show, store, left, more: (...s: Step[]) => { steps.length = asked.length; steps.push(...s); } };
}
const gone = () => Object.assign(new Error("The connection was lost."), { code: "network" });
const made = async (): Promise<Draft> => withApp({ ...draftOf("focus"), projectId: "p1", name: "Bikes" }, await commit(undefined, { html: PAGE, header: { name: "Bikes", description: "", icon: "box", permissions: [] }, ask: "Lend out bikes", status: "done" }));
const build = async (w: ReturnType<typeof world>) => {
  await w.show(draftOf("focus"));
  await type("Lend out bikes to the club members");
  await press("Make it");
};

describe("a first version that is cut off", () => {
  it("says what happened and what is there, and Go on writes the rest", async () => {
    const w = world([PLAN, { text: REPLY.slice(0, CUT), end: gone() }]);
    await build(w);
    await vi.waitFor(async () => { await settle(); expect(find("Go on")).toBeTruthy(); });
    const stage = root.querySelector(".bd-build")?.textContent ?? "";
    expect(stage).toContain("Your app isn't finished yet");
    expect(stage).toMatch(/Part of the app is written, about \d+ lines\. Go on writes the rest\./);
    expect(w.left()[0]).toMatchObject({ why: "failed", reply: REPLY.slice(0, CUT) });
    const n = w.asked.length;
    w.more(REPLY.slice(CUT), "@@OK", "@@OK", "@@OK");
    await press("Go on");
    await vi.waitFor(async () => { await settle(); expect(root.querySelector(".bd-turn-say")?.textContent).toContain("Made a bike list."); });
    expect(w.asked[n]).toContain("Go on from the exact next character");
    expect(w.left()).toEqual([]);
    expect(find("Go on")).toBeUndefined();
  });

  it("keeps what is there when the person stops it, and a new ask lets it go", async () => {
    const w = world([PLAN, { text: REPLY.slice(0, CUT), end: "wait" }]);
    await build(w);
    await vi.waitFor(async () => { await settle(); expect(find("Stop")).toBeTruthy(); expect(w.asked).toHaveLength(2); });
    await settle(60);
    await press("Stop");
    expect(root.querySelector(".bd-build")?.textContent).toContain("You stopped before the app was ready");
    expect(box()).toContain("Lend out bikes");
    expect(w.left()[0]?.why).toBe("stopped");
    w.more({ text: "", end: "wait" });
    await press("Start over");
    await settle();
    expect(w.left()).toEqual([]);
    expect(w.asked.at(-1)).not.toContain("Go on from the exact next character");
  });

  it("is there again after Mini was closed: on Start, and one press goes on", async () => {
    const w = world([PLAN, { text: REPLY.slice(0, CUT), end: "wait" }]);
    await build(w);
    await vi.waitFor(async () => { await settle(); expect(w.asked).toHaveLength(2); });
    await settle(60);
    // The screen goes with the work still running, as when Mini is quit.
    await act(async () => { render(null, root); });
    await settle();
    expect(w.left()[0]).toMatchObject({ ask: "Lend out bikes to the club members", reply: REPLY.slice(0, CUT) });
    expect(w.left()[0]?.why).toBeUndefined();
    const again = await w.store().open();
    w.more(REPLY.slice(CUT), "@@OK", "@@OK", "@@OK");
    await w.show(again);
    await vi.waitFor(async () => { await settle(); expect(root.querySelector(".bd-start")?.textContent).toContain("Builder was cut off while it made this: Lend out bikes"); });
    await press("Go on");
    await vi.waitFor(async () => { await settle(); expect(root.querySelector(".bd-turn-say")?.textContent).toContain("Made a bike list."); });
    expect(w.left()).toEqual([]);
  });

  it("opens from Your apps where it stopped, and an app that is made opens as ever", async () => {
    const w = world([PLAN, { text: REPLY.slice(0, CUT), end: gone() }]), kept = w.store();
    const other = await kept.create("Van keys");
    await kept.save({ ...(await made()), id: other.id, projectId: other.projectId, name: "Van keys" });
    await build(w);
    await vi.waitFor(async () => { await settle(); expect(find("Go on")).toBeTruthy(); });
    const open = (name: string) => act(async () => { [...root.querySelectorAll<HTMLElement>(".bd-app-open")].find((b) => b.textContent?.includes(name))?.click(); });
    await press("Apps");
    await open("Van keys");
    await settle(40);
    expect(root.querySelector(".bd-start")).toBeNull();
    expect(find("Go on")).toBeUndefined();
    await press("Apps");
    await open("Lend out bikes");
    await vi.waitFor(async () => { await settle(); expect(root.querySelector(".bd-build")?.textContent).toContain("Your app isn't finished yet"); });
    expect(root.querySelector(".bd-start")).toBeNull();
  });
});

describe("a change that is cut off", () => {
  const change = `@@SAY Renamed it.\n<<<<<<< SEARCH\n<h1>Bikes</h1>\n=======\n<h1>Club bikes</h1>\n${rows}\n>>>>>>> REPLACE`;
  it("says so in the chat with the app as it was, and Go on finishes it", async () => {
    const d = await made();
    const w = world([{ text: change.slice(0, 2000), end: gone() }]);
    await w.show(d);
    await type("Rename it to Club bikes, keep all else");
    await press("Send");
    await vi.waitFor(async () => { await settle(); expect(find("Go on")).toBeTruthy(); });
    const said = root.querySelector(".bd-turn-problem")?.textContent ?? "";
    expect(said).toContain("This change isn't finished yet.");
    expect(said).toContain("Your app is as it was.");
    w.more(change.slice(2000), "@@OK", "@@OK", "@@OK");
    await press("Go on");
    await vi.waitFor(async () => { await settle(); expect(root.textContent).toContain("Renamed it."); });
    expect(w.left()).toEqual([]);
  });

  it("can be let go", async () => {
    const d = await made();
    const w = world([{ text: change.slice(0, 2000), end: gone() }]);
    await w.show(d);
    await type("Rename it to Club bikes, keep all else");
    await press("Send");
    await vi.waitFor(async () => { await settle(); expect(find("Discard")).toBeTruthy(); });
    await press("Discard");
    expect(find("Go on")).toBeUndefined();
    expect(w.left()).toEqual([]);
  });
});

describe("the chat", () => {
  const show = (p: Partial<ThreadProps>) => act(async () => { render(h(Thread, { turns: [], head: -1, onSend: () => {}, onStop: () => {}, ...p } as ThreadProps), root); });
  it("lists what is done above what is being done", async () => {
    await show({ running: { ask: "Lend out bikes", done: ["Planned what it will do", "Wrote the first version"], progress: "Checking the app…" } });
    expect([...root.querySelectorAll(".bd-turn-done li")].map((l) => l.textContent)).toEqual(["Planned what it will do", "Wrote the first version"]);
    expect(root.querySelector(".bd-turn-progress")?.textContent).toBe("Checking the app…");
  });
  it("says that the last checks were left out", async () => {
    const d = await made();
    await show({ turns: d.app?.turns ?? [], head: 0, cutShort: true });
    expect(root.textContent).toContain("Your AI model stopped answering during the last checks, so they were left out. The app starts, and it is kept.");
  });
});

describe("the words of a change that came to nothing", () => {
  const ask = async (words: string) => {
    const b = root.querySelector<HTMLTextAreaElement>(".bd-thread-composer textarea") as HTMLTextAreaElement;
    await act(async () => { b.value = words; b.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { b.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await settle();
  };
  const close = async () => { await act(async () => { render(null, root); }); await settle(); };

  it("are in the box again when Mini was closed before the model wrote anything", async () => {
    const w = world([{ text: "", end: "wait" }]);
    await w.show(await made());
    await ask("Add who has the bike");
    await vi.waitFor(async () => { await settle(); expect(w.asked.length).toBeGreaterThan(0); });
    expect(box()).toBe("");
    await close();
    await w.show(await made());
    await vi.waitFor(async () => { await settle(); expect(box()).toBe("Add who has the bike"); });
  });

  it("are in the box again after another app, or Mini closed, when it failed, and go once a change is made", async () => {
    const w = world([{ text: "", end: gone() }]), kept = w.store(), app = await made();
    await kept.save(app);
    const other = await kept.create("Van keys");
    await kept.save({ ...app, id: other.id, projectId: other.projectId, name: "Van keys" });
    await w.show(app);
    await ask("Add who has the bike");
    await vi.waitFor(async () => { await settle(); expect(root.textContent).toContain("That change didn't go through."); });
    const open = (name: string) => act(async () => { [...root.querySelectorAll<HTMLElement>(".bd-app-open")].find((b) => b.textContent?.includes(name))?.click(); });
    await press("Apps");
    await open("Van keys");
    await vi.waitFor(async () => { await settle(); expect(box()).toBe(""); });
    await press("Apps");
    await open("Bikes");
    await vi.waitFor(async () => { await settle(); expect(box()).toBe("Add who has the bike"); });
    await close();
    await w.show(app);
    await vi.waitFor(async () => { await settle(); expect(box()).toBe("Add who has the bike"); });
    w.more(`@@SAY Added it.\n<<<<<<< SEARCH\n<h1>Bikes</h1>\n=======\n<h1>Bikes and who has them</h1>\n>>>>>>> REPLACE\n`, "@@OK", "@@OK");
    await ask("Add who has the bike");
    await vi.waitFor(async () => { await settle(); expect(root.textContent).toContain("Added it."); });
    await close();
    expect(JSON.stringify(w.kv.get("typed"))).not.toContain("who has the bike");
  });
});
