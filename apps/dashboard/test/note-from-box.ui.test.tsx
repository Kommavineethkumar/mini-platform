// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { render } from "preact";
import type { ActionDef } from "../src/core/types";
import { NOTE_ACTION } from "../src/core/noteFromBox";
import { button, labHost, mountLab, press, settle, type LabHost } from "./labKit";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { render(null, root); });

const NOTES: ActionDef = { id: NOTE_ACTION, appId: "dev.mini.notes", title: "Create a note", sideEffect: "local" };
const box = () => {
  const i = root.querySelector<HTMLInputElement>('[aria-label="Ask the agent anything"]');
  if (!i) throw new Error("No box");
  return i;
};
const type = async (text: string) => { await act(async () => { box().value = text; box().dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const mount = async (over: Partial<LabHost>) => {
  const host = labHost([], over);
  await mountLab(root, { host, items: [{ id: "g", ref: { t: "builtin", id: "greeting" }, size: "xl" }], workspace: () => "local:one" });
  return host;
};
const status = () => root.querySelector(".g-status")?.textContent;

it("keeps what was typed as a note, without asking the Agent, and opens it", async () => {
  const invokePerson = vi.fn(async () => ({ id: "n1" })), askAgent = vi.fn(async () => "intent" as const), actions = vi.fn(async () => [NOTES]);
  const host = await mount({ actions, invokePerson, askAgent });
  expect(button("Save as note")).toBeUndefined();
  expect(actions).not.toHaveBeenCalled();
  await type("  Call Priya about Friday ");
  await press("Save as note");
  expect(invokePerson.mock.calls).toEqual([[NOTE_ACTION, { text: "Call Priya about Friday", expectedWorkspace: "local:one" }]]);
  expect(askAgent).not.toHaveBeenCalled();
  expect(status()).toBe("Saved to Notes.");
  expect(box().value).toBe("");
  expect(document.activeElement).toBe(box());
  await press("Open the note");
  expect(host.opened).toContainEqual(expect.objectContaining({ app: "dev.mini.notes", params: { noteId: "n1" } }));
});

it("keeps the words in the box when Notes refuses, and says why", async () => {
  await mount({ actions: async () => [NOTES], invokePerson: async () => { throw { code: "request_denied" }; } });
  await type("Call Priya");
  await press("Save as note");
  expect(status()).toBe("You said no to that.");
  expect(box().value).toBe("Call Priya");
  expect(button("Open the note")).toBeUndefined();
});

it("is not offered without Notes, or when the apps cannot be asked", async () => {
  await mount({ actions: async () => [] });
  await type("Call Priya");
  expect(button("Save as note")).toBeUndefined();
  render(null, root);
  await mount({ actions: async () => { throw new Error("no"); } });
  await type("Call Priya");
  expect(button("Save as note")).toBeUndefined();
});
