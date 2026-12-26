import { describe, expect, it } from "vitest";
import { commit, snapshotSha, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { type KvAll, takeApp } from "../src/core/carry";
import { installPackage } from "../src/core/package";
import { BUILDER_SOURCE_FILE, builderSourceJson, MAX_BUILDER_SOURCE_BYTES, parseBuilderSource } from "../src/core/sourceParcel";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

function memory(): { kept: Map<string, unknown>; kv: KvAll } {
  const kept = new Map<string, unknown>();
  const kv: KvAll = {
    get: async (k) => (kept.has(k) ? structuredClone(kept.get(k)) : null),
    set: async (k, v) => { kept.set(k, structuredClone(v)); },
    setAll: async (entries) => {
      for (const [k, v] of Object.entries(entries)) kept.set(k, structuredClone(v));
    },
  };
  return { kept, kv };
}

async function sampleDraft(html: string): Promise<Draft> {
  const app = await commit(undefined, {
    html,
    header: { name: "Team Standup", description: "Daily check-in", icon: "check", permissions: ["storage.kv"] },
    ask: "Secret prompt that must never appear in builder-source.json",
    say: "Private assistant note",
    status: "done",
    at: 100,
  });
  return withApp(
    { ...draftOf("focus"), projectId: "p-standup", id: "com.acme.standup", version: "1.2.0", name: "Team Standup", description: "Daily check-in" },
    app,
  );
}

describe("builder-source.json in shared .minipkg packages", () => {
  it("bundles clean editable source without runtime wrappers or chat history", async () => {
    const html = `<!doctype html><html><body>
      <h1>Standup</h1>
      <script type="application/json" data-mini-web="feed">{"url":"https://example.com/feed.json","every":"hour"}</script>
      <script>localStorage.setItem("k", "1");</script>
    </body></html>`;
    const d = await sampleDraft(html);
    const files = unzipStored(installPackage(d));

    expect(files[BUILDER_SOURCE_FILE]).toBeDefined();
    // Runtime ui/index.html strips data-mini-web and wraps scripts, while builder-source.json keeps clean source.
    expect(files["ui/index.html"]).not.toContain("data-mini-web");
    expect(files["ui/index.html"]).toContain("__mb.start");

    const parsed = parseBuilderSource(JSON.parse(files[BUILDER_SOURCE_FILE]));
    expect(parsed).toBeDefined();
    expect(parsed?.appId).toBe("com.acme.standup");
    expect(parsed?.appVersion).toBe("1.2.0");
    expect(parsed?.name).toBe("Team Standup");
    expect(parsed?.about).toBe("Daily check-in");
    expect(parsed?.html).toContain("data-mini-web");
    expect(parsed?.html).not.toContain("__mb.start");
    expect(files[BUILDER_SOURCE_FILE]).not.toContain("Secret prompt");
    expect(files[BUILDER_SOURCE_FILE]).not.toContain("Private assistant note");
    expect(parsed?.header.permissions).toContain("storage.kv");
  });

  it("round-trips into takeApp to create an editable draft in another workspace", async () => {
    const html = `<!doctype html><html><body><h1>Sprint Pulse</h1><script>localStorage.setItem("pulse","ok");</script></body></html>`;
    const d = await sampleDraft(html);
    const files = unzipStored(installPackage(d));
    const parsed = parseBuilderSource(JSON.parse(files[BUILDER_SOURCE_FILE]));
    expect(parsed).toBeDefined();
    if (!parsed) return;

    const { kept, kv } = memory();
    const sha = await snapshotSha(parsed.html);
    const taken = await takeApp(kv, {
      from: { workspace: "installed", app: `pkg:${parsed.appId.replace(/[^A-Za-z0-9_-]/g, "_")}`, number: 1, version: sha },
      name: parsed.name,
      about: parsed.about,
      icon: parsed.icon,
      header: parsed.header,
      html: parsed.html,
    }, 200);

    expect(taken.name).toBe("Team Standup");
    expect(taken.number).toBe(1);
    const saved = kept.get(`project:${taken.project}`) as { id: string; app?: { html?: string } };
    expect(saved.id).not.toBe(d.id);
    expect(saved.app?.html).toContain("Sprint Pulse");
  });

  it("omits oversized sources cleanly and rejects malformed payloads", async () => {
    const huge = `<!doctype html><html><body>${"x".repeat(MAX_BUILDER_SOURCE_BYTES + 100)}</body></html>`;
    const d = await sampleDraft("<!doctype html><html><body><h1>Small</h1></body></html>");
    if (!d.app) throw new Error("expected app draft");
    expect(builderSourceJson(d, d.app, huge)).toBeUndefined();

    expect(parseBuilderSource(null)).toBeUndefined();
    expect(parseBuilderSource({ format: "wrong", version: 1 })).toBeUndefined();
    expect(parseBuilderSource({ format: "mini.builder.source", version: 2 })).toBeUndefined();
    expect(parseBuilderSource({ format: "mini.builder.source", version: 1, appId: "../bad", header: { name: "x", description: "", icon: "box", permissions: [] }, html: "<p>hi</p>" })).toBeUndefined();
    expect(parseBuilderSource({ format: "mini.builder.source", version: 1, appId: "com.acme.ok", header: { name: "x", description: "", icon: "box", permissions: [] }, html: "   " })).toBeUndefined();
  });
});
