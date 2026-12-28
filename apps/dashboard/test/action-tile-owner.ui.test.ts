// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Instance } from "../src/core/types";
import type { Store } from "../src/store";
import { ActionTileView } from "../src/ui/ActionTile";
import { StoreCtx } from "../src/ui/ctx";

it("associates equal-titled pinned actions with their own visible app label without pressing either", () => {
  const editor = { appId: "dev.mini.editor", appName: "Editor" };
  const files = { appId: "dev.mini.files", appName: "Files" };
  const pressTile = vi.fn();
  const store = { ran: signal({}), decls: signal([editor, files]), pinnedDefs: signal({}), loadPinnedDefs: async () => {}, pressTile } as unknown as Store;
  const label = "Write a workspace file";
  const tile = (id: string, app: string, action: string): Instance => ({
    id, size: "s", ref: { t: "action", app, action, label },
  });
  const left = tile("editor-tile", editor.appId, "editor.write.v1");
  const right = tile("files-tile", files.appId, "files.write.v1");
  const root = document.body.appendChild(document.createElement("div"));
  try {
    act(() => render(h(StoreCtx.Provider, { value: store }, h(ActionTileView, { inst: left }), h(ActionTileView, { inst: right })), root));
    const buttons = [...root.querySelectorAll("button")];
    expect(buttons.map((button) => button.textContent?.trim())).toEqual([label, label]);
    for (const button of buttons) {
      expect(button.tabIndex).toBe(0);
      button.focus();
      expect(document.activeElement).toBe(button);
    }
    const descriptions = buttons.map((button) => {
      const id = button.getAttribute("aria-describedby");
      const owner = id ? document.getElementById(id) : null;
      return { sameTile: owner?.parentElement === button.parentElement, text: owner?.textContent };
    });
    expect(descriptions).toEqual([{ sameTile: true, text: "Editor" }, { sameTile: true, text: "Files" }]);
    expect(pressTile).not.toHaveBeenCalled();
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});
