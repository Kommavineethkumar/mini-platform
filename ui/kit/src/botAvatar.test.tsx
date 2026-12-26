// @vitest-environment happy-dom
// The bot avatar: one look per seed, six states that differ by shape, and a stylesheet that keeps the house rules
// (theme tokens for every colour, opacity and transform for every animation, loops that stop when asked to).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "preact";
import { afterEach, describe, expect, it } from "vitest";
import { BOT_AVATAR_FLAT_MAX, BOT_AVATAR_SIZES, BOT_AVATAR_STATES, BotAvatar, type BotAvatarState, botAvatarLabel, botLook, botMark } from "./botAvatar";
import { BOT_ICON_ANY, botIconHue, botIconUrl } from "./botIcons";
import { contrastRatio, type Rgb } from "./contrast";
import { applyFrameHidden } from "./motion";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

function draw(props: Parameters<typeof BotAvatar>[0]): HTMLElement {
  render(<BotAvatar {...props} />, root);
  const el = root.querySelector<HTMLElement>(".mini-bot");
  if (!el) throw new Error("no avatar was drawn");
  return el;
}
/** What tells a state apart without colour or motion: its ring, its badge, and whether the artwork is dimmed. */
const shapeOf = (el: HTMLElement) => `${el.dataset.ring ?? "none"}|${el.dataset.badge ?? "none"}|${el.dataset.state === "paused" ? "dim" : "lit"}`;

describe("botLook", () => {
  it("draws the same look for the same seed, every time", () => {
    expect(botLook("bot_scout")).toEqual(botLook("bot_scout"));
    expect(botLook("")).toEqual(botLook(""));
  });

  it("draws a different look for a different seed", () => {
    expect(botLook("bot_scout")).not.toEqual(botLook("bot_relay"));
  });

  it("keeps the hue a whole number of degrees and every shape inside the mask", () => {
    for (let i = 0; i < 200; i++) {
      const look = botLook(`conv_${i}`);
      expect(Number.isInteger(look.hue)).toBe(true);
      expect(look.hue).toBeGreaterThanOrEqual(0);
      expect(look.hue).toBeLessThan(360);
      expect(look.shapes).toHaveLength(3);
      for (const s of look.shapes) {
        for (const n of [s.x, s.y, s.r, s.shift]) expect(Number.isInteger(n)).toBe(true);
        expect(s.x).toBeGreaterThanOrEqual(0);
        expect(s.x).toBeLessThanOrEqual(100);
        expect(s.y).toBeGreaterThanOrEqual(0);
        expect(s.y).toBeLessThanOrEqual(100);
        expect(s.r).toBeGreaterThan(0);
        expect(s.r).toBeLessThanOrEqual(100);
      }
    }
  });

  it("spreads bots across the colour wheel", () => {
    const buckets = new Array<number>(12).fill(0);
    for (let i = 0; i < 240; i++) {
      const b = Math.floor(botLook(`conv_${i}`).hue / 30);
      buckets[b] = (buckets[b] ?? 0) + 1;
    }
    // 240 bots over 12 slices of 30 degrees: 20 each if perfectly even.
    expect(Math.min(...buckets)).toBeGreaterThanOrEqual(8);
    expect(Math.max(...buckets)).toBeLessThanOrEqual(36);
  });

  it("takes a chosen hue as it is, brought into the wheel", () => {
    expect(botLook("bot_scout", 200).hue).toBe(200);
    expect(botLook("bot_scout", -10).hue).toBe(350);
    expect(botLook("bot_scout", 400.7).hue).toBe(40);
    expect(botLook("bot_scout", Number.NaN).hue).toBe(botLook("bot_scout").hue);
    // The shapes still come from the seed, so choosing a colour does not redraw the bot.
    expect(botLook("bot_scout", 200).shapes).toEqual(botLook("bot_scout").shapes);
  });
});

describe("BotAvatar: states", () => {
  it("knows six states", () => {
    expect([...BOT_AVATAR_STATES]).toEqual(["idle", "thinking", "working", "needs-you", "trouble", "paused"]);
  });

  it("tells every state apart by shape at a size that shows the artwork", () => {
    const shapes = BOT_AVATAR_STATES.map((state) => shapeOf(draw({ seed: "s", state, size: 40 })));
    expect(new Set(shapes).size).toBe(BOT_AVATAR_STATES.length);
  });

  it("tells every state apart by shape as a flat disc", () => {
    const shapes = BOT_AVATAR_STATES.map((state) => shapeOf(draw({ seed: "s", state, size: 16 })));
    expect(new Set(shapes).size).toBe(BOT_AVATAR_STATES.length);
  });

  it("draws the ring and badge the design names for each state", () => {
    const at = (state: BotAvatarState) => { const el = draw({ seed: "s", state, size: 40 }); return [el.dataset.ring, el.dataset.badge]; };
    expect(at("idle")).toEqual([undefined, undefined]);
    // Drawn as an icon, the badge says it all (the stylesheet hides the ring); as an orb, the ring does (it hides these two badges).
    expect(at("thinking")).toEqual(["dots", "think"]);
    expect(at("working")).toEqual(["arc", "work"]);
    expect(at("needs-you")).toEqual(["solid", "dot"]);
    expect(at("trouble")).toEqual(["notched", "alert"]);
    expect(at("paused")).toEqual([undefined, "pause"]);
  });

  it("is idle when no state is given", () => {
    expect(draw({ seed: "s" }).dataset.state).toBe("idle");
  });
});

describe("BotAvatar: sizes", () => {
  it("is a flat disc with a state dot up to 24 px, and shows the artwork above that", () => {
    expect(BOT_AVATAR_FLAT_MAX).toBe(24);
    for (const size of [16, 20, 24]) {
      const el = draw({ seed: "s", state: "working", size });
      expect(el.hasAttribute("data-flat")).toBe(true);
      expect(el.querySelector(".mini-bot-ring")).toBeNull();
      expect(el.dataset.badge).toBe("work");
      expect(el.style.getPropertyValue("--b1x")).toBe("");
    }
    const big = draw({ seed: "s", state: "working", size: 28 });
    expect(big.hasAttribute("data-flat")).toBe(false);
    expect(big.querySelector(".mini-bot-ring")).not.toBeNull();
    expect(big.style.getPropertyValue("--b1x")).not.toBe("");
  });

  it("paints a small disc in the bot's own colour only when it has no glyph and no picture", () => {
    expect(draw({ seed: "s", size: 20 }).hasAttribute("data-solid")).toBe(true);
    expect(draw({ seed: "s", size: 20, glyph: "S" }).hasAttribute("data-solid")).toBe(false);
    expect(draw({ seed: "s", size: 20, src: "data:image/png;base64,AA==" }).hasAttribute("data-solid")).toBe(false);
    expect(draw({ seed: "s", size: 28 }).hasAttribute("data-solid")).toBe(false);
    // The colour is the artwork's ground, so the small disc and the large face are one bot.
    const solid = botRules.find((r) => r.selector === ".mini-bot[data-solid] .mini-bot-art");
    expect(solid?.body).toContain("oklch(var(--bot-mid-l) var(--bot-art-c) var(--bot-h");
    const art = botRules.find((r) => r.selector.endsWith(".mini-bot:not([data-plain]) .mini-bot-art"));
    expect(art?.body).toContain("oklch(var(--bot-mid-l) var(--bot-art-c) var(--bot-h))");
  });

  it("takes a size by name or in pixels, never smaller than 16", () => {
    expect(draw({ seed: "s", size: "hero" }).style.getPropertyValue("--bot-size")).toBe(`${BOT_AVATAR_SIZES.hero}px`);
    expect(draw({ seed: "s", size: 33 }).style.getPropertyValue("--bot-size")).toBe("33px");
    expect(draw({ seed: "s", size: 4 }).style.getPropertyValue("--bot-size")).toBe("16px");
    expect(draw({ seed: "s" }).style.getPropertyValue("--bot-size")).toBe(`${BOT_AVATAR_SIZES.md}px`);
  });

  it("breathes only at the hero size, where the person is looking at the bot", () => {
    expect(draw({ seed: "s", size: 40 }).hasAttribute("data-hero")).toBe(false);
    expect(draw({ seed: "s", size: "hero" }).hasAttribute("data-hero")).toBe(true);
  });

  it("passes the bot's hue to the stylesheet", () => {
    expect(draw({ seed: "bot_scout" }).style.getPropertyValue("--bot-h")).toBe(String(botLook("bot_scout").hue));
    expect(draw({ seed: "bot_scout", hue: 123 }).style.getPropertyValue("--bot-h")).toBe("123");
  });
});

describe("BotAvatar: a glyph or a picture in place of the artwork", () => {
  it("shows the glyph and keeps the state ring and badge", () => {
    const el = draw({ seed: "s", glyph: "R", state: "needs-you", size: 40 });
    expect(el.querySelector(".mini-bot-glyph")?.textContent).toBe("R");
    expect(el.hasAttribute("data-plain")).toBe(true);
    expect([el.dataset.ring, el.dataset.badge]).toEqual(["solid", "dot"]);
  });

  it("draws only the first character of a longer glyph, whole", () => {
    const mark = (glyph: string) => draw({ seed: "s", glyph, size: 16 }).querySelector(".mini-bot-glyph")?.textContent;
    expect(mark("Robot")).toBe("R");
    expect(mark("  ab")).toBe("a");
    // An emoji made of several code points is one character to the person looking.
    expect(mark("👩‍🚀x")).toBe("👩‍🚀");
    expect(mark("🇮🇳🇮🇳")).toBe("🇮🇳");
  });

  it("shows the picture, with no words of its own, and keeps the state ring and badge", () => {
    const el = draw({ seed: "s", src: "blob:picture", glyph: "R", state: "trouble", size: 40 });
    const img = el.querySelector<HTMLImageElement>("img.mini-bot-pic");
    expect(img?.getAttribute("src")).toBe("blob:picture");
    expect(img?.getAttribute("alt")).toBe("");
    // A picture wins over a glyph.
    expect(el.querySelector(".mini-bot-glyph")).toBeNull();
    expect([el.dataset.ring, el.dataset.badge]).toEqual(["notched", "alert"]);
  });

  it("keeps the state dot on a flat disc with a picture", () => {
    const el = draw({ seed: "s", src: "blob:picture", state: "paused", size: 20 });
    expect(el.querySelector("img.mini-bot-pic")).not.toBeNull();
    expect(el.dataset.badge).toBe("pause");
  });
});

describe("BotAvatar: one of Mini's bot icons", () => {
  const icon = (el: HTMLElement) => el.querySelector<HTMLImageElement>(".mini-bot-icon");
  it("draws the icon it is given, and one picked by the seed for a name nobody knows", () => {
    const el = draw({ seed: "s", icon: "mail" });
    expect(el.dataset.icon).toBe("mail");
    expect(icon(el)?.getAttribute("src")).toBe(botIconUrl("mail", botIconHue("mail")));
    expect(icon(el)?.getAttribute("alt")).toBe("");
    for (const name of [undefined, "", "constructor", "nobody"]) expect(BOT_ICON_ANY).toContain(draw({ seed: "s", icon: name }).dataset.icon);
    expect(draw({ seed: "s" }).dataset.icon).toBe(draw({ seed: "s" }).dataset.icon);
  });
  it("wears the chosen hue, else the icon's own, else the seed's", () => {
    expect(botMark("s", 120, "mail")).toEqual({ icon: "mail", hue: 120 });
    expect(botMark("s", undefined, "mail").hue).toBe(botIconHue("mail"));
    expect(botMark("s").hue).toBe(botLook("s").hue);
    // A second bot from one template moved on to another seed so as not to look like the first: its hue moves with it.
    expect(botMark("tpl:morning~2", undefined, "morning").hue).toBe(botLook("tpl:morning~2").hue);
  });
  it("gives way to a glyph, a picture and an orb that was asked for", () => {
    for (const p of [{ glyph: "R" }, { src: "data:image/png;base64,AAAA" }, { orb: true }]) {
      const el = draw({ seed: "s", icon: "mail", state: "working", size: 40, ...p });
      expect(el.dataset.icon).toBeUndefined();
      expect(icon(el)).toBeNull();
      expect([el.dataset.ring, el.dataset.badge]).toEqual(["arc", undefined]);
    }
  });
  it("keeps the outline of an icon drawn for the bot: no ring, its state on the badge", () => {
    const el = draw({ seed: "s", src: "data:image/png;base64,AAAA", drawn: true, state: "working", size: 40 });
    expect(el.hasAttribute("data-drawn")).toBe(true);
    expect([el.dataset.ring, el.dataset.badge]).toEqual([undefined, "work"]);
  });
});

describe("BotAvatar: what assistive tech hears", () => {
  it("is hidden beside a visible name", () => {
    const el = draw({ seed: "s", state: "working" });
    expect(el.getAttribute("aria-hidden")).toBe("true");
    expect(el.hasAttribute("role")).toBe(false);
    expect(el.hasAttribute("aria-label")).toBe(false);
  });

  it("names the bot and its state where it stands alone", () => {
    const el = draw({ seed: "s", state: "working", label: "Scout" });
    expect(el.getAttribute("role")).toBe("img");
    expect(el.getAttribute("aria-label")).toBe("Scout, working");
    expect(el.hasAttribute("aria-hidden")).toBe(false);
  });

  it("says each state in plain words, and nothing extra when idle", () => {
    expect(BOT_AVATAR_STATES.map((s) => botAvatarLabel("Scout", s))).toEqual([
      "Scout", "Scout, thinking", "Scout, working", "Scout, needs you", "Scout, has a problem", "Scout, paused",
    ]);
  });
});

// ------------------------------------------------------------------------------------------------ the stylesheet

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const botRules = [...css.matchAll(/([^{}]*\.mini-bot[^{}]*)\{([^{}]*)\}/g)].map((m) => ({ selector: (m[1] ?? "").trim(), body: m[2] ?? "" }));
const botKeyframes = [...css.matchAll(/@keyframes\s+(mini-bot-[\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].map((m) => ({ name: m[1] ?? "", body: m[2] ?? "" }));

function tokenNumber(block: string, name: string): number {
  const m = block.match(new RegExp(`${name}\\s*:\\s*([\\d.]+)\\s*;`));
  if (!m?.[1]) throw new Error(`${name} is not a number in tokens.css`);
  return Number(m[1]);
}
const lightBlock = css.slice(css.indexOf(":root, .mini {"), css.indexOf(".dark, .mini.dark {"));
const darkBlock = css.slice(css.indexOf(".dark, .mini.dark {"), css.indexOf(":root, .mini, .dark {"));

/** OKLCH to sRGB (0-255, clipped), to measure what the stylesheet draws. */
function oklch(l: number, c: number, hDeg: number): Rgb {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
  const [r, g, bl] = lin.map((v) => {
    const x = Math.min(1, Math.max(0, v));
    return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));
  });
  return [r ?? 0, g ?? 0, bl ?? 0];
}

describe("BotAvatar: the stylesheet", () => {
  it("has rules and loops to check", () => {
    expect(botRules.length).toBeGreaterThan(10);
    expect(botKeyframes.length).toBeGreaterThan(0);
  });

  it("writes no colour of its own: every colour is a theme token", () => {
    for (const r of botRules) expect(r.body, r.selector).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\b(?:white|black)\b/i);
  });

  it("animates opacity and transform only", () => {
    for (const k of botKeyframes) {
      const props = [...k.body.matchAll(/([\w-]+)\s*:/g)].map((m) => m[1]);
      expect(props.length, k.name).toBeGreaterThan(0);
      for (const p of props) expect(["opacity", "transform"], `${k.name}: ${p}`).toContain(p);
    }
    for (const r of botRules) {
      const moved = [...r.body.matchAll(/transition\s*:\s*([^;]+)/g)].flatMap((m) => (m[1] ?? "").split(",").map((part) => part.trim().split(/\s+/)[0]));
      for (const p of moved) expect(["opacity", "transform"], `${r.selector}: ${p}`).toContain(p);
    }
  });

  it("loops only inside the avatar, where one rule can stop them all", () => {
    const loops = botRules.filter((r) => /animation\s*:[^;]*infinite/.test(r.body));
    expect(loops.length).toBeGreaterThanOrEqual(3);
    for (const r of loops) for (const part of r.selector.split(",")) expect(part.trim(), r.selector).toMatch(/^\.mini-bot\S*\s+\.mini-bot-/);
  });

  it("gives a loop less weight than the rules that stop it, so no rule needs an override", () => {
    // Classes, attributes and pseudo-classes outside :where(), which is all these selectors are made of.
    const weight = (selector: string) => (selector.replace(/:where\([^)]*\)/g, "").match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[\w-]+/g) ?? []).length;
    const stops = botRules.filter((r) => /animation\s*:\s*none/.test(r.body));
    expect(stops).toHaveLength(3);
    const lightest = Math.min(...stops.flatMap((r) => r.selector.split(",").map((part) => weight(part))));
    const loops = botRules.filter((r) => /animation\s*:[^;]*infinite/.test(r.body));
    for (const r of loops) for (const part of r.selector.split(",")) expect(weight(part), part).toBeLessThan(lightest);
    for (const r of botRules) expect(r.body, r.selector).not.toContain("!important");
  });

  it("stops every loop under Reduce Motion, set in the app or in the system", () => {
    const stop = (prefix: string) => botRules.find((r) => r.selector.includes(`${prefix} .mini-bot *`) && r.selector.includes(`${prefix} .mini-bot *::after`));
    expect(stop(':root[data-motion="reduced"]')?.body).toMatch(/animation\s*:\s*none/);
    expect(stop(':root:not([data-motion="full"])')?.body).toMatch(/animation\s*:\s*none/);
    const media = css.slice(css.indexOf(':root:not([data-motion="full"]) .mini-bot *') - 4000, css.indexOf(':root:not([data-motion="full"]) .mini-bot *'));
    expect(media.lastIndexOf("@media (prefers-reduced-motion: reduce)")).toBeGreaterThan(-1);
  });

  it("stops every loop while the frame is hidden", () => {
    const stop = botRules.find((r) => r.selector.includes(':root[data-frame-hidden] .mini-bot *') && r.selector.includes(':root[data-frame-hidden] .mini-bot *::after') && r.selector.includes(':root[data-frame="hidden"] .mini-bot *'));
    expect(stop?.body).toMatch(/animation\s*:\s*none/);
  });

  it("pauses every animation in a hidden frame, not just the bot's, and overrides an app's shorthand", () => {
    const start = css.indexOf(":root[data-frame-hidden] *,");
    expect(start, "global hidden-frame rule").toBeGreaterThan(-1);
    const selector = css.slice(start, css.indexOf("{", start));
    const body = css.slice(css.indexOf("{", start), css.indexOf("}", start));
    for (const sel of [':root[data-frame-hidden] *', ':root[data-frame-hidden] *::before', ':root[data-frame-hidden] *::after', ':root[data-frame="hidden"] *', ':root[data-frame="hidden"] *::before', ':root[data-frame="hidden"] *::after']) expect(selector).toContain(sel);
    expect(body).toMatch(/animation-play-state\s*:\s*paused\s*!important/);
  });

  it("keeps a glyph readable on its disc at every hue, light and dark", () => {
    for (const block of [lightBlock, darkBlock]) {
      const disc = [tokenNumber(block, "--bot-l"), tokenNumber(block, "--bot-c")] as const;
      const ink = [tokenNumber(block, "--bot-ink-l"), tokenNumber(block, "--bot-ink-c")] as const;
      for (let hue = 0; hue < 360; hue += 15) {
        expect(contrastRatio(oklch(ink[0], ink[1], hue), oklch(disc[0], disc[1], hue)), `hue ${hue}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("a hidden frame", () => {
  it("is marked on the document, and unmarked when it is shown again", () => {
    applyFrameHidden(true);
    expect(document.documentElement.hasAttribute("data-frame-hidden")).toBe(true);
    applyFrameHidden(false);
    expect(document.documentElement.hasAttribute("data-frame-hidden")).toBe(false);
  });

  it("does nothing where there is no document", () => {
    expect(() => applyFrameHidden(true, undefined)).not.toThrow();
  });
});
