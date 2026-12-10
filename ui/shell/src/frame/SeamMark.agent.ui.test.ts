// @vitest-environment happy-dom
// Living seams, round thirty-one: what the Agent moved. A crossing the Agent made by calling an action of the app across the
// seam is listed in the ledger in that app's own words for the action, with how the person let it run, and is said once to
// screen readers. Never what it put in or got back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const store = vi.hoisted(() => {
  const manifest = (id: string, name: string, actions: { id: string; title: string }[]) => ({ manifest: { id, name, actions } });
  const apps = new Map<string, unknown>([
    ["dev.mini.agent", manifest("dev.mini.agent", "Agent", [])],
    ["dev.mini.notes", manifest("dev.mini.notes", "Notes", [
      { id: "notes.update.v1", title: "Update a note" },
      { id: "notes.search.v1", title: "Search notes" },
      { id: "notes.long.v1", title: "Find every note that mentions a word\nand list them by the day each one was last changed" },
    ])],
  ]);
  return { focusView: vi.fn(), deliverParams: vi.fn(), appById: { value: apps } };
});
vi.mock("../state/store", () => store);
vi.mock("./focusReturn", () => ({ focusFrontView: vi.fn() }));

import { SeamMark } from "./SeamMark";
import { politeText } from "../state/announce";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, recordSeam, seamLog } from "../state/seamsSession";
import { agentRowLine, dividerSeams, kindsLine } from "../state/seamDivider";
import { contentsLine, seamPairs } from "../state/seams";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const A = "dev.mini.agent", N = "dev.mini.notes";
const shown = [{ id: "ag", appId: A }, { id: "no", appId: N }];
const agent = { app: A, item: "ag" }, notes = { app: N, item: "no" };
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
  act(() => render(h(SeamMark, { seam: must(d, "divider seam"), leftName: "Agent", rightName: "Notes", style: {}, shown }), root));
  return must(d, "divider seam");
};
const badge = () => must(root.querySelector<HTMLButtonElement>(".seam-badge"), ".seam-badge");
const whats = () => [...root.querySelectorAll(".lg-what")].map((e) => (e.textContent ?? "").replace(/, \d{1,2}:\d{2}.*$/, ""));

describe("what the Agent moved, in the ledger", () => {
  it("names the action by its app's title, with how it was let run, and goes back to where it came from", () => {
    const now = Date.now();
    recordSeam({ from: agent, to: notes, kind: "agent", content: "change", action: "notes.update.v1", approval: "once" }, now - 3000);
    recordSeam({ from: notes, to: agent, kind: "agent", content: "read", action: "notes.search.v1" }, now - 2000);
    recordSeam({ from: agent, to: notes, kind: "agent", content: "change", action: "notes.gone.v1", approval: "rule" }, now - 1000);
    const d = draw();
    act(() => badge().focus());
    expect(whats()).toEqual([
      "The Agent changed Notes (a rule you set allowed it)",
      "The Agent read from Notes: Search notes",
      "The Agent changed Notes: Update a note (you said yes to it)",
    ]);
    expect([...root.querySelectorAll(".lg-row")].every((li) => li.getAttribute("data-by") === "agent")).toBe(true);
    expect(root.querySelector(".lg-undo, .lg-take")).toBeNull(); // nothing to take back out from here
    expect(kindsLine(d)).toBe("3 by the Agent");
    expect(contentsLine(d)).toBe("2 changes by the Agent, 1 read by the Agent");
    // The read came from Notes; the change from the Agent's pane.
    act(() => must(root.querySelectorAll<HTMLButtonElement>(".lg-go")[1], "second .lg-go").click());
    expect(store.focusView).toHaveBeenLastCalledWith("no");
    act(() => badge().focus());
    act(() => must(root.querySelectorAll<HTMLButtonElement>(".lg-go")[0], "first .lg-go").click());
    expect(store.focusView).toHaveBeenLastCalledWith("ag");
    expect(store.deliverParams).not.toHaveBeenCalled();
  });

  it("keeps a long title to one short line", () => {
    recordSeam({ from: notes, to: agent, kind: "agent", content: "read", action: "notes.long.v1" });
    draw();
    act(() => badge().focus());
    const [line] = whats();
    expect(line).toMatch(/^The Agent read from Notes: Find every note that mentions a word and list them by the\.\.\.$/);
    expect(line).not.toContain("\n");
  });

  it("is said once to screen readers as it happens", async () => {
    recordSeam({ from: agent, to: notes, kind: "agent", content: "change", action: "notes.update.v1" });
    draw();
    await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
    expect(politeText.value).toBe("The Agent changed Notes: Update a note.");
  });

  it("words a row without a title or a yes plainly", () => {
    expect(agentRowLine({ content: "change" }, "Editor")).toBe("The Agent changed Editor");
    expect(agentRowLine({ content: "read", approval: "once" }, "Browser (left)", "Read the page")).toBe("The Agent read from Browser (left): Read the page (you said yes to it)");
  });
});
