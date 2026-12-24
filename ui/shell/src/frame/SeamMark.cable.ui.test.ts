// @vitest-environment happy-dom
// Living seams, what a cable moved (round forty-six): a Patch cable's crossing is on the seam's ledger by its crossing id,
// never its words, and while the cable's own list holds it as landed the row offers Undo. Only that press runs the cable's
// own Undo (`cable.undo` to the pane it went into). Either Undo, on the seam or in the cable's list, marks the row taken
// back out; a refusal shows the app's reason; an unplugged cable's crossings offer no Undo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const store = vi.hoisted(() => ({ focusView: vi.fn(), deliverParams: vi.fn() }));
vi.mock("../state/store", () => store);
vi.mock("./focusReturn", () => ({ focusFrontView: vi.fn() }));

import { SeamMark } from "./SeamMark";
import { NOTES_APP } from "../state/cables";
import { cables, crossings, cross, plugCable, resetCablesForTest, setCableDepsForTest, undoCrossing, unplugCable } from "../state/cablesStore";
import { visibleFrames } from "../state/frames";
import { labCables, labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, recordSeam, seamLog } from "../state/seamsSession";
import { dividerSeams } from "../state/seamDivider";
import { seamPairs } from "../state/seams";
import type { FrameCommandReply } from "../state/bridgeMsg";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const B = "dev.mini.browser";
const shown = [{ id: "b1", appId: B }, { id: "n1", appId: NOTES_APP }];
const WORDS = "roasted within 48 hours of order";
let root: HTMLElement;
let calls: { item: string; name: string; args: unknown }[] = [];
let answer: (name: string) => FrameCommandReply = () => ({ output: { ok: true } });

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  resetLabsForTest(); resetCablesForTest(); clearSeams();
  labSeams.value = true; labCables.value = true;
  visibleFrames.value = new Set(["b1", "n1"]);
  calls = []; answer = () => ({ output: { ok: true } });
  setCableDepsForTest({
    call: async (item, name, args) => { calls.push({ item, name, args }); return answer(name); },
    nameOf: (a) => (a === B ? "Browser" : a === NOTES_APP ? "Notes" : a),
  });
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  resetCablesForTest(); setCableDepsForTest(null); clearSeams(); resetLabsForTest(); visibleFrames.value = new Set();
});

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };
const draw = () => {
  const [d] = dividerSeams(seamPairs(seamLog.value), shown, shown);
  act(() => render(h(SeamMark, { seam: must(d, "divider seam"), leftName: "Browser", rightName: "Notes", style: {}, shown }), root));
};
const open = () => act(() => must(root.querySelector<HTMLButtonElement>(".seam-badge"), ".seam-badge").focus());
const undos = () => [...root.querySelectorAll<HTMLButtonElement>(".lg-undo")];

/** Plug Browser's selection into Notes and carry the words once. */
async function carried(): Promise<string> {
  expect(plugCable({ app: B, item: "b1", port: "selection" }, { app: NOTES_APP, item: "n1", port: "note-line" })).toBeNull();
  const x = await cross(must(cables.value[0], "cable"), WORDS);
  return must(x, "crossing").id;
}

describe("a cable's crossing on the seam's ledger", () => {
  it("is kept by its crossing id, never the words, and offers Undo without asking anything", async () => {
    const id = await carried();
    expect(seamLog.value).toHaveLength(1);
    expect(seamLog.value[0]).toMatchObject({ kind: "cable", content: "text", cable: id });
    expect(JSON.stringify(seamLog.value)).not.toContain("roasted");
    draw(); open();
    expect(undos()).toHaveLength(1);
    expect(must(undos()[0]).getAttribute("aria-label")).toBe("Undo: take this text back out of Notes");
    expect(must(root.querySelector(".lg-what")).textContent).toMatch(/^Text carried by a connection from Browser,/);
    expect(calls.map((c) => c.name)).toEqual(["cable.in"]); // nothing is asked until the press
  });

  it("runs the cable's own Undo on the press, then says it was taken back out in both lists", async () => {
    const id = await carried();
    draw(); open();
    act(() => must(undos()[0]).click());
    await settle();
    draw();
    expect(calls.at(-1)).toEqual({ item: "n1", name: "cable.undo", args: { text: WORDS, port: "note-line" } });
    expect(undos()).toHaveLength(0);
    expect(must(root.querySelector(".lg-done")).textContent).toBe("Taken back out");
    expect(seamLog.value[0]?.undone).toBe(true);
    expect(crossings.value.find((x) => x.id === id)?.state).toBe("undone");
  });

  it("shows the app's reason when it could not, and keeps Undo for another try", async () => {
    await carried();
    answer = (name) => (name === "cable.undo" ? { output: { ok: false, reason: "That line was changed since, so Notes left it." } } : { output: { ok: true } });
    draw(); open();
    act(() => must(undos()[0]).click());
    await settle();
    expect(must(root.querySelector(".lg-undo-note")).textContent).toBe("That line was changed since, so Notes left it.");
    expect(undos()).toHaveLength(1);
    expect(seamLog.value[0]?.undone).toBeUndefined();
  });

  it("an Undo pressed in the cable's own list marks the seam's row too", async () => {
    const id = await carried();
    expect(await undoCrossing(id)).toBe(true);
    expect(seamLog.value[0]?.undone).toBe(true);
    draw(); open();
    expect(undos()).toHaveLength(0);
    expect(must(root.querySelector(".lg-done")).textContent).toBe("Taken back out");
  });

  it("offers no Undo once the cable is unplugged or Patch cables is off; the row stays", async () => {
    await carried();
    unplugCable(must(cables.value[0], "cable").id);
    draw(); open();
    expect(root.querySelectorAll(".lg-row")).toHaveLength(1);
    expect(undos()).toHaveLength(0);
    expect(root.querySelector(".lg-done")).toBeNull();
    act(() => render(null, root));
    await carried();
    labCables.value = false; resetCablesForTest();
    draw(); open();
    expect(root.querySelectorAll(".lg-row")).toHaveLength(2);
    expect(undos()).toHaveLength(0);
  });

  it("a cable id is kept only on a cable's crossing into a known pane", () => {
    recordSeam({ from: { app: B, item: "b1" }, to: { app: NOTES_APP, item: "n1" }, kind: "paste", content: "text", cable: "x1_a" });
    recordSeam({ from: { app: B, item: "b1" }, to: { app: NOTES_APP }, kind: "cable", content: "text", cable: "x2_a" });
    recordSeam({ from: { app: B, item: "b1" }, to: { app: NOTES_APP, item: "n1" }, kind: "cable", content: "text", cable: "not an id!" });
    expect(seamLog.value.map((s) => s.cable)).toEqual([undefined, undefined, undefined]);
  });
});
