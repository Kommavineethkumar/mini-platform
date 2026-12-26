// @vitest-environment happy-dom
// The main window's side of the floating launcher: a quiet pick is run here as the person and its words go back on the channel, with
// a way to press its Undo; what waits and what can be taken back are looked up again by id; nothing is answered while Mini is locked.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { InvokeRequest } from "@mini/types";
import { launcherChanges, takesBack } from "../../state/launcherUndo";
import { startLauncherLink } from "../../state/launcherLink";
import { protection } from "../../state/lock";
import { apps, contexts, dismissToast, paletteOpen, pendingRequests, reviewRequestId, toast, toasts } from "../../state/store";
import { must } from "../../testSupport";
import { handlePaletteDispatch } from "../commands";

const NOTES = "dev.mini.notes", obj = { type: "object", properties: {} };
const ACTIONS = [
  { id: "notes.create.v1", title: "Create a note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
  { id: "notes.trash.v1", title: "Trash a note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
  { id: "notes.share.v1", title: "Share a note", sideEffect: "external", handler: "worker", appId: NOTES, appName: "Notes", input: obj },
];
const ran: InvokeRequest[] = [];
let wait = false, deletes = false;
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS.map((a) => (deletes && a.id === "notes.trash.v1" ? { ...a, sideEffect: "destructive" } : a)), iconUrl: () => "", usageRecord: async () => ({}), requests: async () => [], coreSettings: async () => ({}), invoke: async (r: InvokeRequest) => {
    ran.push(r);
    if (wait) return { status: "pending", request: "r9" };
    return { status: "ok", invocation: "i", output: r.action === "notes.create.v1" ? { message: "Created the note.", undo: { action: "notes.trash.v1", input: { id: "n1" }, title: "Move it to Trash" } } : { message: "Moved it to Trash." } };
  } } };
});

let ch: BroadcastChannel, stop: () => void;
const heard = new Map<string, unknown>();
const until = async (nonce: string, ms = 1500) => { for (let i = 0; i < ms / 10 && !heard.has(nonce); i++) await new Promise((r) => setTimeout(r, 10)); return heard.get(nonce); };
const quiet = async (nonce: string, p: Record<string, unknown>) => { handlePaletteDispatch({ ...p, quiet: true, nonce }); return await until(nonce) as Record<string, unknown>; };
const ask = async (nonce: string, q: Record<string, unknown>) => { ch.postMessage({ ...q, nonce }); return until(nonce, 400); };

beforeEach(() => {
  ran.length = 0; heard.clear(); wait = false; deletes = false; paletteOpen.value = false; launcherChanges.value = []; reviewRequestId.value = null; pendingRequests.value = [];
  apps.value = [{ id: NOTES, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Notes", capabilities: [], entry: {}, views: [], actions: ACTIONS } }] as unknown as typeof apps.value;
  contexts.value = { local: [{ id: "w1", name: "One" }], accounts: [], active: { workspace: "w1" } } as unknown as typeof contexts.value;
  protection.value = null;
  stop = startLauncherLink(() => import("./linkAnswers"));
  ch = new BroadcastChannel("mini.launcher.link");
  ch.onmessage = (e: MessageEvent) => { if (e.data?.to) heard.set(e.data.to, e.data.answer); };
});
afterEach(() => { stop(); ch.close(); for (const t of toasts.peek()) dismissToast(t.id); protection.value = null; });

it("runs an unseen pick, says how it went there and not here, and takes it back by the number it gave", async () => {
  expect(await quiet("n1", { kind: "action", actionId: "notes.create.v1", title: "Create a note", input: { text: "Hi" } })).toEqual({ text: "Created the note.", icon: "check", action: "Undo", undo: true });
  expect(ran.map((r) => r.action)).toEqual(["notes.create.v1"]);
  expect(toasts.value).toEqual([]);
  // It is one of the changes this window can take back, and the floating launcher hears its name and id only.
  const changes = await ask("n2", { ask: "changes" }) as Record<string, unknown>[];
  expect(changes).toEqual([{ id: expect.any(String), line: "Created the note", at: expect.any(Number), appName: "Notes" }]);
  expect(await quiet("n3", { kind: "notice", of: "n1", press: "action" })).toMatchObject({ text: "Moved it to Trash." });
  expect(ran.map((r) => r.action)).toEqual(["notes.create.v1", "notes.trash.v1"]);
  expect(await ask("n4", { ask: "changes" })).toEqual([]);
});

it("does not run what sends something out without the person's second press", async () => {
  expect((await quiet("n1", { kind: "action", actionId: "notes.share.v1", input: {} })).text).toContain("needs your yes");
  expect(ran).toEqual([]);
});

it("asks for Mini to come forward when it waits for approval, and then opens the request", async () => {
  wait = true;
  expect(await quiet("n1", { kind: "action", actionId: "notes.create.v1", input: {} })).toMatchObject({ forward: true });
  expect(reviewRequestId.value).toBeNull();
  handlePaletteDispatch({ kind: "notice", of: "n1", press: "action" });
  await vi.waitFor(() => expect(reviewRequestId.value).toBe("r9"));
});

it("asks in this window before an Undo that deletes, wherever its button was pressed", async () => {
  deletes = true;
  await quiet("n1", { kind: "action", actionId: "notes.create.v1", input: {} });
  expect(await quiet("n2", { kind: "notice", of: "n1", press: "action" })).toMatchObject({ forward: true });
  expect(ran.map((r) => r.action)).toEqual(["notes.create.v1"]);
  expect(paletteOpen.value).toBe(false);
  handlePaletteDispatch({ kind: "notice", of: "n2", press: "action" });
  await vi.waitFor(() => expect(paletteOpen.value).toBe(true));
  expect(ran).toHaveLength(1);
});

it("takes a change back by its id, once", async () => {
  const back = vi.fn(); takesBack("Hid “Zoo” from the command bar", back, { done: "“Zoo” is there again." });
  const id = must(launcherChanges.value[0]).id;
  expect(await quiet("n1", { kind: "change", id })).toMatchObject({ text: "“Zoo” is there again." });
  expect((await quiet("n2", { kind: "change", id })).text).toContain("no longer be undone");
  expect(back).toHaveBeenCalledOnce();
});

it("lists what waits by name, and opens the request that was picked only while it waits", async () => {
  pendingRequests.value = [{ id: "r1", kind: "action", status: "pending", routedTo: "user", action: "notes.share.v1", actor: { kind: "app", appId: NOTES }, summary: "Send “Plan” to Sam", createdAt: Date.now() - 60_000, input: { body: "the secret words" } }] as unknown as typeof pendingRequests.value;
  const got = await ask("n1", { ask: "needs", what: "asks" }) as { count: number; rows: { id: string; title: string }[] };
  expect(got.count).toBe(1);
  expect(got.rows[0]?.title).toContain("Send “Plan” to Sam");
  expect(JSON.stringify(got)).not.toContain("secret words");
  handlePaletteDispatch({ kind: "need", id: must(got.rows[0]).id, ask: "asks" });
  await vi.waitFor(() => expect(reviewRequestId.value).toBe("r1"));
  reviewRequestId.value = null; pendingRequests.value = [];
  handlePaletteDispatch({ kind: "need", id: must(got.rows[0]).id, ask: "asks" });
  await vi.waitFor(() => expect(toasts.value.at(-1)?.text).toBe("That no longer waits for you."));
  expect(reviewRequestId.value).toBeNull();
});

it("answers nothing while Mini is locked, and runs nothing", async () => {
  protection.value = { state: "locked" } as unknown as typeof protection.value;
  expect(await ask("n1", { ask: "there" })).toBeUndefined();
  expect(await ask("n2", { ask: "needs", what: "needs" })).toBeUndefined();
  expect((await quiet("n3", { kind: "action", actionId: "notes.create.v1", input: {} })).text).toBe("Mini is locked.");
  expect(ran).toEqual([]);
});

it("leaves a notice that was here before alone", async () => {
  toast("Something else.");
  await quiet("n1", { kind: "action", actionId: "notes.create.v1", input: {} });
  expect(toasts.value.map((t) => t.text)).toEqual(["Something else."]);
});
