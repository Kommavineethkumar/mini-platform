// @vitest-environment happy-dom
// Living seams, round forty-three: what the Agent carried between two panes is listed on the seam between them, in each
// app's own words for the two actions, said once to screen readers, with Go to where it came from to the pane it read from.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const store = vi.hoisted(() => {
  const manifest = (id: string, name: string, actions: { id: string; title: string }[]) => ({ manifest: { id, name, actions } });
  const apps = new Map<string, unknown>([
    ["dev.mini.browser", manifest("dev.mini.browser", "Browser", [{ id: "browser.page.read.v1", title: "Read the page" }])],
    ["dev.mini.notes", manifest("dev.mini.notes", "Notes", [{ id: "notes.update.v1", title: "Update a note" }])],
  ]);
  return { focusView: vi.fn(), deliverParams: vi.fn(), appById: { value: apps } };
});
vi.mock("../state/store", () => store);
vi.mock("./focusReturn", () => ({ focusFrontView: vi.fn() }));

import { SeamMark } from "./SeamMark";
import { politeText } from "../state/announce";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, recordSeam, seamLog } from "../state/seamsSession";
import { carryRowLine, dividerSeams, kindsLine } from "../state/seamDivider";
import { seamPairs } from "../state/seams";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const B = "dev.mini.browser", N = "dev.mini.notes";
const shown = [{ id: "br", appId: B }, { id: "no", appId: N }];
const browser = { app: B, item: "br" }, notes = { app: N, item: "no" };
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  labSeams.value = true;
  politeText.value = "";
  store.focusView.mockClear(); store.deliverParams.mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); clearSeams(); resetLabsForTest(); });

const draw = () => {
  const [d] = dividerSeams(seamPairs(seamLog.value), shown, shown);
  act(() => render(h(SeamMark, { seam: must(d, "divider seam"), leftName: "Browser", rightName: "Notes", style: {}, shown }), root));
  return must(d, "divider seam");
};
const badge = () => must(root.querySelector<HTMLButtonElement>(".seam-badge"), ".seam-badge");
const whats = () => [...root.querySelectorAll(".lg-what")].map((e) => (e.textContent ?? "").replace(/, \d{1,2}:\d{2}.*$/, ""));

describe("what the Agent carried, in the ledger", () => {
  it("says what it read on one side and changed on the other, and goes back to the pane it read from", () => {
    recordSeam({ from: browser, to: notes, kind: "agent", content: "carry", action: "notes.update.v1", readAction: "browser.page.read.v1", approval: "rule" });
    const d = draw();
    act(() => badge().focus());
    expect(whats()).toEqual(["The Agent read from Browser, then changed Notes: Read the page, then Update a note (a rule you set allowed the change)"]);
    expect(must(root.querySelector(".lg-row"), ".lg-row").getAttribute("data-by")).toBe("agent");
    expect(root.querySelector(".lg-undo, .lg-take")).toBeNull();
    expect(kindsLine(d)).toBe("1 by the Agent");
    expect(d.ltr).toBe(1);
    act(() => must(root.querySelector<HTMLButtonElement>(".lg-go"), ".lg-go").click());
    expect(store.focusView).toHaveBeenLastCalledWith("br");
    expect(store.deliverParams).not.toHaveBeenCalled();
  });

  it("is said once to screen readers as it happens, and sends a bead the way it went", async () => {
    recordSeam({ from: notes, to: browser, kind: "agent", content: "carry", action: "browser.page.read.v1" });
    draw();
    expect(must(root.querySelector(".seam-bead"), ".seam-bead").getAttribute("data-dir")).toBe("rtl");
    await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
    expect(politeText.value).toBe("The Agent read from Notes, then changed Browser: Read the page.");
  });

  it("words a carry with a title missing, or a yes to the change, plainly", () => {
    expect(carryRowLine({}, "Browser", "Notes")).toBe("The Agent read from Browser, then changed Notes");
    expect(carryRowLine({ approval: "once" }, "Browser", "Notes", "", "Update a note")).toBe("The Agent read from Browser, then changed Notes: Update a note (you said yes to the change)");
    expect(carryRowLine({}, "Editor (left)", "Editor (right)", "Read a file", "")).toBe("The Agent read from Editor (left), then changed Editor (right)");
  });
});
