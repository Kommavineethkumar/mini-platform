// @vitest-environment happy-dom
// Living seams: a Lasso send records the pane the selection was made in as the seam's source, through the real intent
// path (frame/IntentChooser.tsx), and only with the lab on.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IntentHandler } from "@mini/types";
import { api } from "../api/client";
import { BUILTIN_ACTIONS, DEFAULT_PREFS, type LassoAction } from "./lassoActions";
import { closeLasso, lassoPrefs, realDeps, runLasso, setLassoSelection, type LassoDeps, type LassoSelection } from "./lasso";
import { labSeams, resetLabsForTest } from "./labs";
import { clearSeams, seamLog } from "./seamsSession";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

const handlers: IntentHandler[] = [{ id: "notes", appId: "dev.mini.notes", appName: "Notes", title: "New note", intent: "create.note", kind: "action", icon: "/notes.svg" }, { id: "dev.mini.notes/view:capture", appId: "dev.mini.notes", appName: "Notes", title: "Save to Notes", intent: "share.text", kind: "view", icon: "/notes.svg" }];
const saveNote = { ...(BUILTIN_ACTIONS.find((a) => a.id === "save-note") as LassoAction) };
const sel = (over: Partial<LassoSelection> = {}): LassoSelection => ({ app: "dev.mini.browser", appName: "Browser", kind: "text", text: "Fares from the harbour", rect: { x: 0, y: 0, w: 10, h: 10 }, url: "https://fixture.invalid/fares", title: "Fares", ...over });

beforeEach(() => {
  closeLasso();
  lassoPrefs.value = DEFAULT_PREFS;
  // "Save to Notes" names Notes' sheet, a view, so it goes straight through without the chooser; the remembered choice is for
  // an app's own `create.note`.
  vi.mocked(api.coreSettings).mockResolvedValue({ "intents.defaults": { "create.note": "notes" } } as never);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "GET" && url.includes("/api/v1/intents?")) return { ok: true, json: async () => ({ handlers }) };
    if (init.method === "POST" && url.endsWith("/api/v1/intents/deliver")) return { ok: true, json: async () => ({ ok: true, status: "done" }) };
    throw new Error(`Unexpected fixture request to ${url}`);
  }));
});
afterEach(() => { clearSeams(); resetLabsForTest(); closeLasso(); vi.unstubAllGlobals(); });

it("records the selection's pane as the source of a Lasso send", async () => {
  labSeams.value = true;
  setLassoSelection(sel({ item: "pane-left" }));
  await runLasso(saveNote, realDeps);
  expect(seamLog.value).toEqual([{ from: { app: "dev.mini.browser", item: "pane-left" }, to: { app: "dev.mini.notes" }, kind: "share", content: "link", at: expect.any(Number) }]);
  expect(JSON.stringify(seamLog.value)).not.toContain("fixture.invalid");
});

it("passes the pane to the intent path, and leaves it out when the selection has none", async () => {
  const sendIntent = vi.fn(async () => ({ ok: true }));
  const d = { ...realDeps, sendIntent } as LassoDeps;
  setLassoSelection(sel({ item: "pane-left" }));
  await runLasso(saveNote, d);
  expect(sendIntent.mock.calls[0]).toEqual(["dev.mini.browser", "share.text", expect.any(Object), "dev.mini.notes/view:capture", "pane-left"]);
  setLassoSelection(sel());
  await runLasso(saveNote, d);
  expect(sendIntent.mock.calls[1]).toEqual(["dev.mini.browser", "share.text", expect.any(Object), "dev.mini.notes/view:capture"]);
});

it("records nothing with the lab off", async () => {
  setLassoSelection(sel({ item: "pane-left" }));
  await runLasso(saveNote, realDeps);
  expect(seamLog.value).toEqual([]);
});
