// @vitest-environment happy-dom
// A widget button's way back (state/widgetButton.ts): the button's own `undo`, or the one its action answered with.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { InstalledApp, WidgetAction } from "@mini/types";
import { api } from "../api/client";
import { apps, toasts } from "./store";
import { pressWidgetButton, runWidgetButton } from "./widgetButton";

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
afterEach(() => { apps.value = []; toasts.value = []; vi.restoreAllMocks(); });

it("offers the undo an add's action answered with, beside what it says, and runs it", async () => {
  const refresh = vi.fn();
  expect(await runWidgetButton(APP, ADD, refresh)).toBe(true);
  const t = toasts.value.at(-1);
  expect([t?.text, t?.action]).toEqual(["Note added", "Undo"]);
  t?.onAction?.();
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  expect(invoke).toHaveBeenLastCalledWith({ action: "n.delete.v1", input: { id: "n1", expectedUpdatedAt: 5 } });
});

it("keeps the button's own undo before the answer's", async () => {
  expect(await pressWidgetButton(APP, { ...ADD, undo: { id: "n.create.v1", input: { again: true } } })).toEqual({ status: "done", undo: { id: "n.create.v1", input: { again: true } } });
});

it("offers none for another app's action, one that sends something out of Mini, or a hint that is not one", async () => {
  for (const undo of [{ action: "other.delete.v1", input: {} }, { action: "n.tell.v1", input: {} }, { action: "n.delete.v1", input: "n1" }, "n.delete.v1", undefined]) {
    output = { id: "n1", undo };
    expect(await pressWidgetButton(APP, ADD)).toEqual({ status: "done" });
  }
  await runWidgetButton(APP, ADD, () => undefined);
  expect(toasts.value.at(-1)?.action).toBeUndefined();
});
