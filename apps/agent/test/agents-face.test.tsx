// @vitest-environment happy-dom
// A sub-agent's face (src/ui/agents/AgentFace.tsx): a tile wears one state dot at every size, a stack wears none, a
// bot keeps its own round face under the same dot, and the stylesheet hides the kit's ring and badge inside a face.
// A small bot face with no glyph and no picture carries the first letter of its name (src/ui/BotFace.tsx).
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentFace, AgentFaceStack, FaceState } from "../src/ui/agents/AgentFace";
import { BotFace, botFallbackGlyph } from "../src/ui/BotFace";
import { CrewFace } from "../src/ui/NightCrew";
import { PieceDur } from "../src/ui/agents/view";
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

  it("a bot keeps its round face and wears the state of this piece of work, not of its own chat", async () => {
    // The bot's own chat is at rest (no session, no run), yet it is working here.
    await act(() => render(<AgentFace s={s} role="bot:conv_bot" id="a" state="running" label="Relay" />, root));
    const face = root.querySelector(".ag-face");
    expect(face?.getAttribute("data-shape")).toBe("round");
    expect(face?.querySelector(".ag-face-mark")).toBeNull(); // no role mark: it is the bot's own look
    expect(dot()?.getAttribute("data-state")).toBe("working");
    expect(face?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("working");
    expect(face?.querySelector(".mini-bot")?.getAttribute("aria-label")).toBe("Relay, working");
    const shown: [StartedState, boolean, string | null][] = [["waiting", false, "needs-you"], ["waiting", true, "thinking"], ["failed", false, "trouble"], ["stopped", false, "paused"], ["done", false, null]];
    for (const [state, queued, want] of shown) {
      await act(() => render(<AgentFace s={s} botId="conv_bot" id="a" state={state} queued={queued} size="md" />, root));
      expect(dot()?.getAttribute("data-state") ?? null).toBe(want);
      expect(root.querySelector('.ag-face[data-shape="round"] .mini-bot')?.getAttribute("data-state")).toBe(want ?? "idle");
    }
  });

  it("a bot in a stack is at rest with no dot, and one given no state shows its own chat's", async () => {
    await act(() => render(<AgentFaceStack s={s} agents={[{ id: "a", role: "bot:conv_bot", state: "running" }]} />, root));
    expect(root.querySelector(".ag-face-stack > .mini-bot")?.getAttribute("data-state")).toBe("idle");
    expect(dot()).toBeNull();
    await act(() => render(<AgentFace s={s} role="bot:conv_bot" id="a" />, root));
    expect(root.querySelector(".ag-face")).toBeNull();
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

  it("only the working pip and a running step of an opened sub-agent move; names never pulse", () => {
    const moving = css.split("\n").filter((l) => /^\S.*animation: ag-/.test(l));
    expect(moving).toHaveLength(2);
    expect(moving[0]).toMatch(/^\.ag-agent-steps \.step\.running \.t \{ animation: ag-working /);
    expect(moving[1]).toMatch(/^\.ag-face-state\[data-state="working"\] \.ag-face-pip \{ animation: ag-pip /);
    for (const name of [".ag-agent-name", ".ag-strip-name", ".sub-name", ".fan-name"]) for (const line of moving) expect(line).not.toContain(name);
    expect(css).toContain(':root[data-motion="reduced"] :is(.ag-agent-steps .step.running .t, .ag-face-state[data-state="working"] .ag-face-pip) { animation: none; }');
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*:root:not\(\[data-motion="full"\]\) :is\(\.ag-agent-steps \.step\.running \.t, \.ag-face-state\[data-state="working"\] \.ag-face-pip\) \{ animation: none; \}/);
  });

  it("the working pip stays opaque and breathes by size; the dot behind it is the surface", () => {
    expect(css).toContain("@keyframes ag-pip { 50% { transform: scale(.8); } }");
    const dotRule = css.split("\n").find((l) => l.startsWith(".ag-face-state {")) ?? "";
    expect(dotRule).toContain("background: var(--bot-ground, var(--ground-solid))");
    expect(css.split("\n").find((l) => l.startsWith(".ag-face-pip {"))).toContain("background: var(--agent)");
  });

  it("a tile is one flat fill at every size, and only a tile is squared and deepened", () => {
    expect(css).toContain('.ag-face[data-shape="tile"] .mini-bot:not([data-plain]) .mini-bot-art { background: oklch(var(--bot-mid-l) var(--bot-art-c) var(--bot-h, 250)); }');
    for (const line of css.split("\n").filter((l) => l.includes("border-radius: var(--r-") && /^\.ag-face[[ :]/.test(l))) expect(line).toContain('[data-shape="tile"]');
  });

  it("hover actions take the place of the state and time, which are hidden whole; no mask cuts the text", () => {
    expect(css).toContain(".ag-agent-row:not([data-going]):has(.ag-agent-acts):is(:hover, :focus-within) .ag-agent-end { visibility: hidden; }");
    expect(css).not.toContain("mask-image");
  });
});

describe("a small bot face", () => {
  const look = (el: Element | null) => ({ cls: el?.className, letter: (el as HTMLElement | null)?.style.getPropertyValue("--ag-bot-letter") ?? "" });
  const conv = (over: Record<string, unknown> = {}) => ({ id: "conv_bot", title: "relay", bot: { id: "conv_bot" }, ...over }) as unknown as Parameters<typeof BotFace>[0]["bot"];

  it("falls back to the first letter of the bot's name, upper-cased, at flat sizes only", () => {
    expect(botFallbackGlyph({}, "scout", "xs")).toBe("S");
    expect(botFallbackGlyph({}, "  édith", "sm")).toBe("É");
    expect(botFallbackGlyph({}, "scout", "md")).toBeUndefined(); // the orb is drawn from 28px up
    expect(botFallbackGlyph({ glyph: "✦" }, "scout", "xs")).toBeUndefined();
    expect(botFallbackGlyph({ src: "blob:x" }, "scout", "xs")).toBeUndefined();
    expect(botFallbackGlyph({}, "", "xs")).toBeUndefined();
    expect(botFallbackGlyph({}, "👩‍🚀 crew", "xs")).toBe("👩‍🚀"); // one character as a person sees it
  });

  it("draws the letter as a mark on the disc, adding no text beside the bot's name", async () => {
    await act(() => render(<BotFace s={s} bot={conv()} size="sm" />, root));
    expect(look(root.querySelector(".mini-bot"))).toEqual({ cls: "mini-bot ag-bot-letter", letter: '"R"' });
    expect(root.textContent).toBe("");
    expect(root.querySelector(".mini-bot-glyph")).toBeNull();
    expect(css).toContain(".mini-bot.ag-bot-letter .mini-bot-art::after { content: var(--ag-bot-letter, \"\");");
  });

  it("keeps the orb at larger sizes and a chosen glyph at any size", async () => {
    await act(() => render(<BotFace s={s} bot={conv()} size="md" />, root));
    expect(look(root.querySelector(".mini-bot"))).toEqual({ cls: "mini-bot", letter: "" });
    await act(() => render(<BotFace s={s} bot={conv({ botIdentity: { look: { seed: "x", glyph: "✦" } } })} size="xs" />, root));
    expect(look(root.querySelector(".mini-bot"))).toEqual({ cls: "mini-bot", letter: "" });
    expect(root.querySelector(".mini-bot-glyph")?.textContent).toBe("✦");
  });
});

describe("a piece's time on a card", () => {
  it("says 'under 1s' for work that ended inside a second, as the Agents list does, and a clock otherwise", async () => {
    await act(() => render(<PieceDur from={1000} to={1400} live={false} />, root));
    expect(root.textContent).toBe("under 1s");
    await act(() => render(<PieceDur from={1000} to={10_000} live={false} />, root));
    expect(root.textContent).toBe("0:09");
    expect(root.querySelector('[role="timer"]')).not.toBeNull();
  });
});
