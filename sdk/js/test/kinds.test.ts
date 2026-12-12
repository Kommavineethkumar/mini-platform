// App kinds (AK1) and packs (AK13): the TypeScript side of crates/mini-contract/src/kinds.rs, and the exported manifest JSON Schema.
// The cases are shared: crates/mini-contract runs the same sdk/js/contract/kinds.cases.json.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APP_KINDS, deriveKind, effectiveKind, engineBlock, kindProblems, PACK_TYPES, type AppKind } from "@mini/types/kinds";
import { satisfies, validRange } from "../src/link";
import { check } from "./jsonSchema";

const repo = (p: string) => new URL(`../../../${p}`, import.meta.url);
const read = (p: string) => JSON.parse(readFileSync(repo(p), "utf8"));
type Case = { name: string; file?: string; manifest?: Record<string, unknown>; kind?: AppKind; error?: string };
const cases = (read("sdk/js/contract/kinds.cases.json") as { cases: Case[] }).cases;
const manifestOf = (c: Case) => (c.file ? read(c.file) : c.manifest!);

describe("kinds: the cases the Rust side is checked against too", () => {
  for (const c of cases) {
    it(c.name, () => {
      const m = manifestOf(c);
      if (c.kind) {
        expect(kindProblems(m, { validRange, satisfies })).toEqual([]);
        const d = deriveKind(m);
        expect("kind" in d && d.kind).toBe(c.kind);
        expect(effectiveKind(m)).toBe(c.kind);
      } else {
        expect(kindProblems(m, { validRange, satisfies })[0]).toBe(c.error);
      }
    });
  }

  it("lists every Mini app, so a new app cannot slip past the fixture", () => {
    const listed = cases.map((c) => c.file);
    for (const d of readdirSync(repo("apps"))) {
      if (existsSync(repo(`apps/${d}/manifest.json`))) expect(listed, `apps/${d}/manifest.json`).toContain(`apps/${d}/manifest.json`);
    }
  });

  it("derives the chromium engine pack as a pack and finds its engine block in either spelling", () => {
    const m = read("apps/browser-chromium/manifest.json");
    expect(effectiveKind(m)).toBe("pack");
    expect(engineBlock(m)).toBeDefined();
    expect(engineBlock({ pack: { type: "engine", engine: { family: "chromium" } } })).toEqual({ family: "chromium" });
    expect(engineBlock({ views: [] })).toBeUndefined();
  });

  it("names the kinds and pack types the host knows", () => {
    expect([...APP_KINDS]).toEqual(["app", "plugin", "service", "pack", "extension"]);
    expect([...PACK_TYPES]).toEqual(["engine", "language", "theme", "skills"]);
  });

  it("reads a manifest from an old host (no new fields) as an app or service, never an error", () => {
    expect(effectiveKind({ entry: { ui: "ui/index.html" }, views: [{ id: "m", slots: ["pane"] }] })).toBe("app");
    expect(effectiveKind({})).toBe("app"); // does not derive: listings fall back to app
  });
});

describe("manifest.schema.json: what editors validate against", () => {
  const schema = read("sdk/types/manifest.schema.json");
  const good = cases.filter((c) => c.kind);

  it("accepts every manifest in the kinds fixture", () => {
    for (const c of good) expect(check(schema, manifestOf(c)), c.name).toEqual([]);
  });

  it("underlines the mistakes it can see", () => {
    const base = read("apps/notes/manifest.json");
    const bad = (patch: Record<string, unknown>) => check(schema, { ...base, ...patch });
    expect(bad({ id: "Notes" }).join()).toMatch(/\$\.id/);
    expect(bad({ version: "1.0" }).join()).toMatch(/\$\.version/);
    expect(bad({ kind: "widget" }).join()).toMatch(/\$\.kind/);
    expect(bad({ views: [{ id: "m", title: "M", slots: ["sidebar"] }] }).join()).toMatch(/slots/);
    expect(bad({ capabilities: [{ id: "root.access" }] }).join()).toMatch(/capabilities/);
    expect(bad({ actions: [{ id: "notes.create", title: "x", sideEffect: "local", handler: "worker" }] }).join()).toMatch(/actions/);
    expect(bad({ pack: { type: "language" } }).join()).toMatch(/languagePack/);
    expect(bad({ pack: { type: "theme", theme: {} }, entry: { worker: "worker.js" } }).length).toBeGreaterThan(0);
    expect(bad({ extends: [{ app: "dev.mini.editor", point: "Keymap", range: "^1.0.0" }] }).join()).toMatch(/point/);
    expect(check(schema, { ...base, futureField: { a: 1 } })).toEqual([]); // unknown fields are not errors: old hosts ignore them
  });

  it("accepts every Mini app", () => {
    for (const d of readdirSync(repo("apps"))) {
      if (existsSync(repo(`apps/${d}/manifest.json`))) expect(check(schema, read(`apps/${d}/manifest.json`)), d).toEqual([]);
    }
  });
});
