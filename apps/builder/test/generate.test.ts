import { describe, expect, it } from "vitest";
import { BLUEPRINTS, draftOf } from "../src/core/blueprints";
import { bundleText, definesHandler, draftToManifest, scaffoldFiles, skillName, slugify, totalBytes, byteLength, LIMITS } from "../src/core/generate";
import { toggleSurface } from "../src/core/edit";
import { crc32, unzipStored, zipFiles } from "../src/core/zip";

describe("visual projects keep only the blueprint actions their worker defines", () => {
  it("recognises a handler key, not a mere mention of the id", () => {
    expect(definesHandler(`defineWorker({\n  async "a.b.v1"(input) {}`, "a.b.v1")).toBe(true);
    expect(definesHandler(`defineWorker({ "a.b.v1": async () => 1 })`, "a.b.v1")).toBe(true);
    expect(definesHandler(`ctx.call("a.b.v1", {})`, "a.b.v1")).toBe(false);
    expect(definesHandler(`defineWorker({ "aXb.v1"() {} })`, "a.b.v1")).toBe(false);
  });

  it("a visual triage project keeps triage's actions; a visual project with a studio worker keeps none", () => {
    const triage = draftOf("triage");
    const kept = draftToManifest({ ...triage, visual: { intent: "app", blocks: [] } as never }).actions as { id: string }[];
    expect(kept.map((a) => a.id)).toEqual(["triage.score.v1", "triage.save.v1"]);
    const studio = draftToManifest({ ...triage, files: { ...triage.files, worker: "export default {}" }, visual: { intent: "app", blocks: [] } as never });
    expect(studio.actions).toBeUndefined();
  });
});

describe("template generation", () => {
  it("has six blueprints, each with the code a runnable app needs", () => {
    expect(BLUEPRINTS.map((b) => b.id)).toEqual(["focus", "quick", "watch", "triage", "live", "botpack"]);
    for (const b of BLUEPRINTS) {
      const d = draftOf(b.id);
      expect(d.surfaces.length, b.id).toBeGreaterThan(0);
      for (const k of ["view", "styles", "worker", "skill"] as const) expect(d.files[k].trim().length, `${b.id}.${k}`).toBeGreaterThan(40);
      expect(d.files.worker, b.id).toMatch(/export default defineWorker\(/);
      expect(d.files.view, b.id).toMatch(/mini\.ready\(\)/);
    }
  });

  it("starts each blueprint with the surfaces it promises", () => {
    expect(draftOf("focus").surfaces).toEqual(["main", "widget"]);
    expect(draftOf("quick").surfaces).toEqual(["main", "command"]);
    expect(draftOf("watch").surfaces).toEqual(["main", "background"]);
    expect(draftOf("triage").surfaces).toEqual(["main", "skill"]);
  });

  it("builds the manifest from the surfaces that are on", () => {
    const focus = draftToManifest(draftOf("focus")) as any;
    expect(focus).toMatchObject({ schema: "mini.app/v1", id: "com.acme.focus", name: "Focus", version: "0.1.0", category: "developer", icon: "icon.svg" });
    expect(focus.entry).toEqual({ ui: "ui/index.html", worker: "worker.js" });
    expect(focus.widgets.map((w: any) => w.id)).toEqual(["today"]);
    expect(focus.actions.map((a: any) => a.id)).toEqual(["focus.today.v1", "focus.session.log.v1", "focus.notes.save.v1", "focus.widget.today.v1"]);
    expect(focus.skills).toBeUndefined();
    // turn the widget off: its action and widget go with it
    const noWidget = draftToManifest(toggleSurface(draftOf("focus"), "widget", false)) as any;
    expect(noWidget.widgets).toBeUndefined();
    expect(noWidget.actions.some((a: any) => a.id === "focus.widget.today.v1")).toBe(false);
    // turn the skill on: the folder is declared
    expect((draftToManifest(toggleSurface(draftOf("focus"), "skill", true)) as any).skills).toBe("skills/");
  });

  it("gives the quick command a UI-handled palette action and no clipboard permission", () => {
    const m = draftToManifest(draftOf("quick")) as any;
    expect(m.actions.find((a: any) => a.id === "quick.copy.v1")).toMatchObject({ handler: "ui", view: "main", sideEffect: "local" });
    expect(m.capabilities.map((c: any) => c.id)).toEqual(["storage.kv"]);
  });

  it("gives the watchdog a background schedule and a top-bar alert", () => {
    const m = draftToManifest(draftOf("watch")) as any;
    expect(m.background.triggers).toEqual([
      { id: "boot", on: "startup", action: "watch.check.v1" },
      { id: "tick", on: "schedule", action: "watch.check.v1", schedule: { every: "5m" } },
    ]);
    expect(m.topbar.activities[0]).toMatchObject({ id: "endpoint-down", privacy: "private" });
    expect(m.topbar.activities[0].compact.text.length).toBeLessThanOrEqual(24);
    expect(m.capabilities.find((c: any) => c.id === "net.fetch")).toEqual({ id: "net.fetch", hosts: ["example.com"], reason: "Check the sites you list." });
  });

  it("gives triage a workspace file permission and an agent skill", () => {
    const d = draftOf("triage");
    const m = draftToManifest(d) as any;
    expect(m.skills).toBe("skills/");
    expect(m.capabilities.find((c: any) => c.id === "host.fs")).toMatchObject({ roots: ["${workspace}"], mode: "rw" });
    expect(Object.keys(scaffoldFiles(d))).toContain("static/skills/sprint-triage/SKILL.md");
  });
});

describe("scaffold file map", () => {
  it("writes the whole runnable folder, sorted, with the edited code verbatim", () => {
    const d = draftOf("focus");
    const f = scaffoldFiles(d);
    expect(Object.keys(f)).toEqual(["README.md", "icon.svg", "index.html", "manifest.json", "package.json", "src/main.tsx", "src/styles.css", "src/worker.ts", "tsconfig.json", "vite.config.ts"]);
    expect(f["src/main.tsx"]).toBe(d.files.view);
    expect(f["src/styles.css"]).toBe(d.files.styles);
    expect(f["src/worker.ts"]).toBe(d.files.worker);
    expect(JSON.parse(f["manifest.json"]!)).toEqual(draftToManifest(d));
    expect(f["manifest.json"]!.endsWith("}\n")).toBe(true);
    const pkg = JSON.parse(f["package.json"]!);
    expect(pkg.name).toBe("@mini-app/focus");
    expect(pkg.scripts.build).toBe("vite build");
    expect(pkg.dependencies).toMatchObject({ "@mini/kit": "workspace:*", "@mini/sdk": "workspace:*", preact: "10.29.8" });
    expect(f["index.html"]).toContain('<script type="module" src="./src/main.tsx">');
    expect(f["vite.config.ts"]).toContain("defineMiniApp({ root: import.meta.dirname })");
    expect(f["README.md"]).toContain("com.acme.focus");
    expect(f["README.md"]).toContain("Keep its own data on this computer");
  });

  it("is deterministic: the same draft gives the same bytes", () => {
    expect(scaffoldFiles(draftOf("watch"))).toEqual(scaffoldFiles(draftOf("watch")));
  });

  it("escapes the name in index.html and names the package from it", () => {
    const d = { ...draftOf("focus"), name: 'Fo<cus> "Pro"' };
    expect(scaffoldFiles(d)["index.html"]).toContain("<title>Fo&lt;cus&gt; &quot;Pro&quot;</title>");
    expect(JSON.parse(scaffoldFiles(d)["package.json"]!).name).toBe("@mini-app/fo-cus-pro");
  });

  it("with no view the app is headless: no UI files and a headless Vite config", () => {
    const d = toggleSurface(draftOf("triage"), "main", false);
    const f = scaffoldFiles(d);
    expect(Object.keys(f)).not.toContain("index.html");
    expect(Object.keys(f)).not.toContain("src/main.tsx");
    expect(f["vite.config.ts"]).toContain("headless: true");
    expect((JSON.parse(f["manifest.json"]!).entry)).toEqual({ worker: "worker.js" });
  });

  it("stays inside the size budgets", () => {
    for (const b of BLUEPRINTS) {
      const f = scaffoldFiles(draftOf(b.id));
      expect(totalBytes(f), b.id).toBeLessThan(LIMITS.totalBytes / 8);
      expect(byteLength(f["manifest.json"]!), b.id).toBeLessThan(LIMITS.manifestBytes / 4);
    }
  });

  it("slugifies names for folders and packages", () => {
    expect(slugify("Quick commands")).toBe("quick-commands");
    expect(slugify("  Ünï Côdé!! ")).toBe("uni-code");
    expect(slugify("***")).toBe("my-app");
    expect(slugify("a".repeat(80)).length).toBe(40);
  });

  it("reads the skill name from the front matter", () => {
    expect(skillName("---\nname: weekly-report\ndescription: x\n---\nbody")).toBe("weekly-report");
    expect(skillName("no front matter")).toBe("");
  });

  it("copies every file as one text block", () => {
    const t = bundleText({ "a.txt": "A", "b/c.txt": "C\n" });
    expect(t).toBe("=== a.txt ===\nA\n\n=== b/c.txt ===\nC\n");
  });
});

describe("zip download", () => {
  it("round-trips a folder with every path under a root", () => {
    const files = scaffoldFiles(draftOf("quick"));
    const bytes = zipFiles(files, "quick-commands");
    const back = unzipStored(bytes);
    expect(Object.keys(back)).toEqual(Object.keys(files).map((p) => `quick-commands/${p}`));
    for (const [p, t] of Object.entries(files)) expect(back[`quick-commands/${p}`]).toBe(t);
    expect(zipFiles(files, "x")).toEqual(zipFiles(files, "x"));
  });
  it("matches the standard CRC-32 and handles non-ASCII text", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    const back = unzipStored(zipFiles({ "é/日本.txt": "naïve ✓" }));
    expect(back).toEqual({ "é/日本.txt": "naïve ✓" });
  });
  it("refuses to read back a damaged file", () => {
    const bytes = zipFiles({ "a.txt": "hello" });
    bytes[bytes.indexOf(104)] = 106; // h -> j inside the data
    expect(() => unzipStored(bytes)).toThrow(/checksum/);
  });
});

describe("capability brief", () => {
  it("says what each capability does and how to declare and call it, then the rules", async () => {
    const { capabilityBrief, capabilityBriefText, CAPABILITY_RULES } = await import("../src/core/capabilityBrief");
    const all = capabilityBriefText();
    expect(all).toContain('- net.fetch: HTTP requests made by the host');
    expect(all).toContain('{"id":"net.fetch","hosts":["api.example.com"],"reason":"…"}; ctx.cap("net.fetch","request"');
    expect(all).toContain('- host.fs: Reads and writes files inside the folders an app declared');
    expect(all).toContain('ctx.cap("host.fs","read"|"write"');
    expect(all).toContain("Declare the least that works: one folder, one host, one command");
    expect(all).toContain("`vault`, `host.desktop` or `device.microphone`");
    expect(all).toContain("honest `sideEffect`");
    expect(all).toContain("Put the one or two things people do most in Mini's command bar");
    // One line per capability, and only the ones asked for.
    const some = capabilityBrief(["storage.kv", "not.a.capability"]);
    expect(some.filter((l) => l.startsWith("- storage.kv:"))).toHaveLength(1);
    expect(some.join("\n")).not.toContain("net.fetch:");
    expect(some.slice(-CAPABILITY_RULES.length)).toEqual(CAPABILITY_RULES.map((r) => `- ${r}`));
    expect(capabilityBrief([])[0]).toBe("Rules:");
  });

  it("goes into the exported README for the capabilities the app declares, with where an agent reads the guide", () => {
    const readme = scaffoldFiles(draftOf("watch"))["README.md"]!;
    expect(readme).toContain("## Changing what it can do");
    expect(readme).toContain("- net.fetch: HTTP requests made by the host");
    expect(readme).toContain("platform.guide.v1");
    expect(readme).toContain("mini_capabilities");
    expect(readme).not.toContain("- host.pty:");
  });
});
