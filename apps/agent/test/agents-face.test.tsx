// @vitest-environment happy-dom
// A sub-agent's face (src/ui/agents/AgentFace.tsx): a tile wears one state dot at every size, a stack wears none, a
// bot keeps the kit's own round face, and the stylesheet hides the kit's ring and badge inside a tile.
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentFace, AgentFaceStack, FaceState } from "../src/ui/agents/AgentFace";
import { CrewFace } from "../src/ui/NightCrew";
import type { StartedState } from "../src/ui/bots/startedWork";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

const s = { botPictures: {}, sessions: {}, runs: {}, convs: [{ id: "conv_bot", title: "Relay", bot: { id: "conv_bot" } }] } as unknown as Parameters<typeof AgentFace>[0]["s"];
const dot = () => root.querySelector(".ag-face-state");
const css = readFileSync("src/ui/agents/agents.css", "utf8") // read from the package root, where vitest runs;

describe("the state dot on a tile", () => {
  const cases: [StartedState, boolean, string | null][] = [
    ["running", false, "working"], ["waiting", false, "needs-you"], ["waiting", true, "thinking"], ["failed", false, "trouble"],
    ["lost", false, "trouble"], ["stopped", false, "paused"], ["interrupted", false, "paused"], ["done", false, null],
  ];
  for (const [state, queued, shown] of cases) {
    it(`${state}${queued ? " (queued)" : ""} draws ${shown ?? "no dot"}`, async () => {
      await act(() => render(<AgentFace s={s} role="explore" id="a" state={state} queued={queued} size="md" />, root));
      expect(dot()?.getAttribute("data-state") ?? null).toBe(shown);
      if (shown) expect(dot()?.getAttribute("aria-hidden")).toBe("true");
      // The kit's avatar still carries the state, so a label says it in words.
      expect(root.querySelector(".ag-face .mini-bot")?.getAttribute("data-state")).toBe(shown ?? "idle");
    });
  }

  it("is the same mark at every size", async () => {
    for (const size of ["xs", "sm", "md", "lg"] as const) {
      await act(() => render(<AgentFace s={s} role="planner" id="a" state="running" size={size} />, root));
      expect(root.querySelector(`.ag-face[data-size="${size}"] > .ag-face-state[data-state="working"]`)).not.toBeNull();
    }
  });

  it("no state draws no dot, and a label names the face with its state", async () => {
    await act(() => render(<AgentFace s={s} role="planner" id="a" />, root));
    expect(dot()).toBeNull();
    await act(() => render(<AgentFace s={s} role="planner" id="a" state="running" label="Planner" />, root));
    expect(root.querySelector(".mini-bot")?.getAttribute("aria-label")).toBe("Planner, working");
  });

  it("a stack shows no dots", async () => {
    await act(() => render(<AgentFaceStack s={s} agents={[{ id: "a", role: "explore", state: "running" }, { id: "b", role: "planner", state: "failed" }, { id: "c", state: "waiting" }]} />, root));
    expect(root.querySelectorAll(".ag-face-stack .ag-face").length).toBe(3);
    expect(dot()).toBeNull();
    expect(root.querySelector(".ag-face-stack")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("a bot keeps the kit's round face: no tile and no dot", async () => {
    await act(() => render(<AgentFace s={s} role="bot:conv_bot" id="a" state="running" />, root));
    expect(root.querySelector(".ag-face")).toBeNull();
    expect(dot()).toBeNull();
    expect(root.querySelector(".mini-bot")).not.toBeNull();
  });

  it("FaceState draws nothing at rest", async () => {
    await act(() => render(<FaceState state="idle" />, root));
    expect(root.innerHTML).toBe("");
  });

  it("a night crew colleague wears the dot while working and off duty, and none at rest", async () => {
    await act(() => render(<><CrewFace id="wren" size="md" state="working" /><CrewFace id="tally" state="paused" /><CrewFace id="ode" state="idle" /></>, root));
    const faces = [...root.querySelectorAll(".nc-face")];
    expect(faces.map((f) => f.getAttribute("data-size"))).toEqual(["md", "sm", "sm"]);
    expect(faces.map((f) => f.querySelector(".ag-face-state")?.getAttribute("data-state") ?? null)).toEqual(["working", "paused", null]);
  });
});

describe("agents.css", () => {
  it("hides the kit's ring and badge inside a tile and a crew face, so the dot is the one indicator", () => {
    expect(css).toContain(":is(.ag-face, .nc-face) :is(.mini-bot-ring, .mini-bot-badge) { display: none; }");
  });

  it("the mark is white ink on the fill in both themes, not the ground colour", () => {
    const rule = css.split("\n").find((l) => l.startsWith(".ag-face-mark {")) ?? "";
    expect(rule).toContain("color: var(--on-badge)");
    expect(rule).not.toContain("--ground-solid");
  });

  it("only the working dot and a running step of an opened sub-agent move; names never pulse", () => {
    const moving = css.split("\n").filter((l) => l.includes("animation: ag-working"));
    expect(moving).toHaveLength(1);
    expect(moving[0]).toContain('.ag-face-state[data-state="working"]');
    expect(moving[0]).toContain(".ag-agent-steps .step.running .t");
    for (const name of [".ag-agent-name", ".ag-strip-name", ".sub-name", ".fan-name"]) expect(moving[0]).not.toContain(name);
    expect(css).toContain(':root[data-motion="reduced"] :is(.ag-agent-steps .step.running .t, .ag-face-state[data-state="working"]) { animation: none; }');
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion="full"\]\) :is\(\.ag-agent-steps \.step\.running \.t, \.ag-face-state\[data-state="working"\]\) \{ animation: none; \}/);
  });
});
