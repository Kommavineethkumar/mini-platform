import { describe, expect, it } from "vitest";
import type { HostModel } from "../src/core/app/model";
import { THEME_TOKENS, findLink, fromPackFile, makeTheme, themeFaults, themeProblems, toPackFile, type MadeTheme } from "../src/core/themeMake";

const good = {
  name: "Warm Paper", radius: 1,
  light: { ground: "#f6efe4", raised: "#fffaf2", field: "#ece3d4", wash: "#ece3d4", hair: "#ddd2bf", ink: "#2a2118", muted: "#5a4c3c", faint: "#6b5b49", accent: "#a4410f", "on-accent": "#ffffff" },
  dark: { ground: "#1b1611", raised: "#241d16", field: "#2c241b", wash: "#2c241b", hair: "#3a3025", ink: "#f2e9dc", muted: "#c9bba7", faint: "#a89a86", accent: "#f0a36b", "on-accent": "#1b1611" },
};

function fake(replies: string[], access: "ready" | "none" | "denied" = "ready") {
  const prompts: string[] = [];
  let i = 0;
  const model: HostModel = {
    complete: ((messages: { content: string }[]) => {
      prompts.push(messages.map((m) => m.content).join("\n"));
      const text = replies[Math.min(i++, replies.length - 1)];
      return (async function* () { yield { type: "text", text }; yield { type: "done" }; })();
    }) as never,
    catalog: async () => ({ access }),
  };
  return { model, prompts, calls: () => i };
}

describe("themeMake", () => {
  it("finds a link", () => {
    expect(findLink("like https://stripe.com/docs, but calmer")).toBe("https://stripe.com/docs");
    expect(findLink("just words")).toBeNull();
  });

  it("makes a theme from words, reading fenced replies", async () => {
    const f = fake([`Here you go:\n\`\`\`json\n${JSON.stringify(good)}\n\`\`\``]);
    const r = await makeTheme({ model: f.model }, "warm paper");
    expect(r).toMatchObject({ ok: true, from: "words" });
    if (r.ok) { expect(r.theme.name).toBe("Warm Paper"); expect(themeProblems(r.theme)).toEqual([]); }
    expect(f.calls()).toBe(2); // the theme, and one look at it as a picture
  });

  it("shows the model its theme as a picture, and takes the better one it draws then", async () => {
    const better = { ...good, name: "Warmer Paper", light: { ...good.light, side: "#efe3d0" } };
    const f = fake([JSON.stringify(good), JSON.stringify(better)]);
    const r = await makeTheme({ model: f.model }, "warm paper");
    expect(r.ok && [r.theme.name, r.theme.light.side]).toEqual(["Warmer Paper", "#efe3d0"]);
    const unreadable = { ...good, light: { ...good.light, ink: "#cccccc" } };
    for (const reply of ["@@OK", "no idea", JSON.stringify(unreadable)]) {
      const kept = await makeTheme({ model: fake([JSON.stringify(good), reply]).model }, "warm paper");
      expect(kept.ok && kept.theme).toEqual(good);
    }
  });

  it("looks again at a theme it changed after the first look, and no more than that", async () => {
    const at = (side: string) => JSON.stringify({ ...good, light: { ...good.light, side } });
    const f = fake([at("#efe3d0"), at("#eee0ca"), at("#eddfc8"), at("#ecddc5")]);
    const r = await makeTheme({ model: f.model }, "warm paper");
    expect(f.calls()).toBe(3);
    expect(r.ok && r.theme.light.side).toBe("#eddfc8");
  });

  it("names a colour too strong for half a window, and a dark yellow", () => {
    const lemon = { ...good, light: { ...good.light, field: "#ffe36b" }, dark: { ...good.dark, wash: "#4a3c08" } } as MadeTheme;
    const said = themeFaults(lemon).join(" ");
    expect(said).toMatch(/light look, field is too strongly coloured/);
    expect(said).toMatch(/dark yellow, which looks like mud/);
  });

  it("asks again for a theme that reads well but says nothing", async () => {
    const grey = { ...good, light: { ...good.light, ground: "#fafafa", raised: "#ffffff" }, dark: { ...good.dark, ground: "#111111", raised: "#1a1a1a", accent: "#6ba9f0" } };
    expect(themeFaults(grey as MadeTheme).join(" ")).toMatch(/plain grey.*two different colours/);
    expect(themeFaults(grey as MadeTheme, "plain grey, please").join(" ")).not.toMatch(/plain grey/);
    expect(themeFaults(good as MadeTheme)).toEqual([]);
    const f = fake([JSON.stringify(grey), JSON.stringify(good), "@@OK"]);
    const r = await makeTheme({ model: f.model }, "warm paper");
    expect(f.prompts[1]).toContain("plain grey");
    expect(r.ok && r.theme.name).toBe("Warm Paper");
  });

  it("keeps a side bar and a backdrop of its own, and only what a pack may hold", async () => {
    const full = { ...good, light: { ...good.light, side: "#efe3d0" }, backdrop: { particles: "dust", light: "nowhere", glow: 7, grain: 0.2, url: "https://x.test", colors: { light: { glow: "#ffd9a0" }, dark: { glow: "red" } } } };
    const r = await makeTheme({ model: fake([JSON.stringify(full)]).model }, "warm paper");
    if (!r.ok) throw new Error(r.error);
    expect(r.theme.backdrop).toEqual({ particles: "dust", glow: 1, grain: 0.2, colors: { light: { glow: "#ffd9a0" } } });
    const pack = toPackFile(r.theme);
    expect((pack.theme.tokens as { light: { side: string } }).light.side).toBe("#efe3d0");
    expect(fromPackFile(pack)).toEqual(r.theme);
  });

  it("says plainly when the model is not set up", async () => {
    const r = await makeTheme({ model: fake([], "none").model }, "x");
    expect(r).toEqual({ ok: false, error: "Your model is not set up yet." });
  });

  it("fills missing tokens and clamps radius", async () => {
    const slim = { name: "Slim", radius: 9, light: { ground: "#fff", ink: "#111", accent: "#0044cc" }, dark: { ground: "#101010", ink: "#eee", accent: "#66aaff" } };
    const r = await makeTheme({ model: fake([JSON.stringify(slim)]).model }, "slim");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.theme.radius).toBe(1.5); // the most a pack may say: Mini refuses a rounder one whole
      for (const k of THEME_TOKENS) expect(r.theme.light[k]).toMatch(/^#[0-9a-f]{6}$/);
      expect(themeProblems(r.theme)).toEqual([]);
    }
  });

  it("retries once on problems, then auto-fixes so it is readable", async () => {
    const bad = { ...good, light: { ...good.light, ink: "#cccccc", muted: "#dddddd", "on-accent": "#a4410f" } };
    const f = fake([JSON.stringify(bad)]);
    const r = await makeTheme({ model: f.model }, "pale");
    expect(f.prompts[1]).toContain("hard to read");
    expect(r.ok).toBe(true);
    if (r.ok) expect(themeProblems(r.theme)).toEqual([]);
  });

  it("uses a good second answer", async () => {
    const bad = { ...good, light: { ...good.light, ink: "#cccccc" } };
    const r = await makeTheme({ model: fake([JSON.stringify(bad), JSON.stringify(good)]).model }, "x");
    expect(r.ok && r.theme.light.ink).toBe("#2a2118");
  });

  it("fails kindly on nonsense", async () => {
    const r = await makeTheme({ model: fake(["no idea"]).model }, "x");
    expect(r.ok).toBe(false);
  });

  it("returns a shared pack file straight from a link", async () => {
    const file = JSON.stringify(toPackFile(good as MadeTheme));
    const f = fake([JSON.stringify(good)]);
    const r = await makeTheme({ model: f.model, fetchPage: async () => file }, "use https://x.test/theme.json");
    expect(r).toMatchObject({ ok: true, from: "file" });
    expect(f.calls()).toBe(0);
  });

  it("puts page colour hints in the prompt", async () => {
    const html = '<meta name="theme-color" content="#ff5500"><style>a{color:#ff5500}b{color:#ff5500;font-family:"Inter",sans-serif}</style>';
    const f = fake([JSON.stringify(good)]);
    const r = await makeTheme({ model: f.model, fetchPage: async () => html }, "like https://x.test.");
    expect(r).toMatchObject({ ok: true, from: "site" });
    expect(f.prompts[0]).toContain("#ff5500");
    expect(f.prompts[0]).toContain("Inter");
  });

  it("carries on with words when the page fails", async () => {
    const r = await makeTheme({ model: fake([JSON.stringify(good)]).model, fetchPage: async () => { throw new Error("no"); } }, "calm https://x.test");
    expect(r).toMatchObject({ ok: true, from: "words" });
  });

  it("includes the current theme when refining", async () => {
    const f = fake([JSON.stringify(good)]);
    await makeTheme({ model: f.model }, "warmer", good as MadeTheme);
    expect(f.prompts[0]).toContain("Warm Paper");
  });

  it("round-trips a pack file", () => {
    const p = toPackFile(good as MadeTheme);
    expect(p.theme.id).toBe("my-warm-paper");
    expect((p.theme.tokens as { dark: Record<string, string> }).dark.find).toBe(good.dark.accent);
    expect(fromPackFile(p)).toEqual(good);
    expect(fromPackFile({ kind: "nope" })).toBeNull();
    expect(toPackFile({ ...(good as MadeTheme), name: "!!! A very very long theme name that goes on" }).theme.id).toMatch(/^my-[a-z0-9-]{1,27}$/);
  });
});
