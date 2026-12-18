import { describe, expect, it } from "vitest";
import type { HostModel } from "../src/core/app/model";
import { THEME_TOKENS, findLink, fromPackFile, makeTheme, themeProblems, toPackFile, type MadeTheme } from "../src/core/themeMake";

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
      const text = replies[Math.min(i++, replies.length - 1)]!;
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
    const f = fake(["Here you go:\n```json\n" + JSON.stringify(good) + "\n```"]);
    const r = await makeTheme({ model: f.model }, "warm paper");
    expect(r).toMatchObject({ ok: true, from: "words" });
    if (r.ok) { expect(r.theme.name).toBe("Warm Paper"); expect(themeProblems(r.theme)).toEqual([]); }
    expect(f.calls()).toBe(1);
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
      expect(r.theme.radius).toBe(2);
      for (const k of THEME_TOKENS) expect(r.theme.light[k]).toMatch(/^#[0-9a-f]{6}$/);
      expect(themeProblems(r.theme)).toEqual([]);
    }
  });

  it("retries once on problems, then auto-fixes so it is readable", async () => {
    const bad = { ...good, light: { ...good.light, ink: "#cccccc", muted: "#dddddd", "on-accent": "#a4410f" } };
    const f = fake([JSON.stringify(bad)]);
    const r = await makeTheme({ model: f.model }, "pale");
    expect(f.calls()).toBe(2);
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
