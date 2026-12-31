// @vitest-environment happy-dom
// Voice is closed in the middle of something and opened again: the words are back, for the person who wrote them, until they are finished.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabScope } from "@mini/types";
import type { DebriefPlatform } from "../src/session/debrief";
import { scopeOf } from "./teamRoom";

const frame = vi.hoisted(() => ({ workspace: "local:mine", scope: {} as unknown, on: new Set<() => void>(), stored: new Set<(e: { key: string; workspace: string }) => void>(), kv: new Map<string, unknown>(), broken: false, sends: true }));
vi.mock("@mini/sdk", async (original) => {
  const real = await original<typeof import("@mini/sdk")>();
  const told = (key: string) => { for (const f of [...frame.stored]) f({ key, workspace: frame.workspace }); };
  const kv = {
    get: async (k: string) => { if (frame.broken) throw new Error("unreadable"); return frame.kv.get(k); },
    set: async (k: string, v: unknown) => { frame.kv.set(k, structuredClone(v)); told(k); }, delete: async (k: string) => { frame.kv.delete(k); told(k); },
  };
  const own: Record<string, unknown> = {
    kv, get context() { return { workspace: frame.workspace }; }, on: (type: string, f: () => void) => { if (type === "storage.changed") frame.stored.add(f); return () => frame.stored.delete(f); },
    collab: { scope: () => frame.scope, onScope: (f: () => void) => { frame.on.add(f); return () => frame.on.delete(f); } },
    ui: { toastError: () => {} }, intents: { send: async () => ({ ok: frame.sends }) },
  };
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k in own ? own[k as string] : Reflect.get(t, k)) }) };
});
const { Debrief } = await import("../src/ui/Debrief");
const { WriteDown } = await import("../src/ui/WriteDown");
const { hasUnfinished, useUnfinished, KEEP_AFTER_MS } = await import("../src/ui/useUnfinished");
const { readDebrief, readTalk } = await import("../src/core/unfinished");

let drafts = 0;
const made: string[] = [];
const platform: DebriefPlatform = {
  now: () => Date.now(), newId: () => `d${++drafts}`, after: () => () => {}, canRecord: () => true, startRecording: async () => { throw new Error("not here"); }, projects: async () => [], members: async () => [], createItem: async () => ({ id: "t" }),
  keepApps: async () => ({ note: async (t) => { made.push(t); return "n1"; }, task: async (t) => { made.push(t.title); return `k${made.length}`; } }),
};
function Talk() {
  const [typed, setTyped] = useState<Parameters<typeof WriteDown>[0]["draft"]>({ text: "", last: "ask" });
  useUnfinished("talk", typed.gone || !typed.text.trim() ? null : { text: typed.text, last: typed.last, ...(typed.spoken ? { spoken: true } : {}) }, { read: readTalk, restore: setTyped, leave: () => setTyped({ text: "", last: "ask" }) });
  return <WriteDown draft={typed} setDraft={setTyped} agent who="the Agent" ask={async () => ({ sent: true })} />;
}
let root: HTMLElement;
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };
const settled = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
const rest = async () => { await act(async () => { vi.advanceTimersByTime(KEEP_AFTER_MS + 10); }); await settled(); };
const open = async (el = <Debrief platform={platform} />) => { await act(() => render(el, root)); await settled(); };
const close = async () => { await act(() => render(null, root)); await settled(); };
const press = async (name: string) => { await act(() => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(name))).click()); await settled(); };
const write = async (t: string, el = root.querySelector("textarea")) => { await act(() => { must(el).value = t; must(el).dispatchEvent(new Event("input", { bubbles: true })); }); await settled(); };
const signIn = async (scope: CollabScope | { self?: undefined }) => { frame.scope = scope; await act(() => { for (const f of [...frame.on]) f(); }); await settled(); };
const box = () => must(root.querySelector("textarea")).value;
const TEXT = "The launch went well. Who tells the shop? Priya will write the runbook.";

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date(2026, 11, 24, 17, 5) }); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await close(); root.remove(); vi.useRealTimers(); frame.kv.clear(); frame.on.clear(); frame.workspace = "local:mine"; frame.scope = {}; frame.broken = false; frame.sends = true; made.length = 0; });

it("a debrief that was being written, and then its draft, are back when Voice opens again", async () => {
  await open(); await write(TEXT); await close();
  expect(await hasUnfinished("debrief", readDebrief)).toBe(true);
  await open();
  expect(box()).toBe(TEXT);
  expect(root.textContent).toContain("Kept on this device until you finish it.");
  await press("Make a draft"); await write("Launch day", root.querySelector<HTMLTextAreaElement>(".deb-draft .line-grow textarea")); await rest(); await close();
  vi.setSystemTime(new Date(2026, 11, 25, 9, 0));
  await open();
  expect([...root.querySelectorAll<HTMLTextAreaElement>(".deb-draft .line-grow textarea")].map((t) => t.value)).toEqual(["Launch day", "Who tells the shop?", "Priya will write the runbook"]);
  expect(root.textContent).toContain("From Yesterday, ");
});

it("what was written last night and made into a draft this morning means the days it meant then", async () => {
  vi.setSystemTime(new Date(2026, 11, 31, 23, 50));
  await open(); await write("It went well. Kim will call the bank tomorrow."); await rest(); await close();
  vi.setSystemTime(new Date(2027, 0, 1, 8, 0));
  await open(); await press("Make a draft");
  const said = () => must([...frame.kv.values()].map((v) => (v as { value: { draft?: { said?: number; title: string } } }).value.draft)[0]);
  await rest();
  expect([said().title, new Date(must(said().said)).getDate()]).toEqual([expect.stringMatching(/^Debrief .*2026/), 31]);
  await press("Discard draft");
  // The same with the page left open.
  await write("Kim will call the bank tomorrow."); vi.setSystemTime(new Date(2027, 0, 2, 0, 10));
  await press("Make a draft"); await rest();
  expect(new Date(must(said().said)).getDate()).toBe(1);
});

it("nothing is left behind once it is discarded, and Undo keeps it again", async () => {
  await open(); await write(TEXT); await press("Make a draft"); await rest();
  expect(frame.kv.size).toBe(1);
  await press("Discard draft");
  expect(frame.kv.size).toBe(0);
  await press("Undo"); await rest();
  expect(frame.kv.size).toBe(1);
});

it("nothing is left behind once it is a note and tasks, or was sent; a change after that is kept", async () => {
  await open(); await write(TEXT); await press("Make a draft"); await rest(); await press("Keep a note and one task");
  expect(made).toHaveLength(2); expect(frame.kv.size).toBe(0);
  await press("Close draft");
  await write("Another one. Kim will call the bank."); await press("Make a draft"); await rest(); expect(frame.kv.size).toBe(1);
  frame.sends = false; await press("Send to…"); await rest(); expect(frame.kv.size).toBe(1);
  frame.sends = true; await press("Send to…"); await rest(); expect(frame.kv.size).toBe(0);
  await write("Another two.", root.querySelector<HTMLTextAreaElement>(".deb-draft .line-grow textarea")); await rest();
  expect(frame.kv.size).toBe(1);
});

it("in a team's workspace the next person to sign in sees nothing of it, and signing out clears it", async () => {
  frame.workspace = "ws_1"; frame.scope = scopeOf("Asha");
  await open(); await write(TEXT); await rest(); await close();
  expect([...frame.kv.keys()]).toEqual(["voice.unfinished.debrief:usr_asha"]);
  frame.scope = scopeOf("Kim"); await open();
  expect(box()).toBe(""); expect(await hasUnfinished("debrief", readDebrief)).toBe(false);
  await close(); frame.scope = scopeOf("Asha"); await open();
  expect(box()).toBe(TEXT);
  await press("Make a draft"); await rest();
  await signIn({});
  expect(frame.kv.size).toBe(0); expect(root.textContent).not.toContain("launch went well"); expect(root.textContent).not.toContain("Undo");
});

it("what is in the box on Talk is back, and goes when it is sent on or cleared", async () => {
  await open(<Talk />); await write("Tell Priya the launch is on Tuesday"); await close();
  await open(<Talk />); expect(box()).toBe("Tell Priya the launch is on Tuesday");
  await press("Note"); expect(box()).toBe(""); expect(frame.kv.size).toBe(0);
  frame.kv.set("voice.unfinished.talk", { at: Date.now(), value: { text: "A long message", last: "ask", spoken: true } });
  await close(); await open(<Talk />);
  await press("Send to…"); expect(box()).toBe("A long message"); expect(frame.kv.size).toBe(0);
});

it("words that cannot be read are not written over, and Voice works as before", async () => {
  frame.kv.set("voice.unfinished.debrief", { at: Date.now(), value: { text: "Old words" } }); frame.broken = true;
  await open(); await write("New words"); await rest();
  expect(frame.kv.get("voice.unfinished.debrief")).toMatchObject({ value: { text: "Old words" } });
  expect(box()).toBe("New words");
});

it("a draft that is open in two windows goes from the other one once it is finished, so nothing is made twice", async () => {
  await open(); await write(TEXT); await press("Make a draft"); await rest();
  const first = root, second = document.createElement("div");
  document.body.append(second); root = second;
  await open();
  expect(root.querySelector(".deb-draft")).not.toBeNull();
  root = first; await press("Keep a note and one task");
  expect(made).toHaveLength(2); expect(first.textContent).toContain("Kept as a note and one task.");
  expect(second.querySelector(".deb-draft")).toBeNull();
  expect(second.textContent).toContain("That debrief was finished or discarded in another window.");
  // It is not in the way of the next one, and is not said for ever.
  root = second; await write("Another one. Kim will call the bank.");
  expect(second.textContent).not.toContain("in another window");
  await press("Make a draft"); await rest();
  expect(frame.kv.size).toBe(1);
  await close(); second.remove(); root = first;
});

it("words that were changed here stay, whatever another window does, and so do old words that the sweep may have taken", async () => {
  await open(); await write(TEXT); await press("Make a draft"); await rest();
  const line = () => must(root.querySelector<HTMLTextAreaElement>(".deb-draft .line-grow textarea"));
  await write("Changed here", line());
  await act(async () => { const { mini } = await import("@mini/sdk"); await mini.kv.delete("voice.unfinished.debrief"); }); await settled();
  expect(line().value).toBe("Changed here");
  await rest(); expect(frame.kv.size).toBe(1);
  vi.setSystemTime(new Date(2026, 11, 31, 18, 0));
  await act(async () => { const { mini } = await import("@mini/sdk"); await mini.kv.delete("voice.unfinished.debrief"); }); await settled();
  expect(line().value).toBe("Changed here");
});
