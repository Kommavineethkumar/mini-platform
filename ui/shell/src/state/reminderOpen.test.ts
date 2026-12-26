// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openAbout } from "./reminderOpen";
import * as openUrls from "./openUrl";
import { apps, contexts, layout, toasts } from "./store";

const appOf = (id: string, enabled = true) => ({ id, enabled, manifest: { id, name: id, version: "1", views: [{ id: "main", title: id, slots: ["pane"] }], entry: { ui: "index.html" } } });
beforeEach(() => {
  apps.value = [appOf("dev.mini.notes"), appOf("dev.mini.files", false)] as never;
  contexts.value = { active: { workspace: "ws_1" }, local: [], accounts: [] } as never;
  layout.value = { mode: 1, items: [] } as never; toasts.value = [];
});
afterEach(() => vi.restoreAllMocks());

it("opens the thing in its app", () => {
  expect(openAbout({ app: "dev.mini.notes", params: { noteId: "n1" }, workspace: "ws_1" })).toBe(true);
  expect(layout.value.items[0]).toMatchObject({ appId: "dev.mini.notes", params: { noteId: "n1" } });
});
it("opens a page by its address", () => {
  const open = vi.spyOn(openUrls, "openUrl").mockReturnValue(true);
  openAbout({ app: "dev.mini.browser", url: "https://example.com" });
  expect(open).toHaveBeenCalledWith("https://example.com", "dev.mini.browser");
});
it("says why when it is in another workspace, or its app is off", () => {
  expect(openAbout({ app: "dev.mini.notes", params: {}, workspace: "ws_2" })).toBe(false);
  expect(toasts.value.at(-1)?.text).toContain("another workspace");
  expect(openAbout({ app: "dev.mini.files", params: {} })).toBe(false);
  expect(toasts.value.at(-1)?.text).toContain("not here any more");
  expect(layout.value.items).toEqual([]);
});

// Put off from its notice: it stays kept until done, and leaves the list here without being told as done.
import { againInput } from "./reminderTimersModel";
import { answers, putOffHere, wentOff } from "./reminderWent";
describe("put off from the notice", () => {
  it("set anew, one kept until done stays so; a timer never is", () => {
    expect(againInput("Take pills", 0, undefined, 600_000, true)).toMatchObject({ text: "Take pills", keep: true });
    expect(againInput("Take pills", 0)).not.toHaveProperty("keep");
    expect(againInput("5-minute timer is up", 0, undefined, 600_000, true)).not.toHaveProperty("keep");
  });
  it("one the app has named is moved there: it leaves here and nobody is told it is done", () => {
    const done = vi.fn(); answers.done = done;
    wentOff.value = [{ text: "Take pills", at: 1, id: "pills" }, { text: "Unnamed", at: 2 }];
    expect([putOffHere("Take pills"), putOffHere("Unnamed"), putOffHere("Nothing")]).toEqual(["pills", undefined, undefined]);
    expect([wentOff.value.map((w) => w.text), done.mock.calls.length]).toEqual([["Unnamed"], 0]);
    wentOff.value = []; answers.done = undefined;
  });
});
import { syncCame } from "./reminderWent";
it("one that came while Mini was closed is known as missed", () => {
  syncCame([{ id: "m", text: "Call mum", at: Date.now() - 60_000, missed: true }, { id: "s", text: "Stretch", at: Date.now() - 30_000 }]);
  expect(wentOff.value.map((w) => [w.id, w.missed === true])).toEqual([["m", true], ["s", false]]);
  wentOff.value = [];
});
