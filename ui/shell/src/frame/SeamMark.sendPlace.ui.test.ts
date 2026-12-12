// @vitest-environment happy-dom
// Living seams, round sixty-two: a send leads back to where it was made. A Lasso send (a shortcut that sends an intent, or a
// prompt handed to the Agent) records the selection's seam place, and an app's own `intent.send` carries the place the SDK
// read at the send (`mini.seam.place`, ids only). The ledger's "Go to where it came from" hands it back to the pane it came
// from alone, and only on the person's press. Nothing but ids reaches the log, and nothing is kept with the lab off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { IntentHandler } from "@mini/types";

const store = vi.hoisted(() => ({ focusView: vi.fn(), deliverParams: vi.fn() }));
vi.mock("../state/store", async (orig) => ({ ...(await orig<typeof import("../state/store")>()), ...store }));
vi.mock("./focusReturn", () => ({ focusFrontView: vi.fn() }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});

import { api } from "../api/client";
import { SeamMark } from "./SeamMark";
import { onIntentSend } from "./IntentChooser";
import type { FrameCtx } from "./bridge";
import { parseAppMessage } from "../state/bridgeMsg";
import { labSeams, resetLabsForTest } from "../state/labs";
import { BUILTIN_ACTIONS, DEFAULT_PREFS, type LassoAction } from "../state/lassoActions";
import { closeLasso, lassoPrefs, realDeps, runLasso, setLassoSelection, type LassoDeps, type LassoSelection } from "../state/lasso";
import { dividerSeams } from "../state/seamDivider";
import { seamPairs } from "../state/seams";
import { clearSeams, recordIntentSeam, seamLog } from "../state/seamsSession";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const R = "dev.mini.reader", N = "dev.mini.notes", B = "dev.mini.browser";
const PDF_PLACE = { docRef: "d_3", page: 12, block: 4 };
const handlers: IntentHandler[] = [{ id: "notes", appId: N, appName: "Notes", title: "New note", intent: "create.note", kind: "action", icon: "/notes.svg" }, { id: "dev.mini.notes/view:capture", appId: N, appName: "Notes", title: "Save to Notes", intent: "share.text", kind: "view", icon: "/notes.svg" }];
const saveNote = { ...(BUILTIN_ACTIONS.find((a) => a.id === "save-note") as LassoAction) };
const sel = (over: Partial<LassoSelection> = {}): LassoSelection => ({
  app: R, appName: "Reader", kind: "text", text: "the tide fell by a metre", rect: { x: 0, y: 0, w: 10, h: 10 }, title: "Harbour survey", item: "r", ...over,
});

const win = {} as Window;
const intentMsg = (data: Record<string, unknown>) =>
  parseAppMessage({ data: { mini: 1, type: "intent.send", id: "i1", intent: "create.note", data: { text: "hi" }, ...data }, source: win, origin: "null" } as never, win, "http://127.0.0.1:7410");

let root: HTMLElement;
beforeEach(() => {
  resetLabsForTest(); labSeams.value = true; clearSeams(); closeLasso();
  lassoPrefs.value = DEFAULT_PREFS;
  root = document.createElement("div"); document.body.append(root);
  store.focusView.mockClear(); store.deliverParams.mockClear();
  // The person chose Notes for new notes before, so a send goes straight through without the chooser.
  vi.mocked(api.coreSettings).mockResolvedValue({ "intents.defaults": { "create.note": "notes" } } as never);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "GET" && url.includes("/api/v1/intents?")) return { ok: true, json: async () => ({ handlers }) };
    if (init.method === "POST" && url.endsWith("/api/v1/intents/deliver")) return { ok: true, json: async () => ({ ok: true, status: "ok" }) };
    throw new Error(`Unexpected fixture request to ${url}`);
  }));
});
afterEach(() => { act(() => render(null, root)); root.remove(); clearSeams(); closeLasso(); resetLabsForTest(); vi.unstubAllGlobals(); });

/** The divider between `left` and `right`, drawn, with its ledger open; returns its "Go to where it came from" button. */
function openLedger(left: { id: string; appId: string }, right: { id: string; appId: string }, names: [string, string]): HTMLButtonElement {
  const shown = [left, right];
  const [div] = dividerSeams(seamPairs(seamLog.value), shown, shown);
  act(() => render(h(SeamMark, { seam: must(div, "divider seam"), leftName: names[0], rightName: names[1], style: {}, shown }), root));
  act(() => must(root.querySelector<HTMLButtonElement>(".seam-badge"), "badge").focus());
  return must(root.querySelector<HTMLButtonElement>(".lg-go"), "Go to");
}

describe("the bridge's intent.send", () => {
  it("keeps the app's place as ids only, and drops one that could carry words, an address or a path", () => {
    expect(intentMsg({ place: PDF_PLACE })).toEqual({ type: "intent.send", id: "i1", intent: "create.note", data: { text: "hi" }, choose: false, place: PDF_PLACE });
    for (const bad of [{ q: "meeting notes" }, { url: "https://fixture.invalid/x" }, { path: "/home/me/survey.pdf" }, "n_1", 3]) {
      expect(intentMsg({ place: bad })).toEqual({ type: "intent.send", id: "i1", intent: "create.note", data: { text: "hi" }, choose: false });
    }
  });
});

describe("a Lasso send's way back", () => {
  it("records where the selection was made, and Go to where it came from hands it back to that pane only, on the press", async () => {
    setLassoSelection(sel({ place: PDF_PLACE }));
    await runLasso(saveNote, realDeps);
    const s = must(seamLog.value[0], "crossing");
    expect(s).toMatchObject({ from: { app: R, item: "r" }, to: { app: N }, kind: "share", place: PDF_PLACE });
    // The words and the title went to Notes through the intent; the log keeps the place's ids, never the words.
    expect(JSON.stringify(seamLog.value)).not.toContain("tide");
    expect(JSON.stringify(seamLog.value)).not.toContain("Harbour");

    const go = openLedger({ id: "r", appId: R }, { id: "n", appId: N }, ["Reader", "Notes"]);
    expect(must(root.querySelector(".lg-what"), "row").textContent).toContain("sent from Reader");
    expect(go.getAttribute("aria-label")).toBe("Go to where it came from: Reader, the place it was taken from");
    expect(store.deliverParams).not.toHaveBeenCalled();
    act(() => go.click());
    expect(store.focusView).toHaveBeenCalledWith("r");
    expect(store.deliverParams).toHaveBeenCalledTimes(1);
    expect(store.deliverParams).toHaveBeenCalledWith("r", PDF_PLACE);
  });

  it("passes the place to the intent path beside the pane, and the call stays as before without one", async () => {
    const sendIntent = vi.fn(async () => ({ ok: true }));
    const d = { ...realDeps, sendIntent } as LassoDeps;
    setLassoSelection(sel({ place: PDF_PLACE }));
    await runLasso(saveNote, d);
    expect(sendIntent.mock.calls[0]).toEqual([R, "share.text", expect.any(Object), "dev.mini.notes/view:capture", "r", PDF_PLACE]);
    setLassoSelection(sel());
    await runLasso(saveNote, d);
    expect(sendIntent.mock.calls[1]).toEqual([R, "share.text", expect.any(Object), "dev.mini.notes/view:capture", "r"]);
  });

  it("hands the Agent a prompt with the place too, so asking about a passage leads back to it", async () => {
    const sendIntent = vi.fn(async () => ({ ok: true }));
    const d = { ...realDeps, sendIntent } as LassoDeps;
    const explain = must(BUILTIN_ACTIONS.find((a) => a.run.kind === "prompt"), "a prompt shortcut");
    setLassoSelection(sel({ place: PDF_PLACE }));
    await runLasso({ ...explain, run: { ...(explain.run as Extract<LassoAction["run"], { kind: "prompt" }>), answer: "agent" } } as LassoAction, d);
    expect(sendIntent.mock.calls[0]).toEqual([R, "ask.agent", expect.objectContaining({ prompt: expect.any(String) }), undefined, "r", PDF_PLACE]);
  });
});

describe("an app's own send", () => {
  const ctx = (itemId: string, appId: string) => ({ itemId, appId, win: { postMessage: vi.fn() } as unknown as Window, hostOrigin: "http://127.0.0.1:7410", ready: true } as unknown as FrameCtx);

  it("records the place its message named, and the ledger leads back to it", async () => {
    const c = ctx("b", B);
    await onIntentSend(c, { id: "i1", intent: "create.note", data: { text: "Fares from the harbour", url: "https://fixture.invalid/fares" }, choose: false, place: { tabId: "t_4" } });
    expect((c.win.postMessage as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toMatchObject({ type: "intent.result", re: "i1", ok: true });
    expect(must(seamLog.value[0], "crossing")).toMatchObject({ from: { app: B, item: "b" }, to: { app: N }, kind: "share", content: "link", place: { tabId: "t_4" } });
    expect(JSON.stringify(seamLog.value)).not.toContain("fixture.invalid");
    expect(JSON.stringify(seamLog.value)).not.toContain("Fares");
    const go = openLedger({ id: "b", appId: B }, { id: "n", appId: N }, ["Browser", "Notes"]);
    act(() => go.click());
    expect(store.deliverParams).toHaveBeenCalledWith("b", { tabId: "t_4" });
  });

  it("keeps no place without one, and none when the sending pane is unknown", async () => {
    await onIntentSend(ctx("b", B), { id: "i2", intent: "create.note", data: { text: "x" }, choose: false });
    expect(must(seamLog.value[0], "crossing").place).toBeUndefined();
    clearSeams();
    expect(recordIntentSeam({ app: B }, N, "create.note", { text: "x" }, undefined, { tabId: "t_4" })).toBe(true);
    expect(must(seamLog.value[0], "crossing").place).toBeUndefined();
    clearSeams();
    // A place that could carry words is dropped again at the log, whatever reached it.
    expect(recordIntentSeam({ app: B, item: "b" }, N, "create.note", { text: "x" }, undefined, { q: "meeting notes" } as never)).toBe(true);
    expect(must(seamLog.value[0], "crossing").place).toBeUndefined();
  });

  it("records nothing with the lab off", async () => {
    labSeams.value = false;
    await onIntentSend(ctx("b", B), { id: "i3", intent: "create.note", data: { text: "x" }, choose: false, place: { tabId: "t_4" } });
    setLassoSelection(sel({ place: PDF_PLACE }));
    await runLasso(saveNote, realDeps);
    expect(seamLog.value).toEqual([]);
  });
});
