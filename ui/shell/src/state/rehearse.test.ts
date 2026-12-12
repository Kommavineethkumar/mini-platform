// Rehearsal's rules (state/rehearse.ts): the `welcome` block a theme pack may carry, the list it makes, what the device remembers,
// and the geometry of each rehearsal laid over the boxes the frame drew.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_STEPS, DEFAULT_TITLE, REHEARSE_KEY, STEP_IDS, listFor, markDone, nextStep, paletteBox, progress, readMemory, readWelcome, rehearsalFor, rehearsalWords, writeMemory,
  type Scene,
} from "./rehearse";
import { BUILTIN_PACKS, parseThemePack, packFile } from "./themePack";

const read = (raw: unknown) => { const errors: string[] = []; return { w: readWelcome(raw, errors), errors }; };

describe("a pack's welcome block", () => {
  it("is optional", () => { expect(read(undefined)).toEqual({ w: null, errors: [] }); });
  it("takes a title and steps from Mini's catalogue, in the pack's order", () => {
    expect(read({ title: "  Welcome   to Acme ", steps: ["agent", "split"] })).toEqual({ w: { title: "Welcome to Acme", steps: ["agent", "split"] }, errors: [] });
  });
  it("refuses a step Mini does not have, a step twice, too many, an empty title and unknown keys", () => {
    expect(read({ steps: ["agent", "run-my-script"] }).errors[0]).toMatch(/can only name/);
    expect(read({ steps: ["agent", "agent"] }).errors[0]).toMatch(/twice/);
    expect(read({ steps: [] }).errors[0]).toMatch(/1 to 5/);
    expect(read({ steps: [...STEP_IDS, "palette"] }).errors[0]).toMatch(/1 to 5/);
    expect(read({ title: "  " }).errors[0]).toMatch(/title/);
    expect(read({ title: "x".repeat(41) }).errors[0]).toMatch(/title/);
    expect(read({ action: "x" }).errors[0]).toMatch(/welcome.action is not part/);
    expect(read("hi").errors[0]).toMatch(/must be an object/);
  });
  it("folds control characters in the title to one line", () => {
    expect(read({ title: "Hi\nthere\u0007" }).w).toEqual({ title: "Hi there" });
  });
  it("makes the list: the pack's title and steps where it gives them, else Mini's own", () => {
    expect(listFor(null)).toEqual({ title: DEFAULT_TITLE, steps: DEFAULT_STEPS });
    expect(listFor({ title: "Acme" })).toEqual({ title: "Acme", steps: DEFAULT_STEPS });
    expect(listFor({ steps: ["labs"] })).toEqual({ title: DEFAULT_TITLE, steps: ["labs"] });
  });
});

describe("a theme file with a welcome", () => {
  const file = (welcome: unknown) => { const f = packFile(BUILTIN_PACKS[0]!) as { kind: string; theme: Record<string, unknown> }; return { ...f, theme: { ...f.theme, id: "acme", name: "Acme", welcome } }; };
  it("is read, written back by packFile, and an unknown step refuses the whole file", () => {
    const r = parseThemePack(file({ title: "Welcome to Acme", steps: ["agent", "palette"] }));
    if (!r.ok) throw new Error(r.errors.join("; "));
    expect(r.pack.welcome).toEqual({ title: "Welcome to Acme", steps: ["agent", "palette"] });
    expect((packFile(r.pack).theme as { welcome?: unknown }).welcome).toEqual({ title: "Welcome to Acme", steps: ["agent", "palette"] });
    const bad = parseThemePack(file({ steps: ["nope"] }));
    expect(bad.ok).toBe(false);
  });
});

describe("what the device remembers", () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };
  it("round-trips, ignores what it does not know, and starts empty on rubbish", () => {
    const s = mem();
    writeMemory(s, { done: ["palette", "split"], hidden: true });
    expect(readMemory(s)).toEqual({ done: ["palette", "split"], hidden: true });
    s.setItem(REHEARSE_KEY, JSON.stringify({ done: ["palette", "bogus", "palette"], hidden: "yes" }));
    expect(readMemory(s)).toEqual({ done: ["palette"], hidden: false });
    s.setItem(REHEARSE_KEY, "{not json");
    expect(readMemory(s)).toEqual({ done: [], hidden: false });
    expect(readMemory(null)).toEqual({ done: [], hidden: false });
  });
  it("marks a step once, counts only the steps in the list, and finds the next", () => {
    const m = markDone({ done: [], hidden: false }, "split");
    expect(markDone(m, "split")).toBe(m);
    expect(progress(["palette", "split"], ["split", "labs"])).toBe(0.5);
    expect(progress([], [])).toBe(1);
    expect(nextStep(["palette", "split"], ["palette"])).toBe("split");
    expect(nextStep(["palette"], ["palette"])).toBeNull();
  });
});

describe("rehearsals on the screen", () => {
  const scene: Scene = {
    window: { w: 1400, h: 900 },
    main: { x: 240, y: 40, w: 1160, h: 860 },
    pane: { x: 240, y: 40, w: 1160, h: 860 },
    agentButton: { x: 12, y: 860, w: 28, h: 28 },
    from: { x: 400, y: 700 },
  };
  it("the second pane lands in the right half of the pane in front, and the hand starts at the step", () => {
    const r = rehearsalFor("split", scene);
    expect(r.path[0]).toEqual(scene.from);
    const g = r.ghosts[0]!;
    expect(g.box.x).toBeGreaterThan(240 + 1160 / 2);
    expect(g.box.x + g.box.w).toBeLessThanOrEqual(240 + 1160);
  });
  it("the command bar opens where the palette opens, with its keys and no hand", () => {
    const r = rehearsalFor("palette", scene, "⌘K");
    expect(r.path).toEqual([]);
    expect(r.keys).toBe("⌘K");
    expect(r.ghosts[0]!.box).toEqual(paletteBox(scene.window));
  });
  it("the hand walks to the Agent's own button when the sidebar has one, and somewhere sensible when it does not", () => {
    expect(rehearsalFor("agent", scene).path[1]).toEqual({ x: 26, y: 874 });
    const bare = rehearsalFor("agent", { ...scene, agentButton: null, main: null, pane: null });
    expect(bare.path).toEqual([]); // no hand to nowhere
    expect(bare.note).toMatch(/not on screen/);
    expect(bare.ghosts.every((g) => g.box.w >= 0 && g.box.h >= 0)).toBe(true);
  });
  it("every step has a rehearsal and words for it that say nothing changed", () => {
    for (const id of STEP_IDS) {
      expect(rehearsalFor(id, scene).ghosts.length).toBeGreaterThan(0);
      expect(rehearsalWords(id)).toMatch(/Nothing has changed/);
    }
  });
});
