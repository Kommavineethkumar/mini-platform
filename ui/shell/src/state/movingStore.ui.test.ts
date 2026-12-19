// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { MovingPage } from "../pages/moving";
import { apps, contexts } from "./store";
import { labMoving } from "./labSignals";
import { boxOf } from "./moving";
import { __resetMovingForTests, BROWSER_APP, IMPORT_ACTION, move, moveIn, movingBusy, openMoving, pickBookmarksFile } from "./movingStore";

const HTML = '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://fixture.invalid/">Example</A></DL>';
const workspace = (id: string) => { contexts.value = { local: [], accounts: [], active: { workspace: id } }; };
const count = () => boxOf(move.peek(), "bookmarks")?.count;
const preview = { status: "ok", output: { recognized: true, added: 1 }, invocation: "fixture" } as const;
const props = { navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() };
let target: HTMLElement;

beforeEach(() => {
  localStorage.clear();
  __resetMovingForTests();
  target = document.createElement("div");
  workspace("home");
  apps.value = [{ id: BROWSER_APP, enabled: true, manifest: { actions: [{ id: IMPORT_ACTION }] } }] as never;
  labMoving.value = true;
  vi.spyOn(api, "invoke").mockResolvedValue(preview);
});
afterEach(() => {
  act(() => render(null, target));
  __resetMovingForTests();
  contexts.value = null;
  apps.value = [];
  labMoving.value = false;
  vi.restoreAllMocks();
});

describe("Moving day's file preview belongs to one visit", () => {
  it("does not send a file read from an earlier visit after switching away and back", async () => {
    let read: () => void = () => undefined;
    const file = new File([HTML], "fixture.html");
    vi.spyOn(file, "text").mockImplementation(() => new Promise((resolve) => { read = () => resolve(HTML); }));
    openMoving();
    const picking = pickBookmarksFile(file);
    workspace("other");
    openMoving();
    workspace("home");
    openMoving();
    read();
    await picking;
    expect(api.invoke).not.toHaveBeenCalled();
    expect(count()).toBeNull();
  });

  it("does not land a dry run in a newly opened visit to the same workspace", async () => {
    let finish: () => void = () => undefined;
    vi.mocked(api.invoke).mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(preview); }));
    openMoving();
    const picking = pickBookmarksFile(new File([HTML], "fixture.html"));
    await vi.waitFor(() => expect(api.invoke).toHaveBeenCalledWith({ action: IMPORT_ACTION, input: expect.objectContaining({ dryRun: true }) }));
    openMoving();
    finish();
    await picking;
    expect(count()).toBeNull();
    expect(boxOf(move.peek(), "bookmarks")?.note).toBeUndefined();

    await pickBookmarksFile(new File([HTML], "new-fixture.html"));
    expect(count()).toBe(1);
    expect(api.invoke).toHaveBeenCalledTimes(2);
  });

  it("lets a reopened visit start its own preview without waiting for the old one", async () => {
    let finishOld: () => void = () => undefined;
    let finishNew: () => void = () => undefined;
    const fresh = { ...preview, output: { recognized: true, added: 2 } };
    vi.mocked(api.invoke)
      .mockImplementationOnce(() => new Promise((resolve) => { finishOld = () => resolve(preview); }))
      .mockImplementationOnce(() => new Promise((resolve) => { finishNew = () => resolve(fresh); }));
    const close = openMoving();
    const oldPick = pickBookmarksFile(new File([HTML], "old-fixture.html"));
    await vi.waitFor(() => expect(api.invoke).toHaveBeenCalledTimes(1));
    close();

    const closeNew = openMoving();
    const newPick = pickBookmarksFile(new File([HTML], "new-fixture.html"));
    try {
      await vi.waitFor(() => expect(api.invoke).toHaveBeenCalledTimes(2));
      finishOld();
      await oldPick;
      expect(movingBusy.peek()).toBe(true);
      expect(count()).toBeNull();
      finishNew();
      await newPick;
      expect(count()).toBe(2);
      expect(movingBusy.peek()).toBe(false);
    } finally {
      finishOld();
      finishNew();
      await Promise.all([oldPick, newPick]);
      closeNew();
    }
  });

  it("keeps a real move busy when its visit closes and reopens", async () => {
    let finish: () => void = () => undefined;
    vi.mocked(api.invoke).mockResolvedValueOnce(preview)
      .mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(preview); }));
    const close = openMoving();
    await pickBookmarksFile(new File([HTML], "fixture.html"));
    const pending = moveIn();
    close();
    const closeNew = openMoving();
    try {
      expect(movingBusy.peek()).toBe(true);
      await pickBookmarksFile(new File([HTML], "second-fixture.html"));
      expect(api.invoke).toHaveBeenCalledTimes(2);
    } finally {
      finish();
      await pending;
      closeNew();
    }
    expect(movingBusy.peek()).toBe(false);
  });

  it("does not ask for a preview after the person leaves the page", async () => {
    let read: () => void = () => undefined;
    const file = new File([HTML], "fixture.html");
    vi.spyOn(file, "text").mockImplementation(() => new Promise((resolve) => { read = () => resolve(HTML); }));
    act(() => render(h(MovingPage, props), target));
    const picking = pickBookmarksFile(file);
    act(() => render(null, target));
    read();
    await picking;
    expect(api.invoke).not.toHaveBeenCalled();
    expect(count()).toBeNull();
  });
});
