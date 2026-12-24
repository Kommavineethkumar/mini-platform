// @vitest-environment happy-dom
// The two new blueprints: the live widget app and the bot and skill pack.
import { describe, expect, it } from "vitest";
import { checkManifest } from "@mini/sdk/vite";
import { draftOf } from "../src/core/blueprints";
import { parseBotPack } from "../src/core/bot";
import { revive, toggleSurface, setFile } from "../src/core/edit";
import { draftToManifest, scaffoldFiles } from "../src/core/generate";
import { previewConfig, previewTabs } from "../src/core/preview";
import { previewRuntime } from "../src/core/previewRuntime";
import { validateDraft } from "../src/core/validate";
import { checkWidgetData } from "../src/core/widget";
import type { Draft } from "../src/core/types";

function boot(d: Draft) {
  return previewRuntime(previewConfig(d, { theme: "light", endpointUp: true }), { post: () => {}, globals: {}, onMessage: () => {} });
}
const errors = (d: Draft) => validateDraft(d).filter((i) => i.severity !== "hint");

describe("live widget app blueprint", () => {
  const d = draftOf("live");
  const m = draftToManifest(d) as any;

  it("declares two widgets, each fed by a side-effect-free worker action", () => {
    expect(checkManifest(m)).toEqual([]);
    expect(errors(d)).toEqual([]);
    expect(m.widgets.map((w: any) => w.id)).toEqual(["open", "done"]);
    for (const w of m.widgets) {
      const a = m.actions.find((x: any) => x.id === w.action);
      expect(a, w.id).toMatchObject({ sideEffect: "none", handler: "worker" });
      expect(w.sizes).toEqual(["s", "m"]);
      expect(w.refreshSec).toBeGreaterThanOrEqual(30);
      expect(checkWidgetData(w.preview), w.id).toEqual([]);
    }
    expect(scaffoldFiles(d)["src/worker.ts"]).toContain('"pulse.widget.open.v1"');
  });

  it("its handlers return valid list and stat widget data, and an empty state", async () => {
    const api = boot(d);
    const list: any = await api.run("pulse.widget.open.v1", {});
    expect(list).toMatchObject({ kind: "list", title: "Open items", footer: { text: "2 open of 3" } });
    expect(list.items.map((i: any) => i.title)).toEqual(["Review open requests", "Send the summary"]);
    expect(checkWidgetData(list)).toEqual([]);
    const stat: unknown = await api.run("pulse.widget.done.v1", {});
    expect(stat).toMatchObject({ kind: "metric", value: 1, unit: "of 3" });
    expect(checkWidgetData(stat)).toEqual([]);

    for (const id of ["s2", "s3"]) await api.run("pulse.items.toggle.v1", { id });
    const empty: unknown = await api.run("pulse.widget.open.v1", {});
    expect(empty).toMatchObject({ kind: "empty", empty: { text: "Everything is done." } });
    expect(checkWidgetData(empty)).toEqual([]);
    await api.run("pulse.items.add.v1", { title: "  New one " });
    expect(((await api.run("pulse.widget.open.v1", {})) as any).items).toMatchObject([{ title: "New one" }]);
  });

  it("offers the Widget Preview tab only while the manifest declares widgets", () => {
    expect(previewTabs(d)).toEqual(["view", "widget"]);
    expect(previewTabs(toggleSurface(d, "widget", false))).toEqual(["view"]);
  });
});

describe("bot and skill pack blueprint", () => {
  const d = draftOf("botpack");
  const files = scaffoldFiles(d);

  it("exports SKILL.md, the bot pack JSON and a README that says how to set the bot up", () => {
    expect(errors(d)).toEqual([]);
    expect(d.surfaces).toEqual(["skill", "bot"]);
    expect(Object.keys(files)).toEqual(expect.arrayContaining(["static/skills/support-desk/SKILL.md", "static/bots/support-desk.bot.json", "README.md", "src/worker.ts", "manifest.json"]));
    expect(Object.keys(files)).not.toContain("src/main.tsx"); // headless until the view is switched on
    expect(files["README.md"]).toContain("## Set up the bot");
    expect(files["README.md"]).toContain("static/bots/support-desk.bot.json");
    const m = JSON.parse(files["manifest.json"]);
    expect(checkManifest(m)).toEqual([]);
    expect(m.skills).toBe("skills/");
    expect(m.entry).toEqual({ worker: "worker.js" });
    expect(m).not.toHaveProperty("bots"); // the manifest contract has no bots field: the pack is a file
  });

  it("the bot pack has a persona, triggers and handoffs, and uses the pack's skill", () => {
    const { bots, problems } = parseBotPack(files["static/bots/support-desk.bot.json"]);
    expect(problems).toEqual([]);
    expect(bots).toHaveLength(1);
    expect(bots[0]).toMatchObject({ id: "support-desk-bot", preset: "friendly", skills: ["support-desk"] });
    expect(bots[0].instructions.length).toBeGreaterThan(40);
    expect(bots[0].triggers.map((t) => [t.kind, t.enabled])).toEqual([["schedule", false], ["mention", true]]);
    expect(bots[0].handoffs.map((h) => h.on)).toEqual(["keyword", "escalation"]);
  });

  it("the actions the skill names exist and run", async () => {
    const m = draftToManifest(d) as any;
    const named = [...d.files.skill.matchAll(/`([a-z.]+\.v1)`/g)].map((x) => x[1]);
    expect(named.length).toBeGreaterThan(1);
    for (const id of named) expect(m.actions.map((a: any) => a.id)).toContain(id);
    const api = boot(d);
    expect(((await api.run("desk.macros.list.v1", {})) as any).macros).toHaveLength(3);
    expect(await api.run("desk.cases.log.v1", { summary: "Reset a password", outcome: "nonsense" })).toEqual({ count: 1 });
    expect(((await api.run("desk.cases.list.v1", {})) as any).cases[0]).toMatchObject({ outcome: "answered" });
  });

  it("flags a broken bot pack in words, and a bot without its skill", () => {
    const codes = (x: Draft) => validateDraft(x).map((i) => i.code);
    expect(validateDraft(setFile(d, "bot", "{ nope")).find((i) => i.code === "bot.invalid")!.message).toContain("not valid JSON");
    expect(codes(setFile(d, "bot", ""))).toContain("bot.empty");
    expect(codes(setFile(d, "bot", '{"bots":[]}'))).toContain("bot.invalid");
    const pack = JSON.parse(d.files.bot);
    pack.bots[0].triggers[0].kind = "telepathy";
    pack.bots[0].handoffs[0].keyword = "";
    pack.bots[0].skills = ["other"];
    const issues = validateDraft(setFile(d, "bot", JSON.stringify(pack)));
    expect(issues.filter((i) => i.code === "bot.invalid").map((i) => i.message).join(" ")).toMatch(/triggers\[0\]\.kind.*handoffs\[0\].*keyword/);
    expect(issues.map((i) => i.code)).toContain("bot.skill-name");
    const noSkill = validateDraft(toggleSurface(d, "skill", false)).find((i) => i.code === "bot.needs-skill")!;
    expect(noSkill.fix).toMatchObject({ kind: "addSurface", surface: "skill" });
  });

  it("the bot file is left out when the bot surface is off, and old drafts without one still open", () => {
    expect(Object.keys(scaffoldFiles(toggleSurface(d, "bot", false))).some((p) => p.startsWith("static/bots/"))).toBe(false);
    const old = { ...draftOf("focus"), files: { view: "v", styles: "s", worker: "w", skill: "k" } };
    expect(revive(old, "focus").files.bot).toBe("");
    expect(revive({ blueprint: "botpack", surfaces: ["skill", "bot", "widget"] }, "botpack").surfaces).toEqual(["skill", "bot"]);
  });
});
