// @vitest-environment happy-dom
// A sub-agent's face (src/ui/agents/AgentFace.tsx): a tile wears one state dot at every size, a stack wears none, a
// bot keeps its own round face under the same dot, and the stylesheet hides the kit's ring and badge inside a face.
// A small bot face with no glyph and no picture carries the first letter of its name (src/ui/BotFace.tsx).
import { readFileSync } from "node:fs";
import { type ComponentProps, render } from "preact";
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
/** AgentFace's `role` is the piece's role id, not an ARIA role: its props go in as an object, so the a11y lint does not read it as one. */
const agentFace = (props: ComponentProps<typeof AgentFace>) => <AgentFace {...props} />;

describe("the state dot on a tile", () => {
  const cases: [StartedState, boolean, string | null][] = [
    ["running", false, "working"], ["waiting", false, "needs-you"], ["waiting", true, "thinking"], ["failed", false, "trouble"],
    ["lost", false, "trouble"], ["stopped", false, "paused"], ["interrupted", false, "paused"], ["done", false, null],
  ];
  for (const [state, queued, shown] of cases) {
    it(`${state}${queued ? " (queued)" : ""} draws ${shown ?? "no dot"}`, async () => {
      await act(() => render(agentFace({ s, role: "explore", id: "a", state, queued, size: "md" }), root));
      expect(dot()?.getAttribute("data-state") ?? null).toBe(shown);
      if (shown) expect(dot()?.getAttribute("aria-hidden")).toBe("true");
      // The kit's avatar still carries the state, so a label says it in words.
      expect(root.querySelector(".ag-face .mini-bot")?.getAttribute("data-state")).toBe(shown ?? "idle");
    });
  }

  it("is the same mark at every size", async () => {
    for (const size of ["xs", "sm", "md", "lg"] as const) {
      await act(() => render(agentFace({ s, role: "planner", id: "a", state: "running", size }), root));
      expect(root.querySelector(`.ag-face[data-size="${size}"] > .ag-face-state[data-state="working"]`)).not.toBeNull();
    }
  });

  it("no state draws no dot, and a label names the face with its state", async () => {
    await act(() => render(agentFace({ s, role: "planner", id: "a" }), root));
    expect(dot()).toBeNull();
    await act(() => render(agentFace({ s, role: "planner", id: "a", state: "running", label: "Planner" }), root));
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
    await act(() => render(agentFace({ s, role: "bot:conv_bot", id: "a", state: "running", label: "Relay" }), root));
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
    await act(() => render(agentFace({ s, role: "bot:conv_bot", id: "a" }), root));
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
    // Going rows too: their actions no longer sit in the flow, so every row's state and time end on one edge.
    expect(css).toContain(".ag-agent-row:has(.ag-agent-acts):is(:hover, :focus-within) .ag-agent-end { visibility: hidden; }");
    expect(css).not.toContain(".ag-agent-row[data-going] .ag-agent-acts {");
    expect(css).not.toContain("mask-image");
  });
});

describe("a small bot face", () => {
  const look = (el: Element | null) => ({ cls: el?.className, letter: (el as HTMLElement | null)?.style.getPropertyValue("--ag-bot-letter") ?? "" });
  const conv = (over: Record<string, unknown> = {}) => ({ id: "conv_bot", title: "relay", bot: { id: "conv_bot" }, ...over }) as unknown as Parameters<typeof BotFace>[0]["bot"];

  it("falls back to the first letter of the bot's name, upper-cased, at every size", () => {
    expect(botFallbackGlyph({}, "scout", "xs")).toBe("S");
    expect(botFallbackGlyph({}, "  édith", "sm")).toBe("É");
    expect(botFallbackGlyph({}, "scout", "md")).toBe("S"); // the orb wears it too, so chip and row show one bot
    expect(botFallbackGlyph({}, "scout", "hero")).toBe("S");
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

  it("is one lettered disc at every size, and a chosen glyph or picture is kept at any size", async () => {
    for (const size of ["xs", "sm", "md", "lg", "xl", "hero"] as const) {
      await act(() => render(<BotFace s={s} bot={conv()} size={size} />, root));
      const face = root.querySelector(".mini-bot");
      // The same class and letter at every size: the stylesheet draws them all as the one flat disc.
      expect(look(face)).toEqual({ cls: "mini-bot ag-bot-letter", letter: '"R"' });
      expect(root.textContent).toBe("");
    }
    // From 28px the kit still writes its shapes; agents.css paints over them with the flat-disc fill, outranking the
    // kit's orb rule (.mini-bot:not([data-plain]) .mini-bot-art).
    expect(css).toContain(".mini-bot.ag-bot-letter .mini-bot-art, .mini-bot.ag-bot-letter:not([data-plain]) .mini-bot-art { background: oklch(var(--bot-mid-l) var(--bot-art-c) var(--bot-h, 250)); }");
    const withPic = { ...s, botPictures: { conv_bot: { src: "blob:pic" } } } as unknown as typeof s;
    await act(() => render(<BotFace s={withPic} bot={conv({ botIdentity: { look: { seed: "x", picture: true } } })} size="lg" />, root));
    expect(look(root.querySelector(".mini-bot"))).toEqual({ cls: "mini-bot", letter: "" });
    expect(root.querySelector(".mini-bot-pic")).not.toBeNull();
    await act(() => render(<BotFace s={s} bot={conv({ botIdentity: { look: { seed: "x", glyph: "✦" } } })} size="xl" />, root));
    expect(look(root.querySelector(".mini-bot"))).toEqual({ cls: "mini-bot", letter: "" });
    expect(root.querySelector(".mini-bot-glyph")?.textContent).toBe("✦");
    await act(() => render(<BotFace s={s} bot={conv()} size="md" label="Relay" />, root));
    expect(root.querySelector(".mini-bot")?.getAttribute("aria-label")).toBe("Relay");
    expect(root.textContent).toBe("");
    await act(() => render(<BotFace s={s} bot={conv({ botIdentity: { look: { seed: "x", glyph: "✦" } } })} size="xs" />, root));
    expect(look(root.querySelector(".mini-bot"))).toEqual({ cls: "mini-bot", letter: "" });
    expect(root.querySelector(".mini-bot-glyph")?.textContent).toBe("✦");
  });
});

describe("one bot, one identity at every size", () => {
  const rule = (start: string) => css.split("\n").find((l) => l.startsWith(start)) ?? "";
  it("draws the small disc and the orb's base from one face tone, the tile's too", () => {
    expect(css).toContain(":root { --ag-bot-tone-l: var(--bot-deep-l); --ag-bot-tone-lite-l: var(--bot-mid-l); }");
    // In dark the kit's own base: the deep tone turned yellow and orange hues olive and brown.
    expect(css).toContain(".dark { --ag-bot-tone-l: var(--bot-mid-l); --ag-bot-tone-lite-l: var(--bot-lite-l); }");
    expect(rule(".mini-bot.ag-bot-letter {")).toContain("--bot-mid-l: var(--ag-bot-tone-l); --bot-lite-l: var(--ag-bot-tone-lite-l);");
    expect(rule('.ag-face[data-shape="tile"] .mini-bot {')).toContain("--bot-mid-l: var(--ag-bot-tone-l); --bot-lite-l: var(--ag-bot-tone-lite-l);");
    // The letter is not limited to the flat disc, and is white on both.
    expect(rule(".mini-bot.ag-bot-letter .mini-bot-art::after {")).toContain("color: var(--on-badge)");
    // One share of the face at every size: no second letter size for the larger faces.
    expect(rule(".mini-bot.ag-bot-letter .mini-bot-art::after {")).toContain("font-size: calc(var(--bot-size) * .56)");
    expect(css).not.toMatch(/\.ag-bot-letter:not\(\[data-flat\]\)/);
    expect(css).not.toMatch(/\.ag-bot-letter\[data-flat\]/);
  });

  it("a night crew colleague is the same lettered disc in the card's chip and the crew row", async () => {
    await act(() => render(<><CrewFace id="wren" size="md" state="idle" /><CrewFace id="wren" size="sm" state="working" /></>, root));
    const faces = [...root.querySelectorAll<HTMLElement>(".nc-face .mini-bot")];
    expect(faces.map((f) => f.className)).toEqual(["mini-bot ag-bot-letter", "mini-bot ag-bot-letter"]);
    expect(faces.map((f) => f.style.getPropertyValue("--ag-bot-letter"))).toEqual(['"W"', '"W"']);
    expect(faces[0]?.style.getPropertyValue("--bot-h")).toBe(faces[1]?.style.getPropertyValue("--bot-h"));
    expect(root.textContent).toBe(""); // the initial is drawn by CSS, never text
  });

  it("a fleet row draws the same face as the chat list: the initial on the bot's own look", async () => {
    const { FleetFace } = await import("../src/ui/bots/Fleet");
    const b = { id: "bot_1", title: "scout", role: "Research", mode: "ask" as const, enabled: true, paused: false, circuitState: "closed" as const, consecutiveFailures: 0, deadLetterCount: 0, triggerCount: 1, updatedAt: 1, look: { seed: "scout-seed", hue: 200 } };
    await act(() => render(<FleetFace s={{ botPictures: {} }} b={b} />, root));
    const face = root.querySelector<HTMLElement>(".mini-bot");
    expect(face?.className).toBe("mini-bot ag-bot-letter");
    expect(face?.style.getPropertyValue("--ag-bot-letter")).toBe('"S"');
    expect(face?.style.getPropertyValue("--bot-h")).toBe("200");
    expect(root.textContent).toBe("");
  });
});

describe("state marks are told apart by shape as well as colour", () => {
  const rule = (start: string) => css.split("\n").find((l) => l.startsWith(start)) ?? "";
  it("working is a plain pip, waiting a larger ringed dot in the same agent colour, trouble a danger diamond", () => {
    expect(rule(".ag-face-pip {")).toContain("background: var(--agent)");
    const waiting = rule('.ag-face-state[data-state="needs-you"] {');
    expect(waiting).toContain("width: 44%");
    expect(waiting).toContain("0 0 0 var(--sp-05) var(--agent)"); // the halo ring
    expect(css).not.toContain("var(--warn)"); // no near-orange second colour
    expect(rule('.ag-face-state[data-state="trouble"] {')).toContain("transform: rotate(45deg)");
    expect(rule('.ag-face-state[data-state="trouble"] .ag-face-pip {')).toContain("background: var(--danger)");
    // The strip's (and the Agents tab's) attention dot is the waiting colour at the small dot's size, with no heavy ring.
    const attn = rule(".ag-attn-dot {");
    expect(attn).toContain("background: var(--agent)");
    expect(attn).toContain("width: var(--sp-15)");
    expect(attn).not.toContain("box-shadow");
    // On faces of 20px and below the waiting dot is about the working pip's size, a ground ring only (no halo).
    const chip = rule(':is(.ag-face, .nc-face):is([data-size="xs"], [data-size="sm"]) .ag-face-state[data-state="needs-you"] {');
    expect(chip).toContain("width: 5px");
    expect(chip).toContain("box-shadow: 0 0 0 1px var(--bot-ground, var(--ground-solid));");
    expect(chip).not.toContain("var(--agent)");
    // Forced colours keep the waiting ring as an outline.
    expect(css).toContain('.ag-face-state[data-state="needs-you"], .ag-attn-dot { forced-color-adjust: none; background: CanvasText; outline: 1px solid CanvasText;');
  });

  it("at chip size the dot is smaller and out on the corner, so it leaves the initial and the mark readable", () => {
    const small = rule(':is(.ag-face, .nc-face):is([data-size="xs"], [data-size="sm"]) .ag-face-state {');
    expect(small).toContain("right: calc(var(--sp-05) * -1); bottom: calc(var(--sp-05) * -1);");
    expect(small).toContain("width: 30%; height: 30%;");
    // On faces of 28px and below the waiting dot is 6px, with the plain rule's 1px ground ring and 1px halo: 10px in
    // all, a little over the working pip (it was 16px with its ring on a 28px face, a quarter of the face).
    const smallWaiting = rule(':is(.ag-face, .nc-face):is([data-size="xs"], [data-size="sm"], [data-size="md"]) .ag-face-state[data-state="needs-you"] {');
    expect(smallWaiting).toContain("width: var(--sp-15); height: var(--sp-15); min-width: var(--sp-15); min-height: var(--sp-15); max-width: var(--sp-15); max-height: var(--sp-15);");
    expect(smallWaiting).not.toContain("box-shadow"); // keeps the plain rule's thin rings (and forced colours' none)
    expect(rule('.ag-face-state[data-state="needs-you"] {')).toContain("box-shadow: 0 0 0 1px var(--bot-ground, var(--ground-solid)), 0 0 0 var(--sp-05) var(--agent);");
    // The wider ringed dot is for large faces only.
    const large = rule('.ag-face:is([data-size="lg"], [data-size="xl"], [data-size="hero"]) .ag-face-state[data-state="needs-you"] {');
    expect(large).toContain("width: 28%");
    expect(css).not.toMatch(/data-size="md"[^{]*\.ag-face-state\[data-state="needs-you"\] \{ width: 28%/);
    expect(css.indexOf(smallWaiting)).toBeGreaterThan(css.indexOf(large));
    // It comes after the round face's "sit in on the edge" rule, which it overrides at the same specificity.
    expect(css.indexOf(small)).toBeGreaterThan(css.indexOf('.ag-face[data-shape="round"] .ag-face-state { right: 0; bottom: 0; }'));
  });

  it("the list head's summary ends on the rows' state and time column: it stands in by the row button's side padding", () => {
    expect(rule(".ag-agent-open {")).toContain("padding: var(--sp-15) var(--sp-15);");
    expect(rule(".ag-agents-head {")).toContain("padding-inline-end: var(--sp-15);");
  });

  it("a waiting row's state word and a waiting chip's are the agent ink", () => {
    expect(rule('.ag-strip-chip[data-state="waiting"] .ag-strip-state {')).toContain("color: var(--agent-ink)");
    expect(rule('.ag-agent-row[data-going] :is(.ag-agent-state, .ag-agent-time) {')).toContain("color: var(--agent-ink)");
  });

  it("a chip's hover and press change its fill, never its words' colour; only :focus-visible rings", () => {
    expect(css).not.toMatch(/\.ag-strip-chip:(hover|active|focus)[^{]*\{[^}]*\bcolor:/);
    expect(rule(".ag-strip-chip:hover::after {")).toContain("opacity: 1");
    expect(css).toContain(":is(.ag-strip-open, .ag-strip-chip):focus:not(:focus-visible) { outline: none; }");
  });

  it("an opened sub-agent's step gives its title the room: the action id is capped, and gone in a narrow column", () => {
    expect(css).toContain(".ag-agent-steps .step .a { max-width: 30%; }");
    expect(css).toContain("@container (max-width: 22rem) { .ag-agent-steps .step .a { display: none; } }");
  });
});

describe("a piece's time on a card", () => {
  it("says 'under 1s' for work that ended inside a second, as the Agents list does, and the same words otherwise", async () => {
    await act(() => render(<PieceDur from={1000} to={1400} live={false} />, root));
    expect(root.textContent).toBe("under 1s");
    await act(() => render(<PieceDur from={1000} to={10_000} live={false} />, root));
    expect(root.textContent).toBe("9s");
    expect(root.querySelector('[role="timer"]')).not.toBeNull();
  });
});
