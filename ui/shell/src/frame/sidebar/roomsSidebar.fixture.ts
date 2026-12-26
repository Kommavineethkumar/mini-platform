// Shared DOM and shell-state harness for Rooms sidebar UI tests.
// Replaces per-file copies of `must`, `v`, `app`, DOM queries, and shell signal reset hooks.
import { flush, must, settle } from "@mini/kit/src/testing";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, vi } from "vitest";
import { resetAnnouncements } from "../../state/announce";
import { orgAudience, presenting, widgetsWhenLocked } from "../../state/audience";
import { __resetDriftForTests } from "../../state/driftStore";
import { glanceManual } from "../../state/glanceSafeStore";
import { clearPlacePanes } from "../../state/gravityPlacePane";
import { resetLabsForTest } from "../../state/labs";
import { columnSlots, type ViewItem } from "../../state/layout";
import { protection } from "../../state/lock";
import { __resetRoomsForTests } from "../../state/roomsStore";
import { folded, lensByApp, setSidebarLayout, sidebarLayout } from "../../state/sidebar";
import {
  hiddenFrames,
  layout,
  paletteOpen,
  pendingRequests,
  sidebarSheet,
  toasts,
  winW,
} from "../../state/store";
import { toolbarStates } from "../../state/toolbar";
import { resetFoundFilesChecked } from "./kinFoundFile";
import { RoomsList } from "./Rooms";

export { flush, must, settle };

export const paneItem = (
  id: string,
  appId = id,
  slot: ViewItem["slot"] = "pane",
  extra: Partial<ViewItem> = {},
): ViewItem => ({
  id,
  appId,
  viewId: "main",
  slot,
  ...extra,
});

export const mockSidebarApp = (id: string, name: string) =>
  ({
    id,
    enabled: true,
    scope: { kind: "local" },
    manifest: {
      name,
      capabilities: [],
      views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }],
    },
  }) as never;

export const pressKey = (el: Element, key: string): void => {
  act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
};

export const shownPanes = (): ViewItem[] =>
  columnSlots(layout.value, layout.value.mode).flatMap((i) => (i ? [i] : []));

export const shownCols = (): string[] => shownPanes().map((i) => i.id);

export const lastToast = () => must(toasts.value.at(-1));

export function resetRoomsShell(persistLayout = true): void {
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  folded.value = new Set();
  toasts.value = [];
  sidebarSheet.value = false;
  paletteOpen.value = false;
  pendingRequests.value = [];
  hiddenFrames.value = [];
  lensByApp.value = {};
  toolbarStates.value = {};
  presenting.value = false;
  protection.value = null;
  orgAudience.value = {};
  widgetsWhenLocked.value = "redact";
  glanceManual.value = "you";
  if (persistLayout) setSidebarLayout("rooms", "window");
  else sidebarLayout.value = "rooms";
  resetAnnouncements();
  resetLabsForTest();
  __resetRoomsForTests("");
  __resetDriftForTests();
  clearPlacePanes();
  resetFoundFilesChecked();
}

export interface RoomsSidebarEnv {
  readonly root: HTMLElement;
  draw: (onMenu?: () => void) => void;
  rowOf: (id: string, appId: string) => HTMLElement;
  beside: () => HTMLButtonElement[];
}

/** Registers `beforeEach`/`afterEach` for Rooms sidebar UI tests and returns DOM helpers bound to `root`. */
export function useRoomsSidebarEnv(): RoomsSidebarEnv {
  let root!: HTMLElement;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    resetRoomsShell(true);
  });

  afterEach(async () => {
    vi.useRealTimers();
    act(() => render(null, root));
    root.remove();
    resetRoomsShell(false);
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
  });

  return {
    get root() {
      return root;
    },
    draw: (onMenu = () => {}) => {
      act(() => render(h(RoomsList, { onMenu }), root));
    },
    rowOf: (id, appId) => must(root.querySelector<HTMLElement>(`[data-entry="${appId}\u001f${id}"]`)),
    beside: () => [...root.querySelectorAll<HTMLButtonElement>(".rm-kin-beside")],
  };
}
