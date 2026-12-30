// @vitest-environment happy-dom
import type { Layout } from "@mini/types";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { contexts, flushSave, layout, status, switchContext, toasts } from "../state/store";
import { MoveDialog } from "./Overlays";

const workspaces = [{ id: "local:source", name: "Source" }, { id: "local:destination", name: "Destination" }];
const destination = `/api/v1/layout/versioned?workspace=${encodeURIComponent(workspaces[1].id)}`;
const pane = (id: string) => ({ id, appId: "core", viewId: "settings", slot: "pane" as const, params: { page: id } });
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let root: HTMLDivElement;

beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  status.value = null;
  contexts.value = { active: { workspace: workspaces[0].id }, local: workspaces, accounts: [] };
  layout.value = { mode: 2, items: [pane("left"), pane("right")] };
  toasts.value = [];
});

afterEach(() => {
  flushSave();
  act(() => render(null, root));
  root.remove();
  vi.unstubAllGlobals();
});

function chooseDestination(...ids: string[]) {
  act(() => {
    render(h("div", {}, ids.map((id) => h(MoveDialog, { id, key: id }))), root);
    for (const button of root.querySelectorAll<HTMLButtonElement>("[role=menuitem]")) button.click();
  });
}

it("merges two concurrent moves into the destination and closes both source panes", async () => {
  let saved: Layout = { mode: "1", panes: [pane("existing")] };
  let revision = 0;
  let reads = 0;
  let conflicts = 0;
  let bothRead = () => {};
  const waitForBothReads = new Promise<void>((resolve) => { bothRead = resolve; });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url !== destination) return response({});
    if (init.method === "GET") {
      const snapshot = { layout: saved, revision: String(revision) };
      reads++;
      if (reads === 2) bothRead();
      if (reads <= 2) await waitForBothReads;
      return response(snapshot);
    }
    const update = JSON.parse(String(init.body)) as { layout: Layout; revision: string };
    if (update.revision !== String(revision)) {
      conflicts++;
      return response({ error: { code: "conflict", message: "The destination changed." } }, 409);
    }
    saved = update.layout;
    revision++;
    return response({ revision: String(revision) });
  }));

  chooseDestination("left", "right");
  await vi.waitFor(() => expect(layout.value.items).toEqual([]));
  expect(conflicts).toBe(1);
  expect(reads).toBe(3);
  expect(saved.panes).toHaveLength(3);
  expect(saved.panes.map((item) => item.params)).toEqual(expect.arrayContaining([
    { page: "existing" }, { page: "left" }, { page: "right" },
  ]));
  expect(toasts.value.filter((toast) => toast.text === "Moved to Destination.")).toHaveLength(2);
});

it.each(["GET", "PUT"])("keeps the source when the destination %s fails", async (failedMethod) => {
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url !== destination) return response({});
    if (init.method === failedMethod) return response({ error: { code: "internal", message: "Could not save the move." } }, 500);
    return response({ layout: { mode: "1", panes: [pane("existing")] }, revision: "initial" });
  });
  vi.stubGlobal("fetch", fetch);

  chooseDestination("left");
  await vi.waitFor(() => expect(toasts.value.at(-1)?.text).toBe("Could not save the move."));
  expect(layout.value.items.map((item) => item.id)).toEqual(["left", "right"]);
  expect(fetch.mock.calls.filter(([url]) => url === destination).map(([, init]) => init.method)).toEqual(failedMethod === "GET" ? ["GET"] : ["GET", "PUT"]);
});

it("keeps the source and every existing destination pane when the destination is full", async () => {
  const fetch = vi.fn(async () => response({ layout: { mode: "3", panes: [pane("first"), pane("second"), pane("third")] }, revision: "full" }));
  vi.stubGlobal("fetch", fetch);

  chooseDestination("left");
  await vi.waitFor(() => expect(toasts.value.at(-1)?.text).toBe("The destination layout has no room for that view."));
  expect(layout.value.items.map((item) => item.id)).toEqual(["left", "right"]);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("keeps the source when Relay's browser storage rejects the destination write", async () => {
  status.value = { relaySession: "fixture" } as NonNullable<typeof status.value>;
  const request = vi.fn(async (_key: string, work: () => Promise<void>) => work());
  vi.stubGlobal("navigator", { userAgent: navigator.userAgent, locks: { request } });
  const setItem = vi.fn(() => { throw new Error("Destination storage is full."); });
  vi.stubGlobal("localStorage", {
    getItem: () => JSON.stringify({ mode: "1", panes: [pane("existing")] }),
    setItem,
  });

  chooseDestination("left");
  await vi.waitFor(() => expect(toasts.value.at(-1)?.text).toBe("Destination storage is full."));
  expect(request).toHaveBeenCalledWith("mini.relay.layout.fixture.local:destination", expect.any(Function));
  expect(setItem).toHaveBeenCalledTimes(1);
  expect(layout.value.items.map((item) => item.id)).toEqual(["left", "right"]);
});

it("shows the moved pane in a workspace that this window had open before", async () => {
  let saved: Layout = { mode: "1", panes: [pane("existing")] };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.startsWith("/api/v1/layout/versioned")) {
      if (init.method === "PUT") saved = (JSON.parse(String(init.body)) as { layout: Layout }).layout;
      return response({ layout: saved, revision: "r" });
    }
    if (url.startsWith("/api/v1/layout?")) return response(url.includes("destination") ? saved : { mode: "2", panes: [pane("left"), pane("right")] });
    return response(/apps|requests|sessions/.test(url) ? [] : {});
  }));
  await switchContext({ workspace: workspaces[1].id });
  await switchContext({ workspace: workspaces[0].id });
  chooseDestination("left");
  await vi.waitFor(() => expect(toasts.value.at(-1)?.text).toBe("Moved to Destination."));
  await switchContext({ workspace: workspaces[1].id });
  expect(layout.value.items.map((item) => item.params)).toEqual([{ page: "existing" }, { page: "left" }]);
});
