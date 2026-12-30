// @vitest-environment happy-dom
// A widget button's way back (state/widgetButton.ts): the button's own `undo`, or the one its action answered with.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ContextsTree, InstalledApp, WidgetAction } from "@mini/types";
import { api, HostError } from "../api/client";
import { apps, contexts, toasts } from "./store";
import { offerUndo, pressWidgetButton, runWidgetButton, runWidgetMany } from "./widgetButton";

const APP = "dev.test.notes";
const ACTIONS = [{ id: "n.create.v1", sideEffect: "local" }, { id: "n.delete.v1", sideEffect: "destructive" }, { id: "n.tell.v1", sideEffect: "external" }];
const ADD: WidgetAction = { id: "n.create.v1", label: "Write a note", input: { title: "Milk" }, done: "Note added" };
let output: unknown;
let invoke: ReturnType<typeof vi.fn>;
beforeEach(() => {
  apps.value = [{ id: APP, enabled: true, scope: { kind: "user" }, manifest: { id: APP, name: "Notes", views: [], capabilities: [], actions: ACTIONS, widgets: [] } }] as unknown as InstalledApp[];
  toasts.value = [];
  output = { id: "n1", undo: { action: "n.delete.v1", input: { id: "n1", expectedUpdatedAt: 5 }, title: "Move “Milk” to Trash" } };
  invoke = vi.fn(async () => ({ status: "ok", output }));
  vi.spyOn(api, "invoke").mockImplementation(invoke as never);
});
afterEach(() => { apps.value = []; contexts.value = null; toasts.value = []; vi.restoreAllMocks(); });

it("offers the undo an add's action answered with, beside what it says, and runs it", async () => {
  const refresh = vi.fn();
  expect(await runWidgetButton(APP, ADD, refresh)).toBe(true);
  const t = toasts.value.at(-1);
  expect([t?.text, t?.action]).toEqual(["Note added", "Undo"]);
  t?.onAction?.();
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  expect(invoke).toHaveBeenLastCalledWith({ action: "n.delete.v1", input: { id: "n1", expectedUpdatedAt: 5 } });
});

it("takes the answer's undo before the button's own, which was written when the card was drawn", async () => {
  const drawn = { ...ADD, undo: { id: "n.create.v1", input: { again: true } } };
  expect(await pressWidgetButton(APP, drawn)).toEqual({ status: "done", undo: { id: "n.delete.v1", input: { id: "n1", expectedUpdatedAt: 5 } } });
  output = { id: "n1" };
  expect(await pressWidgetButton(APP, drawn)).toEqual({ status: "done", undo: { id: "n.create.v1", input: { again: true } } });
});

it("offers no undo for a press that changed nothing, also when the button names one", async () => {
  output = { id: "n1", undo: null };
  await runWidgetButton(APP, { ...ADD, undo: { id: "n.create.v1", input: {} } }, () => undefined);
  expect(toasts.value.map((t) => [t.text, t.action])).toEqual([["Note added", undefined]]);
});

it("offers none for another app's action, one that sends something out of Mini, or a hint that is not one", async () => {
  for (const undo of [{ action: "other.delete.v1", input: {} }, { action: "n.tell.v1", input: {} }, { action: "n.delete.v1", input: "n1" }, "n.delete.v1", undefined]) {
    output = { id: "n1", undo };
    expect(await pressWidgetButton(APP, ADD)).toEqual({ status: "done" });
  }
  await runWidgetButton(APP, ADD, () => undefined);
  expect(toasts.value.at(-1)?.action).toBeUndefined();
});

it("says when what was finished comes again, where the answer tells", async () => {
  output = { done: true, next: { at: new Date(new Date().getFullYear() + 1, 0, 7, 19).getTime() } };
  await runWidgetButton(APP, { ...ADD, done: "Done" }, () => undefined);
  expect(toasts.value.at(-1)?.text.replace(/\s/g, " ")).toBe("Done. Next: Jan 7, 7:00 PM");
  output = { next: { at: "soon" } };
  await runWidgetButton(APP, { ...ADD, done: "Done" }, () => undefined);
  expect(toasts.value.at(-1)?.text).toBe("Done");
});

const lines = (...titles: string[]): WidgetAction[] => titles.map((title) => ({ ...ADD, input: { title } }));

it("adds a pasted list in order, says once how many, and one Undo takes them all back, the last first", async () => {
  invoke.mockImplementation(async (r: { action: string; input: { title?: string } }) => ({ status: "ok", output: r.action === "n.create.v1" ? { undo: { action: "n.delete.v1", input: { id: r.input.title } } } : {} }));
  const refresh = vi.fn();
  expect(await runWidgetMany(APP, lines("Milk", "Eggs"), refresh)).toEqual([null, null]);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(toasts.value.map((t) => [t.text, t.action])).toEqual([["2 added", "Undo"]]);
  toasts.value[0]?.onAction?.();
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  expect(invoke.mock.calls.slice(2).map(([r]) => r)).toEqual([{ action: "n.delete.v1", input: { id: "Eggs" } }, { action: "n.delete.v1", input: { id: "Milk" } }]);
  expect(toasts.value).toHaveLength(1);
});

it("goes on after one that fails and answers why, without its words in a notice, and offers no Undo that would leave some", async () => {
  invoke.mockImplementation(async (r: { input: { title: string } }) => {
    if (r.input.title === "Eggs") throw new HostError(400, { code: "invalid_input", message: "You already have Eggs." } as never);
    return { status: "ok", output: r.input.title === "Milk" ? output : {} };
  });
  expect(await runWidgetMany(APP, lines("Milk", "Eggs", "Bread"), () => undefined)).toEqual([null, "You already have Eggs.", null]);
  expect(toasts.value.map((t) => [t.text, t.action])).toEqual([["2 added", undefined]]);
});

it("stops asking a host that does not answer, and says nothing was added", async () => {
  invoke.mockRejectedValue(new TypeError("Failed to fetch"));
  const why = await runWidgetMany(APP, lines("Milk", "Eggs", "Bread"), () => undefined);
  expect([why.length, why.every((w) => /Cannot reach Mini/.test(w ?? "")), invoke.mock.calls.length, toasts.value.length]).toEqual([3, true, 1, 0]);
});

it("a press while the Portal can't be reached says so in plain words, without what the network library said", async () => {
  invoke.mockRejectedValue(new HostError(502, { code: "upstream_error", message: "Could not reach the portal: io: Connection refused (os error 111)" } as never));
  expect(await runWidgetButton(APP, ADD, () => undefined)).toBe(false);
  expect(toasts.value.at(-1)?.text).toBe("Could not reach the portal. Check your connection, then try again.");
});

const HOME = { workspace: "local:me" }, WORK = { account: "acc", org: "org", workspace: "acc/ws" };
const goTo = (active: ContextsTree["active"]) => { contexts.value = { active, local: [{ id: "local:me", name: "Personal" }], accounts: [{ id: "acc", status: "online", user: { id: "me", name: "Ana" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Acme", role: "member", projects: [] }] }] }] } as unknown as ContextsTree; };
/** The person goes to a workspace that does not have the app. */
const leave = () => { apps.value = []; goTo(WORK); };

it("takes a press back in the workspace it was made in, also from another one that does not have the app", async () => {
  goTo(HOME);
  await runWidgetButton(APP, ADD, () => undefined);
  leave();
  toasts.value.at(-1)?.onAction?.();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  expect(invoke).toHaveBeenLastCalledWith({ action: "n.delete.v1", input: { id: "n1", expectedUpdatedAt: 5 }, context: HOME });
  goTo(HOME); apps.value = [{ id: APP, enabled: true, manifest: { id: APP, name: "Notes", actions: ACTIONS } }] as unknown as InstalledApp[];
  offerUndo(APP, "Note added", output);
  leave();
  toasts.value.at(-1)?.onAction?.();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(3));
  expect(invoke.mock.calls[2]?.[0]).toMatchObject({ action: "n.delete.v1", context: HOME });
});

it("adds the rest of a list where the first of it went, and takes them all back there", async () => {
  goTo(HOME);
  invoke.mockImplementation(async (r: { action: string; input: { title?: string } }) => { leave(); return { status: "ok", output: r.action === "n.create.v1" ? { undo: { action: "n.delete.v1", input: { id: r.input.title } } } : {} }; });
  expect(await runWidgetMany(APP, lines("Milk", "Eggs"), () => undefined)).toEqual([null, null]);
  toasts.value.at(-1)?.onAction?.();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(4));
  expect(invoke.mock.calls.map(([r]) => r.context)).toEqual([HOME, HOME, HOME, HOME]);
});

it("says that the app is gone when Undo is pressed after it was removed", async () => {
  goTo(HOME);
  await runWidgetButton(APP, ADD, () => undefined);
  apps.value = [];
  toasts.value.at(-1)?.onAction?.();
  await vi.waitFor(() => expect(toasts.value.at(-1)?.text).toBe("That app is not in Mini any more."));
  expect(invoke).toHaveBeenCalledTimes(1);
});
