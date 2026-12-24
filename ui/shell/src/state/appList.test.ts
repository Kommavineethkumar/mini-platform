import { describe, expect, it } from "vitest";
import type { InstalledApp, Scope } from "@mini/types";
import { badgeLabel, dedupeApps, dedupeCatalog, versionsText } from "./appList";
import { uninstallSub } from "../pages/library/logic";
import { ISLAND_ID, VOICE_ISLAND_ID } from "./island";

const tree = { accounts: [{ id: "a", orgs: [{ id: "org1", name: "Acme", workspaces: [] }] }], local: [] } as never;
const app = (id: string, scope: Scope, version = "1.0.0", over: Partial<InstalledApp> = {}): InstalledApp =>
  ({ id, version, scope, enabled: true, required: false, source: "local", sha256: "", installedAt: 0, dir: "", manifest: { name: id, views: [], capabilities: [], publisher: { name: "x" } } as never, ...over });
const personal: Scope = { kind: "user" }, org: Scope = { kind: "org", id: "org1" };

describe("one entry per app id", () => {
  it("merges a row per install scope (older hosts) into one entry with both badges", () => {
    const list = dedupeApps([app("dev.x", personal, "1.2.0"), app("dev.x", org, "1.3.0"), app("dev.y", personal)], tree);
    expect(list.map((e) => e.id)).toEqual(["dev.x", "dev.y"]);
    const x = list[0]!;
    expect(x.installs.map((i) => [i.label, i.version, i.active])).toEqual([["Organisation Acme", "1.3.0", true], ["Personal", "1.2.0", false]]);
    expect(x.app.scope).toEqual(org);
    expect(versionsText(x)).toBe("Organisation Acme 1.3.0 · Personal 1.2.0");
  });
  it("lets a working install run when the more specific one is switched off", () => {
    const [e] = dedupeApps([app("dev.x", org, "1.3.0", { enabled: false }), app("dev.x", personal, "1.1.0")], tree);
    expect(e!.app.scope).toEqual(personal);
    expect(e!.installs.map((i) => [i.label, i.active])).toEqual([["Personal", true], ["Organisation Acme", false]]);
  });
  it("uses the host's installs list for the other scopes", () => {
    const row = app("dev.x", org, "1.3.0", { installs: [{ scope: org, version: "1.3.0", enabled: true, required: true, active: true }, { scope: personal, version: "1.1.0", enabled: false, required: false }] });
    const [e] = dedupeApps([row], tree);
    expect(e!.installs).toHaveLength(2);
    expect(e!.installs[1]).toMatchObject({ label: "Personal", version: "1.1.0", enabled: false, active: false });
  });
  it("keeps a temporarily blocked copy selected without describing the other copy as active", () => {
    const row = {
      ...app("dev.x", org, "1.3.0", {
        enabled: false,
        installs: [{ scope: org, version: "1.3.0", enabled: false, required: false, active: true }, { scope: personal, version: "1.2.0", enabled: true, required: false, active: false }],
      }),
      notices: [{ kind: "host_range", scope: org, keepSlot: true, message: "Update Mini." }],
    };
    const [e] = dedupeApps([row], tree);
    expect(e!.app.scope).toEqual(org);
    expect(e!.installs.map((i) => [i.label, i.enabled, i.active])).toEqual([["Organisation Acme", false, true], ["Personal", true, false]]);
  });
  it("lists a single install once, with no duplicate when the host repeats it", () => {
    const row = app("dev.x", personal, "1.0.0", { installs: [{ scope: personal, version: "1.0.0", enabled: true, required: false }] });
    expect(dedupeApps([row, row], tree)[0]!.installs).toHaveLength(1);
  });
  it("hides the retired Voice Island once Island replaced it, and shows it until then", () => {
    expect(dedupeApps([app(VOICE_ISLAND_ID, personal)]).map((e) => e.id)).toEqual([VOICE_ISLAND_ID]);
    expect(dedupeApps([app(VOICE_ISLAND_ID, personal), app(ISLAND_ID, personal)]).map((e) => e.id)).toEqual([ISLAND_ID]);
  });
  it("labels scopes", () => {
    expect(badgeLabel(personal)).toBe("Personal");
    expect(badgeLabel(org)).toBe("Organisation");
    expect(badgeLabel(org, tree)).toBe("Organisation Acme");
  });
});

describe("uninstalling one scope", () => {
  it("says the other installs stay", () => {
    const a = app("dev.x", org, "1.3.0", { installs: [{ scope: org, version: "1.3.0", enabled: true, required: false }, { scope: personal, version: "1.1.0", enabled: true, required: false }] });
    expect(uninstallSub(a, tree)).toMatch(/Acme only\. Your other install \(Personal\) stays and takes over/);
  });
  it("is plain when it is the only install", () => {
    expect(uninstallSub(app("dev.x", personal), tree)).toBe("This removes it for you, in every workspace.");
  });
});

describe("one catalog entry per package", () => {
  const e = (source: string, version: string, over: Record<string, unknown> = {}) => ({ packageId: "dev.x", version, source, installed: false, updateAvailable: false, availability: "available", ...over });
  it("keeps the newest version and merges the flags", () => {
    const out = dedupeCatalog([e("local", "1.2.0", { installed: true }), e("portal:a", "1.3.0", { updateAvailable: true }), e("portal:b", "1.3.0")]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ source: "portal:a", version: "1.3.0", installed: true, updateAvailable: true });
  });
  it("prefers the organisation's required copy at the same version", () => {
    const out = dedupeCatalog([e("local", "1.0.0"), e("portal:a", "1.0.0", { availability: "required" })]);
    expect(out).toHaveLength(1);
    expect(out[0]!.availability).toBe("required");
  });
  it("keeps different packages apart", () => {
    expect(dedupeCatalog([e("local", "1.0.0"), { ...e("local", "1.0.0"), packageId: "dev.y" }])).toHaveLength(2);
  });
});
