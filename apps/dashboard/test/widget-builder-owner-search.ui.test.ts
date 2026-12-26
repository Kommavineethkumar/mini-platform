// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { ActionDef } from "../src/core/types";
import type { Store } from "../src/store";
import { Builder } from "../src/ui/Builder";
import { StoreCtx } from "../src/ui/ctx";

it("finds readable widget sources by the owning app name shown on the action card", async () => {
  const snapshot: ActionDef = { id: "sysmon.snapshot.v1", appId: "dev.mini.sysmon", title: "Read Mini's resource use", sideEffect: "none" };
  const notes: ActionDef = { id: "notes.list.v1", appId: "dev.mini.notes", title: "List notes", sideEffect: "none" };
  const clear: ActionDef = { id: "sysmon.cache.clear.v1", appId: snapshot.appId, title: "Clear Mini's caches", sideEffect: "destructive" };
  const actions = vi.fn(async () => [snapshot, notes, clear]);
  const invokeRead = vi.fn();
  const askAgent = vi.fn();
  const store = {
    decls: signal([{ appId: snapshot.appId, appName: "System Monitor" }, { appId: notes.appId, appName: "Notes" }]),
    host: { actions, invokeRead, askAgent, appIconUrl: () => undefined },
  } as unknown as Store;
  const root = document.body.appendChild(document.createElement("div"));
  const options = () => Array.from(root.querySelectorAll<HTMLButtonElement>('button[role="option"]'));
  const ids = () => options().map((option) => option.title);
  try {
    await act(async () => { render(h(StoreCtx.Provider, { value: store }, h(Builder, { seedAction: undefined })), root); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(actions).toHaveBeenCalledTimes(1);
    expect(ids()).toEqual([snapshot.id, notes.id]);
    expect(options()[0]?.querySelector(".a-d")?.textContent).toBe("System Monitor");
    const input = root.querySelector<HTMLInputElement>('input[placeholder="Search actions"]');
    if (!input) throw new Error("Missing source search");
    const search = async (value: string) => {
      await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
    };
    await search(" System Monitor ");
    expect(ids()).toEqual([snapshot.id]);
    expect(options()[0]?.getAttribute("aria-selected")).toBe("false");
    await search("sysmon.snapshot.v1");
    expect(ids()).toEqual([snapshot.id]);
    await search("Clear Mini's caches");
    expect(ids()).toEqual([]);
    await search("");
    expect(ids()).toEqual([snapshot.id, notes.id]);
    expect(actions).toHaveBeenCalledTimes(1);
    expect(invokeRead).not.toHaveBeenCalled();
    expect(askAgent).not.toHaveBeenCalled();
  } finally {
    act(() => { render(null, root); });
    root.remove();
  }
});
