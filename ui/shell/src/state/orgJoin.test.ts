// @vitest-environment happy-dom
// Joining an organisation, the model (state/orgJoin.ts): the invite card shows only what the invite carries, the joined and
// template lines, which suggested apps are offered, Skip by default, the sidebar count, and the once-per-workspace memory.
// Plus the publish version line for team kits (state/kitActions.ts, flow ACC-11).
import { describe, expect, it } from "vitest";
import type { CatalogEntry } from "@mini/types";
import {
  appIdName, choiceOf, inviteCard, joinedLine, parseTemplateEvent, readOffered, resultFor, sameWorkspace, sidebarSummary, suggestedApps, templateLine, withOffered,
  type SuggestableEntry,
} from "./orgJoin";
import { kitVersionText, nextKitVersion, type KitSummary } from "./kitActions";

const entry = (packageId: string, name: string, extra: Partial<SuggestableEntry> = {}): SuggestableEntry => ({
  packageId, name, version: "1.0.0", publisher: "Acme", description: `${name} app`, category: "tools", scopeKind: "org",
  availability: "available", installed: false, updateAvailable: false, source: "portal:acct_1", ...extra,
} as CatalogEntry & { suggested?: boolean });
const names: Record<string, string> = { "dev.mini.agent": "Agent", "dev.mini.teamboard": "Team board", "dev.mini.notes": "Notes" };
const nameOf = (id: string) => names[id] ?? id;

describe("invite card (ACC-03)", () => {
  it("shows the portal from the link and leaves out the organisation, role and inviter the link does not carry", () => {
    const c = inviteCard({ portalUrl: "https://acme.mini.host", token: "tok_1234567890abcdef" }, "https://acme.mini.host");
    expect(c?.rows).toEqual([{ label: "Portal", value: "acme.mini.host (from the invite link)" }]);
    expect(c?.rows.map((r) => r.label)).not.toContain("Organisation");
    expect(c?.note).toMatch(/not the organisation, your role or who invited you/);
  });
  it("uses the typed portal address for a bare token, and has no portal row without one", () => {
    expect(inviteCard({ token: "tok_1234567890abcdef" }, "https://portal.test")?.rows).toEqual([{ label: "Portal", value: "portal.test" }]);
    const none = inviteCard({ token: "tok_1234567890abcdef" }, undefined);
    expect(none?.rows).toEqual([]);
    expect(none?.note).toMatch(/Enter the portal address/);
  });
  it("has no card without an invite", () => {
    expect(inviteCard(undefined, "https://portal.test")).toBeUndefined();
  });
});

describe("what joining did (ACC-03, ACC-06)", () => {
  it("names the organisation and the role when Mini knows it", () => {
    expect(joinedLine("Acme", "member")).toBe("You joined Acme as Member.");
    expect(joinedLine("Acme", "wizard")).toBe("You joined Acme.");
    expect(joinedLine(undefined, "member")).toBeUndefined();
  });
  it("reads only the template's catalog event", () => {
    const r = parseTemplateEvent({ type: "catalog.changed", workspace: "acct_1/eng", installed: ["dev.mini.agent"], suggested: [{ packageId: "dev.mini.notes", required: false }] }, 5);
    expect(r).toEqual({ workspace: "acct_1/eng", installed: ["dev.mini.agent"], suggested: ["dev.mini.notes"], at: 5 });
    // The portal's own catalog event has an empty workspace; other shapes are not a template's.
    expect(parseTemplateEvent({ type: "catalog.changed", workspace: "", installed: [], suggested: [] }, 1)).toBeUndefined();
    expect(parseTemplateEvent({ type: "catalog.changed", workspace: "ws" }, 1)).toBeUndefined();
    expect(parseTemplateEvent({ type: "apps.changed", workspace: "ws", installed: [], suggested: [] }, 1)).toBeUndefined();
  });
  it("matches a workspace with or without its account in front", () => {
    expect(sameWorkspace("acct_1/eng", "eng")).toBe(true);
    expect(sameWorkspace("eng", "acct_1/eng")).toBe(true);
    expect(sameWorkspace("acct_1/eng", "acct_1/support")).toBe(false);
    expect(sameWorkspace(undefined, "eng")).toBe(false);
    const r = { workspace: "acct_1/eng", installed: [], suggested: [], at: 1 };
    expect(resultFor({ "acct_1/eng": r }, "eng")).toBe(r);
  });
  it("reports recorded installs and distinguishes silence from a zero-install report", () => {
    const r = { workspace: "w", installed: ["dev.mini.agent", "dev.mini.teamboard"], suggested: [], at: 1 };
    expect(templateLine(r, nameOf, false)).toBe("Your organisation's template installed Agent and Team board.");
    expect(templateLine({ ...r, installed: [] }, nameOf, false)).toBe("The template reported no new app installs.");
    expect(templateLine(undefined, nameOf, true)).toMatch(/Applying/);
    expect(templateLine(undefined, nameOf, false)).toBe("Mini has not received the template's install report.");
  });
});

describe("suggested apps (ACC-04, ACC-06)", () => {
  it("offers the suggested apps not on this computer, once each, by name", () => {
    const cat = [
      entry("dev.mini.terminal", "Terminal", { suggested: true }),
      entry("dev.mini.notes", "Notes", { suggested: true }),
      entry("dev.mini.notes", "Notes", { suggested: true, source: "local" }),
      entry("dev.mini.editor", "Editor", { suggested: true, installed: true }),
      entry("dev.mini.browser", "Browser", { suggested: true }),
      entry("dev.mini.capital", "Capital"),
      entry("dev.mini.reader", "Reader"),
    ];
    const out = suggestedApps(cat, new Set(["dev.mini.browser"]), ["dev.mini.reader"]);
    expect(out.map((e) => e.name)).toEqual(["Notes", "Reader", "Terminal"]);
  });
  it("skips by default", () => {
    expect(choiceOf({}, "dev.mini.notes")).toBe("skip");
    expect(choiceOf({ "dev.mini.notes": "added" }, "dev.mini.notes")).toBe("added");
  });
  it("counts what the sidebar gained: the template's installs and the apps added", () => {
    expect(sidebarSummary(["dev.mini.agent", "dev.mini.teamboard"], ["dev.mini.notes"], nameOf)).toBe("Sidebar updated: 3 apps added (Agent, Team board and Notes).");
    expect(sidebarSummary([], ["dev.mini.notes"], nameOf)).toBe("Sidebar updated: 1 app added (Notes).");
    expect(sidebarSummary(["dev.mini.agent"], ["dev.mini.agent"], nameOf)).toBe("Sidebar updated: 1 app added (Agent).");
    expect(sidebarSummary([], [], nameOf)).toBe("Sidebar: no additions reported.");
  });
  it("remembers which workspaces were offered, the newest last, and survives a bad value", () => {
    expect(readOffered("not json")).toEqual([]);
    expect(readOffered(JSON.stringify(["a", 3, "b"]))).toEqual(["a", "b"]);
    expect(withOffered(["a", "b"], "a")).toEqual(["b", "a"]);
    const many = Array.from({ length: 205 }, (_, i) => `w${i}`);
    expect(withOffered(many, "new")).toHaveLength(200);
  });
});

describe("team kit version (ACC-11)", () => {
  const k = (name: string, version: number): KitSummary => ({ name, version, description: "", bytes: 1, publishedBy: null, publishedAt: 0 });
  it("is one past the latest of the same name, or 1 for a new name", () => {
    expect(nextKitVersion([k("review", 3), k("design", 1)], "review")).toEqual({ version: 4, republish: true });
    expect(nextKitVersion([k("review", 3)], "starter")).toEqual({ version: 1, republish: false });
    expect(nextKitVersion(null, "review")).toBeUndefined();
    expect(nextKitVersion([k("review", 3)], "")).toBeUndefined();
  });
  it("says it is read-only because Portal takes no version, and what it cannot know", () => {
    const re = kitVersionText({ version: 4, republish: true }, false);
    expect(re.value).toBe("Version 4");
    expect(re.note).toMatch(/takes no version from Mini/);
    expect(re.note).toMatch(/keeps version 3/);
    expect(kitVersionText({ version: 1, republish: false }, false).note).toMatch(/retracted continues/);
    expect(kitVersionText(undefined, true).value).toBe("Assigned by Portal");
    expect(kitVersionText(undefined, false).value).toBe("Reading…");
  });
});

it("names an app before its real name is read, never by its id", () => {
  expect(appIdName("dev.mini.teamboard")).toBe("Board");
  expect(appIdName("dev.mini.notes")).toBe("Notes");
  expect(appIdName("dev.acme.time-sheet")).toBe("Time sheet");
});
