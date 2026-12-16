// Prompt 33: a person can predict where a link opens and where site state is kept.
import { describe, expect, it } from "vitest";
import {
  clearPlan, historyFor, identityOf, labelOf, linkOfIntent, newProfile, pickerChoices, pickerKey, planLink, profileField, profileNameOf, projectKey, readProfiles,
  restorePlan, storeOf, switchDefault, validKey, PERSONAL, type ProjectProfile,
} from "./identity";
import { tabsReducer, emptyTabs } from "./tabs";
import { closedEntry, readClosed } from "./closed";
import { recordVisit } from "./history";
import { fromHost, toHostBody } from "./hostHistory";
import { toolbarItems, toolbarState } from "./toolbar";
import { parseToolbarState } from "@mini/types/toolbar";

const acme: ProjectProfile = { key: "prj-acme", projectId: "prj_acme", name: "Acme launch", orgName: "Acme", createdAt: 1 };
const beta: ProjectProfile = { key: "prj-beta", projectId: "prj_beta", name: "Beta", createdAt: 2 };
const both = [acme, beta];
const tab = (extra: Record<string, unknown> = {}) => ({ id: "t1", private: false, agent: false, ...extra }) as { id: string; private: boolean; agent: boolean; profile?: string };

describe("identities and stores", () => {
  it("every tab has exactly one identity, and private or agent tabs are never in a project", () => {
    expect(identityOf(tab())).toEqual(PERSONAL);
    expect(identityOf(tab({ profile: "project-prj-acme" }))).toEqual({ kind: "project", key: "prj-acme" });
    expect(identityOf(tab({ private: true, profile: "project-prj-acme" }))).toEqual({ kind: "private" });
    expect(identityOf(tab({ agent: true, profile: "project-prj-acme" }))).toEqual({ kind: "agent" });
    // a damaged field is the personal profile, never a guess at a project
    expect(identityOf(tab({ profile: "project-../x" }))).toEqual(PERSONAL);
    expect(storeOf({ kind: "project", key: "prj-acme" })).toBe("project-prj-acme");
    expect(storeOf(PERSONAL)).toBe("personal");
  });

  it("project keys are folder-safe, stable, at most 32 characters, and the same for the same project everywhere", () => {
    expect(projectKey("prj_Acme Launch!")).toMatch(/^prj-acme-launch-[a-z0-9]+$/);
    expect(projectKey("prj_Acme Launch!")).toBe(projectKey("prj_Acme Launch!"));
    expect(validKey(projectKey("___")!)).toBe(true);
    expect(projectKey("")).toBeNull();
    // ids that read alike never share a store, even when no list knows about the other (profiles are kept per workspace)
    expect(projectKey("prj_a")).not.toBe(projectKey("prj-a"));
    expect(projectKey("prj_a")).not.toBe(projectKey("PRJ_A"));
    const long = projectKey("p".repeat(40) + "_x")!;
    expect(long.length).toBeLessThanOrEqual(32);
    expect(validKey(long)).toBe(true);
    expect(validKey("-a")).toBe(false);
    expect(validKey("a-")).toBe(false);
    expect(validKey("A")).toBe(false);
  });

  it("two projects whose ids make the same key still get two profiles", () => {
    const a = newProfile({ id: "prj_a", name: "A" }, [], 1)!;
    const b = newProfile({ id: "prj-a", name: "A dash" }, [a], 2)!;
    expect(a.key).toBe(projectKey("prj_a"));
    expect(b.key).not.toBe(a.key);
    expect(validKey(b.key)).toBe(true);
    expect(newProfile({ id: "prj_a", name: "again" }, [a, b], 3)).toBeNull();
  });

  it("the chip's words say whose sign-ins a tab uses", () => {
    expect(labelOf(PERSONAL, both).label).toBe("Personal");
    const p = labelOf({ kind: "project", key: "prj-acme" }, both);
    expect(p.label).toBe("Acme launch");
    expect(p.detail).toContain("Acme");
    expect(labelOf({ kind: "project", key: "gone" }, both).missing).toBe(true);
    expect(labelOf({ kind: "private" }, both).detail).toMatch(/nothing is kept/i);
  });
});

describe("where a link opens", () => {
  it("a link for a project opens in that project's profile", () => {
    expect(planLink({ url: "https://site.test/", project: { id: "prj_beta" } }, both)).toMatchObject({ open: { kind: "project", key: "prj-beta" } });
  });

  it("a link for a project with no profile here asks, and never reuses another profile", () => {
    const plan = planLink({ url: "https://site.test/", project: { id: "prj_other", name: "Other" }, opener: { kind: "project", key: "prj-acme" } }, both);
    expect(plan).toMatchObject({ ask: { projectId: "prj_other", projectName: "Other", reason: "no_profile" } });
    expect("open" in plan).toBe(false);
  });

  it("a project id that only looks like an existing profile's key is not that profile", () => {
    // "prj-acme" makes the key "prj-acme" too, but it is not the project "prj_acme"
    expect(planLink({ url: "https://site.test/", project: { id: "prj-acme" } }, both)).toMatchObject({ ask: { reason: "no_profile" } });
  });

  it("where project profiles cannot be kept apart, a project link asks instead of opening personal", () => {
    expect(planLink({ url: "https://site.test/", project: { id: "prj_acme" } }, both, false)).toMatchObject({ ask: { reason: "unsupported" } });
  });

  it("links from a page keep the page's identity; links from other apps open in Personal", () => {
    expect(planLink({ url: "https://x.test/", opener: { kind: "project", key: "prj-acme" } }, both)).toMatchObject({ open: { kind: "project", key: "prj-acme" } });
    expect(planLink({ url: "https://x.test/", opener: { kind: "private" } }, both)).toMatchObject({ open: { kind: "private" } });
    expect(planLink({ url: "https://x.test/" }, both)).toMatchObject({ open: PERSONAL });
  });

  it("open.url data may name the project as an object or an id", () => {
    expect(linkOfIntent({ url: "u", project: { id: "prj_acme", name: "Acme" } }, "u")).toEqual({ url: "u", project: { id: "prj_acme", name: "Acme" } });
    expect(linkOfIntent({ project: "prj_acme" }, "u")).toEqual({ url: "u", project: { id: "prj_acme" } });
    expect(linkOfIntent({ project: 7 }, "u")).toEqual({ url: "u" });
    expect(linkOfIntent(null, "u")).toEqual({ url: "u" });
  });
});

describe("reopening Mini and switching projects", () => {
  it("a tab comes back in its own profile; one whose profile is gone waits", () => {
    expect(restorePlan(tab({ profile: "project-prj-acme" }), both)).toEqual({ open: { kind: "project", key: "prj-acme" } });
    expect(restorePlan(tab({ profile: "project-prj-gone" }), both)).toHaveProperty("hold");
    expect(restorePlan(tab(), [])).toEqual({ open: PERSONAL });
  });

  it("switching the profile for new tabs never moves an open tab", () => {
    const open = [tab({ id: "a" }), tab({ id: "b", profile: "project-prj-acme" }), tab({ id: "c", private: true })];
    const r = switchDefault(open, { kind: "project", key: "prj-beta" });
    expect(r.default).toEqual({ kind: "project", key: "prj-beta" });
    expect(r.others).toEqual(["a", "b"]);
    expect(open[1]!.profile).toBe("project-prj-acme");
  });

  it("the tab list keeps a tab's profile, and private or agent tabs never take one", () => {
    let s = tabsReducer(emptyTabs(), { type: "open", id: "a", url: "https://x.test/", now: 1, profile: "project-prj-acme" });
    s = tabsReducer(s, { type: "open", id: "p", url: "https://x.test/", now: 2, private: true, profile: "project-prj-acme" });
    s = tabsReducer(s, { type: "open", id: "g", url: "https://x.test/", now: 3, agent: true, profile: "project-prj-acme" });
    s = tabsReducer(s, { type: "update", id: "a", patch: { url: "https://y.test/" } });
    expect(s.tabs.map((t) => t.profile)).toEqual(["project-prj-acme", undefined, undefined]);
    // what is stored and read back after reopening is the same tab
    const back = JSON.parse(JSON.stringify(s));
    expect(identityOf(back.tabs[0])).toEqual({ kind: "project", key: "prj-acme" });
  });

  it("a closed tab reopens in the profile it was in", () => {
    const e = closedEntry({ url: "https://x.test/", title: "x", private: false, agent: false, pinned: false, profile: "project-prj-acme" }, [], undefined, 5)!;
    expect(e.profile).toBe("project-prj-acme");
    expect(readClosed([e])[0]!.profile).toBe("project-prj-acme");
    expect(readClosed([{ ...e, profile: "project-../../x" }])[0]!.profile).toBeUndefined();
  });
});

describe("history per profile", () => {
  it("a tab suggests only its own profile's history", () => {
    const list = [{ url: "a", profile: undefined }, { url: "b", profile: "project-prj-acme" }, { url: "c", profile: "project-prj-beta" }];
    expect(historyFor(list, tab()).map((h) => h.url)).toEqual(["a"]);
    expect(historyFor(list, tab({ profile: "project-prj-acme" })).map((h) => h.url)).toEqual(["b"]);
    expect(historyFor(list, tab({ private: true }))).toEqual([]);
    expect(historyFor(list, tab({ agent: true })).map((h) => h.url)).toEqual(["a"]);
    expect(historyFor(list, null).map((h) => h.url)).toEqual(["a"]);
  });

  it("visits in two profiles are two entries, each marked with its profile", () => {
    let list = recordVisit([], { url: "https://site.test/", at: 1 }, { profile: "project-prj-acme" });
    list = recordVisit(list, { url: "https://site.test/", at: 2 });
    expect(list.map((e) => e.profile)).toEqual(["project-prj-acme", undefined]);
  });

  it("the host is told the profile of a person's visit, never of the agent's", () => {
    expect(toHostBody({ url: "u", at: 1, by: "you", profile: "project-prj-acme" })).toMatchObject({ profile: "project-prj-acme" });
    expect(toHostBody({ url: "u", at: 1, by: "agent", profile: "project-prj-acme" })).not.toHaveProperty("profile");
    expect(fromHost({ id: "h", url: "u", title: "", visitedAt: 1, actor: { kind: "person", profile: "project-prj-acme" } }).profile).toBe("project-prj-acme");
  });
});

describe("choosing a profile with the keyboard", () => {
  const n = pickerChoices(both).length;
  it("offers Personal first, then projects by name", () => {
    expect(pickerChoices(both).map(storeOf)).toEqual(["personal", "project-prj-acme", "project-prj-beta"]);
  });
  it("arrows move and wrap, Enter chooses, Escape closes, digits choose directly", () => {
    let s = { index: 0, open: false };
    let r = pickerKey(s, "ArrowDown", n); expect(r.state.open).toBe(true); s = r.state;
    r = pickerKey(s, "ArrowDown", n); s = r.state; expect(s.index).toBe(1);
    r = pickerKey(s, "ArrowUp", n); s = r.state; r = pickerKey(s, "ArrowUp", n); s = r.state; expect(s.index).toBe(n - 1);
    r = pickerKey(s, "Home", n); s = r.state; expect(s.index).toBe(0);
    r = pickerKey(s, "End", n); expect(r.state.index).toBe(n - 1);
    r = pickerKey({ index: 1, open: true }, "Enter", n); expect(r.chose).toBe(1); expect(r.state.open).toBe(false);
    r = pickerKey({ index: 1, open: true }, "Escape", n); expect(r.chose).toBeUndefined(); expect(r.state.open).toBe(false);
    expect(pickerKey({ index: 0, open: true }, "3", n).chose).toBe(2);
    expect(pickerKey({ index: 0, open: true }, "9", n).handled).toBe(false);
    expect(pickerKey({ index: 0, open: true }, "x", n).handled).toBe(false);
  });
});

describe("clearing one profile", () => {
  it("closes only that profile's tabs and names only its store", () => {
    const open = [tab({ id: "a" }), tab({ id: "b", profile: "project-prj-acme" }), tab({ id: "c", profile: "project-prj-beta" }), tab({ id: "d", agent: true })];
    expect(clearPlan("prj-acme", open)).toEqual({ store: "project-prj-acme", closeTabs: ["b"] });
    expect(clearPlan("../personal", open)).toBeNull();
  });

  it("stored profiles are read safely", () => {
    expect(readProfiles([acme, { ...beta, key: "Bad Key" }, acme, null, { key: "ok" }])).toEqual([acme]);
    expect(readProfiles("nope")).toEqual([]);
    expect(profileField(PERSONAL)).toBeUndefined();
  });
});

describe("the shell's band shows the identity too", () => {
  it("the identity is the first item", () => {
    const base = { url: "", title: "", isPrivate: false, agentHeld: false, agentDriving: false, web: false, loading: false, engineName: "WebKit", tabCount: 1, bookmarked: false, reader: "off" as const, zoom: 1, downloadsBusy: 0, downloadsUnseen: 0, closedCount: 0, inspectable: false, standalone: false, canShare: false, walkthroughOn: false, canSnooze: false, snoozed: [], hasPrivateTabs: false, hosted: true, hostedTabs: false };
    const items = toolbarItems({ ...base, identity: labelOf({ kind: "project", key: "prj-acme" }, both) });
    expect(items[0]).toMatchObject({ id: "identity", text: "Acme launch", icon: "folder" });
    expect(toolbarItems(base).some((i) => i.id === "identity")).toBe(false);
    // the shell's parser keeps it, with a long project name too
    const long = labelOf({ kind: "project", key: "prj-long" }, [{ key: "prj-long", projectId: "p", name: "A project with a very long name ".repeat(8), createdAt: 1 }]);
    const parsed = parseToolbarState(JSON.parse(JSON.stringify(toolbarState({ ...base, identity: long }))))!;
    const item = parsed.items.find((i) => i.id === "identity")!;
    expect(item).toBeTruthy();
    expect(item.text!.length).toBeLessThanOrEqual(16);
    expect(item.title.startsWith("Profile: A project")).toBe(true);
  });
});

describe("profileNameOf", () => {
  const acme: ProjectProfile = { key: "acme-1", projectId: "prj_acme", name: "Acme launch", createdAt: 1 };
  const base = { private: false, agent: false };

  it("is the project name for a project tab, null for personal, private and agent tabs, and null when profiles are unknown", () => {
    expect(profileNameOf({ ...base, profile: "project-acme-1" }, [acme])).toBe("Acme launch");
    expect(profileNameOf({ ...base }, [acme])).toBeNull();
    expect(profileNameOf({ ...base, private: true, profile: "project-acme-1" }, [acme])).toBeNull();
    expect(profileNameOf({ ...base, agent: true, profile: "project-acme-1" }, [acme])).toBeNull();
    expect(profileNameOf({ ...base, profile: "project-acme-1" }, null)).toBeNull();
  });

  it("says Missing project profile for a key not in a good list", () => {
    expect(profileNameOf({ ...base, profile: "project-gone-9" }, [acme])).toBe("Missing project profile");
    expect(profileNameOf({ ...base, profile: "project-gone-9" }, [])).toBe("Missing project profile");
  });
});
