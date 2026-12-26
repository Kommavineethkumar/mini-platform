// @vitest-environment happy-dom
// An app whose page throws after it loaded sends `app.error` (the SDK runtime). The shell keeps the page and puts a quiet
// notice with Reload over it; a page the error left blank gets the error state; a dismissed notice stays dismissed until reload.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { AppFrame } from "./AppFrame";
import { frameById } from "./bridge";
import { api } from "../api/client";
import * as client from "../api/client";
import { layout, winW } from "../state/store";
import { must } from "../testSupport";

const appId = "dev.mini.notes";
const item = { id: "f1", appId, viewId: "main", slot: "pane" as const };
const app = { id: appId, version: "1.0.0", enabled: true, manifest: { name: "Notes", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } } as never;
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  layout.value = { mode: 1, items: [item] }; winW.value = 1600;
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const open = async () => {
  await act(async () => { render(h(AppFrame, { item, app }), root); });
  const frame = must(frameById(item.id));
  await act(async () => { await frame.handler({ type: "hello", doc: "d1" } as never); });
  return frame;
};
const send = (frame: NonNullable<ReturnType<typeof frameById>>, blank: boolean, message = "x is undefined") => act(async () => { await frame.handler({ type: "app.error", kind: "error", blank, message } as never); });

it("shows a quiet notice with Reload over a page that still works, and keeps the page", async () => {
  const frame = await open();
  expect(root.querySelector(".frame-fault")).toBeNull();
  await send(frame, false);
  const note = root.querySelector(".frame-fault");
  expect(note?.textContent).toContain("Notes ran into a problem");
  expect(note?.querySelector(".tt")?.getAttribute("title")).toBe("x is undefined");
  expect(root.querySelector("iframe")).not.toBeNull();
  expect(root.querySelector(".frame-note")).toBeNull();
});

it("Reload puts a new page in the frame and takes the notice away", async () => {
  const frame = await open();
  await send(frame, false);
  const first = root.querySelector("iframe");
  const reload = [...root.querySelectorAll(".frame-fault button")].find((b) => b.textContent === "Reload") as HTMLButtonElement;
  await act(async () => { reload.click(); });
  expect(root.querySelector(".frame-fault")).toBeNull();
  expect(root.querySelector("iframe")).not.toBe(first);
});

it("Dismiss silences further errors from the same page", async () => {
  const frame = await open();
  await send(frame, false);
  await act(async () => { (root.querySelector(".frame-fault button[aria-label=Dismiss]") as HTMLButtonElement).click(); });
  expect(root.querySelector(".frame-fault")).toBeNull();
  await send(frame, false, "another one");
  expect(root.querySelector(".frame-fault")).toBeNull();
});

it("shows the error state with Reload when the error left the page blank", async () => {
  const frame = await open();
  await send(frame, true, "render failed");
  const panel = root.querySelector(".frame-note");
  expect(panel?.textContent).toContain("Notes stopped working");
  expect(panel?.textContent).toContain("render failed");
  expect(root.querySelector(".frame-fault")).toBeNull();
});

it("a blank report is not downgraded by a later one that was not", async () => {
  const frame = await open();
  await send(frame, true);
  await send(frame, false, "later");
  expect(root.querySelector(".frame-note")).not.toBeNull();
  expect(root.querySelector(".frame-fault")).toBeNull();
});

it("an app made before 1.8.0 that could not save: Mini says so each time, and a page that could not read offers Reload", async () => {
  const frame = await open();
  const old = (reading: boolean) => act(async () => { await frame.handler({ type: "old.unsaved", reading } as never); });
  await old(false);
  expect(root.querySelector(".frame-fault")?.textContent).toBe("Your latest change in Notes may not be savedKeep it open, copy what you need, then make the change again.");
  await act(async () => { (root.querySelector(".frame-fault button[aria-label=Dismiss]") as HTMLButtonElement).click(); });
  expect(root.querySelector(".frame-fault")).toBeNull();
  await old(false);
  expect(root.querySelectorAll(".frame-fault")).toHaveLength(1);
  await send(frame, false); // one notice at a time, and this one matters more
  expect(root.querySelector(".frame-fault")?.textContent).toContain("may not be saved");
  await old(true);
  expect(root.querySelector(".frame-fault")?.textContent).toContain("Notes couldn't open what you saved");
  await act(async () => { ([...root.querySelectorAll(".frame-fault button")].find((b) => b.textContent === "Reload") as HTMLButtonElement).click(); });
  expect(root.querySelector(".frame-fault")).toBeNull();
});
