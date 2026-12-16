// @vitest-environment happy-dom
// A sub-agent's face (src/ui/agents/AgentFace.tsx): a tile wears one state dot at every size, a stack wears none, a
// bot keeps its own round face under the same dot, and the stylesheet hides the kit's ring and badge inside a face.
// A bot's face is the kit's orb from its seed at every size, simplified (two shapes) up to 24px (src/ui/BotFace.tsx).
import { readFileSync } from "node:fs";
import { type ComponentProps, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentFace, AgentFaceStack, FaceState } from "../src/ui/agents/AgentFace";
import { botLook } from "@mini/kit";
import { BotFace, BotLookFace, smallOrbVars } from "../src/ui/BotFace";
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

  it("hover actions sit beside the state and time, which stay; no mask cuts the text", () => {
    // Each row keeps room for the busiest row's actions, so every row's state and time end on one edge and hovering a
    // row never swaps its status for the actions.
    expect(css).not.toMatch(/\.ag-agent-row[^{]*:hover[^{]*\.ag-agent-end \{ visibility: hidden; \}/);
    expect(css).toContain('.ag-agents[data-acts="2"] :is(.ag-agent-open, .ag-agents-head) { padding-inline-end:');
    expect(css).not.toContain(".ag-agent-row[data-going] .ag-agent-acts {");
    expect(css).not.toContain("mask-image");
  });
});

describe("a bot's face is its orb", () => {
  const conv = (over: Record<string, unknown> = {}) => ({ id: "conv_bot", title: "relay", bot: { id: "conv_bot" }, ...over }) as unknown as Parameters<typeof BotFace>[0]["bot"];
  const face = () => root.querySelector<HTMLElement>(".mini-bot");
  const shapes = (el: HTMLElement | null) => ["--b1x", "--b1y", "--b1r", "--b1h", "--b2x", "--b2y", "--b2r", "--b2h", "--b3x"].map((v) => el?.style.getPropertyValue(v) ?? "");

  it("draws the kit's orb from the bot's seed at every size, round, with no letter and no text", async () => {
    for (const size of ["xs", "sm", "md", "lg", "xl", "hero"] as const) {
      await act(() => render(<BotFace s={s} bot={conv()} size={size} />, root));
      const el = face();
      expect(el?.className).toBe("mini-bot ag-orb");
      expect(el?.hasAttribute("data-plain") && !el.hasAttribute("data-solid")).toBe(false); // an orb, never a plain glyph disc
      expect(el?.querySelector(".mini-bot-glyph")).toBeNull();
      expect(el?.style.getPropertyValue("--ag-bot-letter")).toBe("");
      expect(root.textContent).toBe("");
    }
  });

  it("is the same orb for the same seed, every time and on every surface; another seed draws another", async () => {
    const look = botLook("conv_bot");
    await act(() => render(<BotFace s={s} bot={conv()} size="lg" />, root));
    const big = shapes(face());
    expect(big).toEqual([`${look.shapes[0].x}%`, `${look.shapes[0].y}%`, `${look.shapes[0].r}%`, String(look.shapes[0].shift), `${look.shapes[1].x}%`, `${look.shapes[1].y}%`, `${look.shapes[1].r}%`, String(look.shapes[1].shift), `${look.shapes[2].x}%`]);
    expect(face()?.style.getPropertyValue("--bot-h")).toBe(String(look.hue));
    await act(() => render(<BotLookFace look={{ seed: "conv_bot" }} size="lg" />, root));
    expect(shapes(face())).toEqual(big);
    await act(() => render(<BotLookFace look={{ seed: "another" }} size="lg" />, root));
    expect(shapes(face())).not.toEqual(big);
    // A chosen hue recolours the orb and leaves its shapes alone.
    await act(() => render(<BotLookFace look={{ seed: "conv_bot", hue: 12 }} size="lg" />, root));
    expect(shapes(face())).toEqual(big);
    expect(face()?.style.getPropertyValue("--bot-h")).toBe("12");
  });

  it("up to 24px is the same orb with fewer details: the seed's deep and light shapes, not its accent", async () => {
    const look = botLook("conv_bot");
    for (const size of ["xs", "sm"] as const) {
      await act(() => render(<BotFace s={s} bot={conv()} size={size} />, root));
      const el = face();
      expect(el?.hasAttribute("data-solid")).toBe(true);
      expect(shapes(el)).toEqual([`${look.shapes[0].x}%`, `${look.shapes[0].y}%`, `${look.shapes[0].r}%`, String(look.shapes[0].shift), `${look.shapes[1].x}%`, `${look.shapes[1].y}%`, `${look.shapes[1].r}%`, String(look.shapes[1].shift), ""]);
    }
    expect(smallOrbVars({ seed: "x" }, "md")).toBeUndefined(); // the kit draws the full orb from 28px
    expect(smallOrbVars({ seed: "x", glyph: "✦" }, "xs")).toBeUndefined();
    expect(smallOrbVars({ seed: "x", src: "blob:x" }, "xs")).toBeUndefined();
    expect(smallOrbVars({ seed: "x" }, "xs")).toEqual(smallOrbVars({ seed: "x" }, "sm"));
    const rule = css.split("\n").find((l) => l.startsWith(".mini-bot.ag-orb[data-solid] .mini-bot-art {")) ?? "";
    expect(rule).not.toBe("");
    const body = css.slice(css.indexOf(rule), css.indexOf("}", css.indexOf(rule)));
    expect(body).toContain("radial-gradient(circle at var(--b2x, 30%) var(--b2y, 30%), oklch(var(--bot-lite-l)");
    expect(body).toContain("radial-gradient(circle at var(--b1x, 70%) var(--b1y, 70%), oklch(var(--bot-deep-l)");
    expect(body).not.toContain("--b3");
  });

  it("keeps a chosen glyph or picture in place of the orb, at any size, and is labelled only where it stands alone", async () => {
    const withPic = { ...s, botPictures: { conv_bot: { src: "blob:pic" } } } as unknown as typeof s;
    await act(() => render(<BotFace s={withPic} bot={conv({ botIdentity: { look: { seed: "x", picture: true } } })} size="lg" />, root));
    expect(root.querySelector(".mini-bot-pic")).not.toBeNull();
    for (const size of ["xs", "xl"] as const) {
      await act(() => render(<BotFace s={s} bot={conv({ botIdentity: { look: { seed: "x", glyph: "✦" } } })} size={size} />, root));
      expect(root.querySelector(".mini-bot-glyph")?.textContent).toBe("✦");
      expect(face()?.style.getPropertyValue("--b1x")).toBe("");
    }
    await act(() => render(<BotFace s={s} bot={conv()} size="md" />, root));
    expect(face()?.getAttribute("aria-hidden")).toBe("true");
    await act(() => render(<BotFace s={s} bot={conv()} size="md" label="Relay" />, root));
    expect(face()?.getAttribute("aria-label")).toBe("Relay");
    expect(face()?.getAttribute("role")).toBe("img");
  });

  it("is lit as a sphere, lifted in dark, and drops its light in forced colours; no lettered disc is left", () => {
    expect(css).toContain(".dark { --ag-orb-deep-l: calc((var(--bot-deep-l) + var(--bot-mid-l)) / 2);");
    expect(css).toContain(".mini-bot.ag-orb { --bot-deep-l: var(--ag-orb-deep-l); }");
    expect(css).toContain(".mini-bot.ag-orb:is([data-solid], :not([data-plain])) .mini-bot-art::after {");
    expect(css).toContain("@media (forced-colors: active) { .mini-bot.ag-orb .mini-bot-art::after { display: none; } }");
    expect(css).not.toContain("ag-bot-letter");
    expect(css).not.toMatch(/animation:[^;]*ag-orb/);
  });
});

describe("one bot, one face on every surface", () => {
  it("a tile keeps its own tone; a bot's orb is not toned", () => {
    expect(css).toContain(":root { --ag-bot-tone-l: var(--bot-deep-l); --ag-bot-tone-lite-l: var(--bot-mid-l); }");
    expect(css).toContain(".dark { --ag-bot-tone-l: var(--bot-mid-l); --ag-bot-tone-lite-l: var(--bot-lite-l); }");
    const tile = css.split("\n").find((l) => l.startsWith('.ag-face[data-shape="tile"] .mini-bot {')) ?? "";
    expect(tile).toContain("--bot-mid-l: var(--ag-bot-tone-l); --bot-lite-l: var(--ag-bot-tone-lite-l);");
    for (const line of css.split("\n").filter((l) => l.includes("--ag-bot-tone-l)"))) expect(line).not.toContain("ag-orb");
  });

  it("a night crew colleague is the same orb in the card's chip and the crew row", async () => {
    await act(() => render(<><CrewFace id="wren" size="md" state="idle" /><CrewFace id="wren" size="sm" state="working" /></>, root));
    const faces = [...root.querySelectorAll<HTMLElement>(".nc-face .mini-bot")];
    expect(faces.map((f) => f.className)).toEqual(["mini-bot ag-orb", "mini-bot ag-orb"]);
    expect(faces[0]?.style.getPropertyValue("--bot-h")).toBe(faces[1]?.style.getPropertyValue("--bot-h"));
    expect(faces[0]?.style.getPropertyValue("--b1x")).toBe(faces[1]?.style.getPropertyValue("--b1x"));
    expect(faces[0]?.style.getPropertyValue("--b1x")).not.toBe("");
    expect(root.querySelectorAll(".nc-face .ag-face-state")).toHaveLength(1); // the working one wears the dot
    expect(root.textContent).toBe("");
  });

  it("a fleet row draws the same orb as the chat list, from the bot's own look", async () => {
    const { FleetFace } = await import("../src/ui/bots/Fleet");
    const b = { id: "bot_1", title: "scout", role: "Research", mode: "ask" as const, enabled: true, paused: false, circuitState: "closed" as const, consecutiveFailures: 0, deadLetterCount: 0, triggerCount: 1, updatedAt: 1, look: { seed: "scout-seed", hue: 200 } };
    await act(() => render(<FleetFace s={{ botPictures: {} }} b={b} />, root));
    const fleet = root.querySelector<HTMLElement>(".mini-bot");
    expect(fleet?.className).toBe("mini-bot ag-orb");
    expect(fleet?.style.getPropertyValue("--bot-h")).toBe("200");
    const chat = { id: "bot_1", title: "scout", bot: { id: "bot_1" }, botIdentity: { look: { seed: "scout-seed", hue: 200 } } } as unknown as Parameters<typeof BotFace>[0]["bot"];
    const fleetVars = fleet?.getAttribute("style");
    await act(() => render(<BotFace s={s} bot={chat} size="sm" still />, root));
    expect(root.querySelector(".mini-bot")?.getAttribute("style")).toBe(fleetVars);
    expect(root.textContent).toBe("");
  });

  it("a bot working as a sub-agent is a round orb under the state dot; a helper is a square tile with its mark", async () => {
    const sb = { ...s, convs: [{ id: "conv_bot", title: "Relay", bot: true }] } as unknown as typeof s;
    await act(() => render(<>{agentFace({ s: sb, role: "bot:conv_bot", state: "running", size: "md" })}{agentFace({ s: sb, role: "explore", id: "a", state: "waiting", size: "md" })}</>, root));
    const [bot, tile] = [...root.querySelectorAll<HTMLElement>(".ag-face")];
    expect(bot?.dataset.shape).toBe("round");
    expect(bot?.querySelector(".mini-bot")?.className).toBe("mini-bot ag-orb");
    expect(bot?.querySelector(".ag-face-state")?.getAttribute("data-state")).toBe("working");
    expect(tile?.dataset.shape).toBe("tile");
    expect(tile?.querySelector(".mini-bot")?.classList.contains("ag-orb")).toBe(false);
    expect(tile?.querySelector(".ag-face-mark")).not.toBeNull();
    expect(tile?.querySelector(".ag-face-state")?.getAttribute("data-state")).toBe("needs-you");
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
