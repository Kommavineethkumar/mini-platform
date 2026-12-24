// @vitest-environment happy-dom
// A hand-off that opened an app's view gives that view the keyboard, once the host has opened it and its frame is there.
import { signal } from "@preact/signals";
import { afterEach, expect, it, vi } from "vitest";

const front = vi.hoisted(() => ({ value: null as unknown as { value: { id: string; appId: string } | null } }));
vi.mock("../state/store", async () => { front.value = signal(null); return { focused: front.value }; });
const { focusAppView } = await import("./focusReturn");

const add = <K extends keyof HTMLElementTagNameMap>(tag: K, item?: string) => { const el = document.createElement(tag); if (item) el.dataset.item = item; else el.tabIndex = 0; if (tag === "iframe") el.tabIndex = 0; document.body.append(el); return el; };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isFront = (id: string, app: string) => { front.value.value = { id, appId: `dev.mini.${app}` }; };
afterEach(() => { document.body.replaceChildren(); front.value.value = null; });

it("waits for the view the host opens, and does not take the one it was asked from", async () => {
  const from = add("iframe", "e1");
  isFront("e1", "editor");
  from.focus();
  focusAppView("dev.mini.files");
  await pause(60);
  expect(document.activeElement).toBe(from);
  isFront("f1", "files"); // opened, and not drawn yet
  await pause(60);
  expect(document.activeElement).toBe(from);
  const files = add("iframe", "f1");
  await vi.waitFor(() => expect(document.activeElement).toBe(files));
});

it("leaves the keyboard where the person has taken it since, and to a page the system draws", async () => {
  const field = add("input"), files = add("iframe", "f1");
  focusAppView("dev.mini.files");
  field.focus();
  isFront("f1", "files");
  await pause(80);
  expect(document.activeElement).toBe(field);
  field.blur();
  files.setAttribute("data-native", "");
  focusAppView("dev.mini.files", 100);
  await pause(160);
  expect(document.activeElement).not.toBe(files);
});

it("takes it from the control the hand-off was started with", async () => {
  const button = add("button"), files = add("iframe", "f1");
  button.focus();
  isFront("f1", "files");
  focusAppView("dev.mini.files", 100);
  await pause(160);
  expect(document.activeElement).toBe(button);
  focusAppView("dev.mini.files", 2000, button);
  await vi.waitFor(() => expect(document.activeElement).toBe(files));
});
