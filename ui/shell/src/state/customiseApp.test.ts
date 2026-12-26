import { describe, expect, it } from "vitest";
import { BUILDER_SOURCE_FORMAT, customisePlaces, parseInstalledSource, sha256Hex, sourceToTakeInput } from "./customiseApp";

const tree = {
  local: [{ id: "local:default", name: "Personal" }],
  accounts: [{
    id: "acc",
    portalUrl: "https://portal.example",
    user: { id: "u1", name: "Asha", email: "asha@example.com" },
    orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "acc/team", name: "Design", role: "member", projects: [] }] }],
  }],
  active: { account: "acc", org: "org_1", workspace: "acc/team" },
} as never;

describe("customiseApp helpers", () => {
  it("validates installed builder-source.json envelopes and rejects malformed inputs", () => {
    const valid = parseInstalledSource({
      format: BUILDER_SOURCE_FORMAT,
      version: 1,
      appId: "com.acme.standup-a1b2c3",
      appVersion: "1.0.0",
      name: "Team Standup",
      about: "Daily check-in",
      header: { name: "Team Standup", description: "Daily check-in", icon: "check", permissions: ["storage.kv"] },
      html: "<!doctype html><html><body><h1>Standup</h1></body></html>",
    });
    expect(valid).not.toBeNull();
    expect(valid?.name).toBe("Team Standup");
    expect(valid?.appId).toBe("com.acme.standup-a1b2c3");

    expect(parseInstalledSource(null)).toBeNull();
    expect(parseInstalledSource({ format: "wrong", version: 1 })).toBeNull();
    expect(parseInstalledSource({ format: BUILDER_SOURCE_FORMAT, version: 2 })).toBeNull();
    expect(parseInstalledSource({ format: BUILDER_SOURCE_FORMAT, version: 1, appId: "../bad", header: {}, html: "<p>hi</p>" })).toBeNull();
    expect(parseInstalledSource({ format: BUILDER_SOURCE_FORMAT, version: 1, appId: "com.acme.ok", header: {}, html: "   " })).toBeNull();
  });

  it("lists both Personal and Team workspaces and falls back to active context", () => {
    const places = customisePlaces(tree);
    expect(places.map((p) => [p.name, p.whose, p.team])).toEqual([
      ["Personal", "Personal", false],
      ["Design", "Acme", true],
    ]);
    expect(customisePlaces(null, { workspace: "local:default" })).toEqual([
      { context: { workspace: "local:default" }, name: "Personal", whose: "Personal", team: false },
    ]);
  });

  it("maps source to valid builder.app.take.v1 input with deterministic SHA-256", async () => {
    const src = parseInstalledSource({
      format: BUILDER_SOURCE_FORMAT,
      version: 1,
      appId: "com.acme.standup-a1b2c3",
      appVersion: "1.0.0",
      name: "Team Standup",
      about: "Daily check-in",
      header: { name: "Team Standup", description: "Daily check-in", icon: "check", permissions: ["storage.kv"] },
      html: "<h1>Standup</h1>",
    });
    expect(src).not.toBeNull();
    if (!src) return;
    const sha = await sha256Hex(src.html);
    expect(sha).toMatch(/^[0-9a-f]{64}$/);
    const input = sourceToTakeInput(src, sha);
    expect(input).toMatchObject({
      from: { workspace: "installed", app: "pkg:com_acme_standup-a1b2c3", number: 1, version: sha },
      name: "Team Standup",
      html: "<h1>Standup</h1>",
    });
  });
});
