import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// A thread has one cushion per message. A backdrop blur per message is re-sampled on every scrolled frame, so only the
// fixed top bar blurs; messages use a denser fill and no blur. The solid fallbacks must cover the new tokens too.
const css = readFileSync(new URL("../src/ui/agent.css", import.meta.url), "utf8");
const thread = css.slice(css.indexOf("/* ---------------------------------------------------------------- an open thread over the artwork"));

describe("agent thread cushions", () => {
  it("blurs only the top bar, never a message", () => {
    const blurred = [...thread.matchAll(/([^{}]+)\{[^}]*backdrop-filter: var\(--cushion-filter\)/g)].map((m) => m[1].trim());
    expect(blurred).toEqual([".ag-art-thread .ag-head"]);
  });

  it("fills messages with the denser cushion tokens", () => {
    expect(thread).toMatch(/\.ag-art-thread \.msg-agent \{ background: var\(--cushion-msg\)/);
    expect(thread).toMatch(/\.msg-user, \.steer-note\) \{ background: var\(--cushion-msg-raised\)/);
  });

  it("turns the message cushions solid wherever the bar's does", () => {
    const solid = thread.match(/--cushion: var\(--ground\);[^}]*--cushion-filter: none;/g) ?? [];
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

  it("uses no backdrop blur in the thread section except the top bar", () => {
    const all = [...thread.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{[^}]*(?<!-webkit-)backdrop-filter:/g)].map((m) => m[1].trim());
    // The composer and the hero card are fixed chrome, not per-message surfaces.
    const perMessage = all.filter((sel) => !/composer|hero/.test(sel));
    expect(perMessage).toEqual([".ag-art-thread .ag-head"]);
  });

  it("keeps the sticky zoom bar below the top fade, and the thread wired to it", () => {
    expect(css).toMatch(/\.ag-zoom-bar \{ position: sticky; top: var\(--scroll-fade/);
    const chat = readFileSync(new URL("../src/ui/Chat.tsx", import.meta.url), "utf8");
    expect(chat).toContain("mini-scroll-fade-top");
    expect(chat).toContain("useScrollEdges");
  });

  // I08: there is no separate performance mode. "Reduce transparency" (Appearance, or the OS) is it: it turns every blur
  // token to none, and the thread's fixed bar and composer read tokens, so they go solid with it, under any material.
  // Rules are parsed into declarations (whitespace and ordering do not matter), so a moved selector or a dropped token fails.
  const rules = (source: string) =>
    [...source.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({
      selector: m[1].replace(/\s+/g, " ").trim(),
      decls: new Map(m[2].split(";").flatMap((d) => { const i = d.indexOf(":"); return i < 0 ? [] : [[d.slice(0, i).trim(), d.slice(i + 1).replace(/\s+/g, " ").trim()] as const]; })),
    }));

  it("the bar and composer blur through tokens that Reduce transparency sets to none", () => {
    const composer = rules(thread).find((r) => r.selector === ".ag-art-thread .composer:not(.hero)");
    expect(composer?.decls.get("backdrop-filter")).toBe("var(--ns-glass-filter)");
    const kit = readFileSync(new URL("../../../ui/kit/src/tokens.css", import.meta.url), "utf8");
    const solid = rules(kit.slice(kit.indexOf("materials turn opaque (NU9)"))).filter((r) => r.decls.get("--ns-glass-filter") === "none");
    // Mini's own setting (with Increase contrast), the system's Reduce Transparency, and forced colours / high contrast.
    expect(solid).toHaveLength(3);
    for (const r of solid) expect(r.decls.get("--ns-glass")).toBe("var(--sheet)");
    const head = rules(thread).find((r) => r.selector === ".ag-art-thread .ag-head");
    expect(head?.decls.get("backdrop-filter")).toBe("var(--cushion-filter)");
    const cushions = rules(thread).filter((r) => r.decls.get("--cushion-filter") === "none" && r.selector.includes(".ag-art-thread"));
    expect(cushions.length).toBeGreaterThanOrEqual(3);
    for (const r of cushions) expect(r.decls.get("--cushion")).toBe("var(--ground)");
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
