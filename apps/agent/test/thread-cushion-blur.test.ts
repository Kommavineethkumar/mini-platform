import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// A thread has one cushion per message. A backdrop blur per message is re-sampled on every scrolled frame, so messages
// use a denser fill and no blur, and the fixed top bar is solid: through glass, the picture's sunbeam lit it unevenly. The solid fallbacks must cover the new tokens too.
const css = readFileSync(new URL("../src/ui/agent.css", import.meta.url), "utf8");
const thread = css.slice(css.indexOf("/* ---------------------------------------------------------------- an open thread over the artwork"));

describe("agent thread cushions", () => {
  it("keeps the top bar solid, so the picture behind it never lights it", () => {
    expect(thread).toMatch(/\.ag-art-thread \.ag-head \{ background: var\(--ground\); \}/);
    expect(css).not.toContain("--cushion-filter");
  });

  it("fills messages with the denser cushion tokens", () => {
    expect(thread).toMatch(/\.ag-art-thread \.msg-agent \{ background: var\(--cushion-msg\)/);
    expect(thread).toMatch(/\.msg-user, \.steer-note\) \{ background: var\(--cushion-msg-raised\)/);
  });

  it("turns the message cushions solid with the other cushions", () => {
    const solid = thread.match(/--cushion: var\(--ground\);[^}]*\}/g) ?? [];
    expect(solid.length).toBeGreaterThanOrEqual(3);
    for (const d of solid) expect(d).toContain("--cushion-msg: var(--ground); --cushion-msg-raised: var(--raised);");
    const noBlur = thread.slice(thread.indexOf("@supports not ((backdrop-filter"));
    expect(noBlur).toContain("--cushion-msg: var(--ground)");
  });

  it("gives the halted card a denser fill, since it lost its blur", () => {
    const rule = thread.match(/\.ag-art-thread \.halted-card \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toContain("var(--cushion-msg)");
    // A card with an unsure step keeps the warn wash over the same fill.
    const unsure = thread.match(/\.ag-art-thread \.halted-card\.unsure \{([^}]*)\}/)?.[1] ?? "";
    expect(unsure).toContain("var(--warn-wash)");
    expect(unsure).toContain("var(--cushion-msg)");
  });

  it("uses no backdrop blur in the thread section", () => {
    const all = [...thread.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{[^}]*(?<!-webkit-)backdrop-filter:/g)].map((m) => m[1].trim());
    // The composer and the hero card are fixed chrome, not per-message surfaces.
    const perMessage = all.filter((sel) => !/composer|hero/.test(sel));
    expect(perMessage).toEqual([]);
  });

  it("keeps the sticky zoom bar below the top fade, and the thread wired to it", () => {
    expect(css).toMatch(/\.ag-zoom-bar \{ position: sticky; top: var\(--scroll-fade/);
    const chat = readFileSync(new URL("../src/ui/Chat.tsx", import.meta.url), "utf8");
    expect(chat).toContain("mini-scroll-fade-top");
    expect(chat).toContain("useScrollEdges");
  });

  // I08: there is no separate performance mode. "Reduce transparency" (Appearance, or the OS) is it: it turns every blur
  // token to none, and the thread's cushions and composer read tokens, so they go solid with it, under any material.
  // Rules are parsed into declarations (whitespace and ordering do not matter), so a moved selector or a dropped token fails.
  const rules = (source: string) =>
    [...source.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({
      selector: m[1].replace(/\s+/g, " ").trim(),
      decls: new Map(m[2].split(";").flatMap((d) => { const i = d.indexOf(":"); return i < 0 ? [] : [[d.slice(0, i).trim(), d.slice(i + 1).replace(/\s+/g, " ").trim()] as const]; })),
    }));

  it("the composer blurs through a token that Reduce transparency sets to none, and the cushions go solid", () => {
    const composer = rules(thread).find((r) => r.selector === ".ag-art-thread .composer:not(.hero)");
    expect(composer?.decls.get("backdrop-filter")).toBe("var(--ns-glass-filter)");
    const kit = readFileSync(new URL("../../../ui/kit/src/tokens.css", import.meta.url), "utf8");
    const solid = rules(kit.slice(kit.indexOf("materials turn opaque (NU9)"))).filter((r) => r.decls.get("--ns-glass-filter") === "none");
    // Mini's own setting (with Increase contrast), the system's Reduce Transparency, and forced colours / high contrast.
    expect(solid).toHaveLength(3);
    for (const r of solid) expect(r.decls.get("--ns-glass")).toBe("var(--sheet)");
    const cushions = rules(thread).filter((r) => r.decls.get("--cushion") === "var(--ground)" && r.selector.includes(".ag-art-thread"));
    expect(cushions.length).toBeGreaterThanOrEqual(3);
  });

  // The docs call forest "the only Agent look that blurs": the art class, and so every blur in the thread section, is
  // gated on that one backdrop, and agent.css blurs nowhere outside the thread and hero sections' tokens.
  it("only the forest backdrop puts the artwork, and so the blur, on the thread", () => {
    const chat = readFileSync(new URL("../src/ui/Chat.tsx", import.meta.url), "utf8");
    expect(chat).toContain('const art = useLook().backdrop === "forest";');
    expect(chat.match(/\bbackdrop\s*===/g)).toHaveLength(1);
    expect(chat).toMatch(/page === "chat" && art \? " ag-art-thread"/);
  });
});
