// End-to-end tests for Builder's seven new headless Agent actions:
// capabilities discovery, project inspection, renaming, Agent setup creation, Add-on creation,
// Theme pack creation, and safe headless app building (including permission-widening refusal).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkManifest } from "@mini/sdk/vite";
import type { WorkerCtx } from "@mini/sdk/worker";
import { describe, expect, it } from "vitest";
import { listSavedThemes } from "../src/core/themeStore";
import worker from "../src/worker";

const MANIFEST_PATH = resolve(import.meta.dirname, "../manifest.json");

function makeCtx(modelReply?: string): { ctx: WorkerCtx; store: Map<string, unknown> } {
  const store = new Map<string, unknown>();
  const ctx: WorkerCtx = {
    actor: { kind: "agent", runId: "r-1", appId: "dev.mini.agent" },
    context: { workspace: "local:default" },
    settings: {},
    log: () => {},
    invoke: (async () => { throw new Error("Unexpected invoke"); }) as WorkerCtx["invoke"],
    cap: (async (capability: string, op: string, rawArgs: unknown = {}) => {
      const args = (rawArgs && typeof rawArgs === "object" ? rawArgs : {}) as Record<string, unknown>;
      if (capability === "storage.kv") {
        const key = String(args.key ?? "");
        if (op === "get") return { value: store.has(key) ? structuredClone(store.get(key)) : null };
        if (op === "set") {
          store.set(key, structuredClone(args.value));
          return {};
        }
        if (op === "compareExchange") {
          const was = args.expected as { present: boolean; value?: unknown };
          if (store.has(key) !== was.present || JSON.stringify(store.get(key)) !== JSON.stringify(was.value)) return { swapped: false };
          store.set(key, structuredClone((args.replacement as { value: unknown }).value));
          return { swapped: true };
        }
        if (op === "getMany") {
          const out: Record<string, unknown> = {};
          for (const k of (args.keys as string[]) ?? []) {
            if (store.has(k)) out[k] = structuredClone(store.get(k));
          }
          return { values: out };
        }
        if (op === "setMany") {
          for (const [k, v] of Object.entries((args.entries as Record<string, unknown>) ?? {})) {
            store.set(k, structuredClone(v));
          }
          return {};
        }
      }
      if (capability === "model") {
        if (op === "models") return { models: modelReply ? [{ id: "test-model", contextWindow: 64_000 }] : [] };
        if (op === "complete") return { text: modelReply ?? "", stopReason: "end_turn" };
      }
      throw new Error(`Unexpected capability call: ${capability}/${op}`);
    }) as WorkerCtx["cap"],
  };
  return { ctx, store };
}

describe("Builder manifest & Agent actions", () => {
  it("keeps its manifest under 64 KB", () => {
    expect(new TextEncoder().encode(readFileSync(MANIFEST_PATH, "utf8")).length).toBeLessThan(64 * 1024);
  });

  it("ships a contract-valid manifest with zero forbidden action names", () => {
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as { actions: { id: string }[] };
    expect(checkManifest(manifest)).toEqual([]);
    const ids = manifest.actions.map((a) => a.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "builder.capabilities.list.v1",
        "builder.app.get.v1",
        "builder.app.rename.v1",
        "builder.setup.create.v1",
        "builder.addon.create.v1",
        "builder.theme.create.v1",
        "builder.app.build.v1",
      ]),
    );
    expect(JSON.stringify(ids)).not.toMatch(/install|publish|approve/);
  });

  it("discovers Builder capabilities, presets, targets, and surfaces", async () => {
    const { ctx } = makeCtx();
    const caps = await worker["builder.capabilities.list.v1"](undefined, ctx);
    expect(caps.kinds.map((k) => k.id)).toEqual(["app", "addon", "agentsetup", "theme", "widget"]);
    expect(caps.setupPresets.some((p) => p.id === "release")).toBe(true);
    expect(caps.addonPresets.some((p) => p.id === "sort-lines")).toBe(true);
    expect(caps.addonTargets.some((t) => t.app === "mini.shell" && t.point === "palette.commands")).toBe(true);
    expect(caps.palettes.length).toBeGreaterThan(0);
    expect(caps.directMiniNote).toContain("direct customisation");
  });

  it("creates, inspects, and renames a custom Agent setup with Canvas Board Kit without an AI model", async () => {
    const { ctx } = makeCtx();
    const created = await worker["builder.setup.create.v1"](
      {
        preset: "release",
        name: "Deploy guard",
        palette: "Blueprint",
        kitName: "Deploy kit",
        stages: [
          { label: "Check diff", about: "Read changes", art: "book" },
          { label: "Run suite", about: "Verify tests", art: "dial" },
          { label: "Sign off", about: "Confirm readiness", art: "check" },
        ],
      },
      ctx,
    );
    expect(created.draftId).toBeTruthy();
    expect(created.name).toBe("Deploy guard");
    expect(created.stages).toEqual(["Check diff", "Run suite", "Sign off"]);
    expect(created.kit).toBe("Deploy kit");

    const inspected = await worker["builder.app.get.v1"]({ app: created.draftId }, ctx);
    expect(inspected.kind).toBe("agentsetup");
    expect(inspected.surfaces).toContain("agentSetup");
    expect(inspected.agentSetup?.stages).toEqual(["Check diff", "Run suite", "Sign off"]);
    expect(inspected.agentSetup?.kit).toBe("Deploy kit");

    const renamed = await worker["builder.app.rename.v1"]({ app: "Deploy guard", name: "Ship check" }, ctx);
    expect(renamed.from).toBe("Deploy guard");
    expect(renamed.name).toBe("Ship check");

    const after = await worker["builder.app.get.v1"]({ app: created.draftId }, ctx);
    expect(after.name).toBe("Ship check");
    expect(after.version).toBe(2);
  });

  it("creates and self-tests an Editor add-on and a Command Bar add-on without an AI model", async () => {
    const { ctx } = makeCtx();
    const editorAddon = await worker["builder.addon.create.v1"](
      {
        preset: "sort-lines",
        name: "Clean sorter",
        runTest: true,
      },
      ctx,
    );
    expect(editorAddon.hostApp).toBe("dev.mini.editor");
    expect(editorAddon.slot).toBe("context-menu");
    expect(editorAddon.testResult?.ok).toBe(true);
    expect(editorAddon.testResult?.text).toBe("apple\napple\nbanana\ncherry\norange");

    const inspected = await worker["builder.app.get.v1"]({ app: editorAddon.draftId }, ctx);
    expect(inspected.kind).toBe("addon");
    expect(inspected.addon?.commands.map((c) => c.id)).toEqual(["sort-lines", "unique-lines"]);

    const customBar = await worker["builder.addon.create.v1"](
      {
        name: "Shout helper",
        target: { app: "mini.shell", point: "palette.commands" },
        commands: [
          {
            id: "shout",
            title: "Convert to uppercase",
            code: 'const t = String(input.text || "hello").toUpperCase(); return { result: t, message: t };',
          },
        ],
        sampleInput: "mini rocks",
        runTest: true,
      },
      ctx,
    );
    expect(customBar.slot).toBe("palette.commands");
    expect(customBar.testResult?.ok).toBe(true);
    expect(customBar.testResult?.message).toBe("MINI ROCKS");
  });

  it("says that a model is missing as something to put right, not as Builder being broken", async () => {
    await expect(worker["builder.theme.create.v1"]({ name: "Forest", description: "calm greens" }, makeCtx().ctx)).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("No AI model") });
  });

  it("creates and contrast-fixes a custom Mini colour theme pack and stores it in themeStore", async () => {
    const { ctx, store } = makeCtx();
    const res = await worker["builder.theme.create.v1"](
      {
        name: "Forest Paper",
        theme: {
          radius: 0.75,
          light: { ground: "#f6f4ee", ink: "#1b241e", accent: "#236b4a" },
          dark: { ground: "#141a16", ink: "#edf2ee", accent: "#5ec492" },
        },
      },
      ctx,
    );
    expect(res.themeId).toBeTruthy();
    expect(res.name).toBe("Forest Paper");
    expect(res.contrastOk).toBe(true);
    expect((res.pack as { kind?: string; theme?: { format?: number } }).kind).toBe("pack");
    expect((res.pack as { kind?: string; theme?: { format?: number } }).theme?.format).toBe(2);

    const saved = await listSavedThemes({
      get: async (k) => store.get(k) ?? null,
      set: async (k, v) => { store.set(k, v); },
    });
    expect(saved).toHaveLength(1);
    expect(saved[0]?.name).toBe("Forest Paper");
  });

  it("headlessly builds a waiting draft when safe, and blocks silently widening permissions", async () => {
    const safeReply = [
      '@@APP {"name":"Tally","description":"Simple counter app.","icon":"check","permissions":["storage.kv"]}',
      "@@END",
      "<!doctype html>",
      '<html lang="en"><head><meta charset="utf-8"><title>Tally</title></head>',
      '<body><main><h1>Tally</h1><button id="b" type="button">0</button></main>',
      '<script>let n=Number(localStorage.getItem("n")||0);const b=document.getElementById("b");b.textContent=String(n);b.addEventListener("click",()=>{n+=1;localStorage.setItem("n",String(n));b.textContent=String(n);});</script>',
      "</body></html>",
      "@@SAY Built Tally.",
    ].join("\n");

    const { ctx } = makeCtx(safeReply);
    const draft = await worker["builder.draft.create.v1"]({ sentence: "A simple tally counter" }, ctx);
    const built = await worker["builder.app.build.v1"]({ app: draft.draftId }, ctx);
    expect(built.built).toBe(true);
    expect(built.version).toBe(1);
    expect(built.summary).toContain("Built Tally");

    const inspected = await worker["builder.app.get.v1"]({ app: draft.draftId }, ctx);
    expect(inspected.kind).toBe("app");
    expect(inspected.version).toBe(1);

    // Now test that widening to an external URL is refused without user approval.
    const externalReply = [
      '@@APP {"name":"Weather","description":"Calls external site.","icon":"globe","permissions":["net.fetch"]}',
      "@@END",
      "<!doctype html>",
      '<html lang="en"><head><meta charset="utf-8"><title>Weather</title></head>',
      '<body><main><h1>Weather</h1><p id="out"></p></main>',
      '<script>if (typeof mini !== "undefined" && mini.fetch) { mini.fetch("https://api.open-meteo.com/v1/forecast").then((r)=>r.text()).then((t)=>{document.getElementById("out").textContent=t;}); }</script>',
      "</body></html>",
      "@@SAY Built Weather.",
    ].join("\n");
    const { ctx: extCtx } = makeCtx(externalReply);
    const extDraft = await worker["builder.draft.create.v1"]({ sentence: "Show weather from open-meteo" }, extCtx);
    const blocked = await worker["builder.app.build.v1"]({ app: extDraft.draftId }, extCtx);
    expect(blocked.built).toBe(false);
    expect(blocked.needsApproval).toBe(true);
    expect(blocked.requested?.length).toBeGreaterThan(0);
  });
});
