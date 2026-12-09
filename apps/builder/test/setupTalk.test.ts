// Set up by talking (Labs): one question at a time, a card that fills as answers land, edits by hand that count as answers, and a
// draft that is built exactly like an applied "Draft with Agent" plan. The talk never adds a permission.
import { describe, expect, it } from "vitest";
import { blueprint, draftOf } from "../src/core/blueprints";
import { applyPlan, planFromPrompt } from "../src/core/scaffold";
import {
  LABS_SETUP_TALK, answer, answerWhat, draftFrom, edit, hostsFrom, nextStep, permissions, progress, question, rows, setupTalkOn, startTalk, steps, surfacesFrom,
} from "../src/core/setupTalk";

const current = draftOf("focus");
const begin = (what: string) => { const t = startTalk(current); return answerWhat(t, what, planFromPrompt(what)); };

describe("the switch", () => {
  it("is off unless the setting is exactly true", () => {
    expect(LABS_SETUP_TALK).toBe("labsSetupTalk");
    expect(setupTalkOn(undefined)).toBe(false);
    expect(setupTalkOn({})).toBe(false);
    expect(setupTalkOn({ labsSetupTalk: "true" })).toBe(false);
    expect(setupTalkOn({ labsSetupTalk: true })).toBe(true);
  });
});

describe("the conversation", () => {
  it("opens on one question with examples, and an empty card", () => {
    const t = startTalk(current);
    expect(t.lines).toHaveLength(1);
    expect(t.lines[0]!.who).toBe("builder");
    expect(question(t)!.step).toBe("what");
    expect(question(t)!.offers.length).toBeGreaterThan(0);
    expect(rows(t).every((r) => !r.filled)).toBe(true);
    expect(draftFrom(t)).toBeNull();
    expect(permissions(t)).toEqual([]);
  });

  it("asks what, name, where and who for a blueprint that stays offline", () => {
    let t = begin("Track our release checklist on the Dashboard");
    expect(t.plan!.blueprint).toBe("live");
    expect(steps(t)).toEqual(["what", "name", "surfaces", "publisher"]);
    expect(progress(t)).toEqual({ done: 1, of: 4 });
    expect(t.lines.at(-1)!.text).toContain("Live widget app");
    expect(nextStep(t)).toBe("name");

    t = answer(t, "Release board");
    expect(t.plan!.name).toBe("Release board");
    expect(t.plan!.widgetTitles.open).toContain("Release board");
    expect(nextStep(t)).toBe("surfaces");

    t = answer(t, question(t)!.offers.find((o) => o.label.startsWith("Also"))!.value);
    expect(t.plan!.surfaces).toEqual(["main", "widget", "skill"]);

    t = answer(t, "Northwind Labs");
    expect(t.publisherName).toBe("Northwind Labs");
    expect(t.publisherId).toBe("northwind-labs");
    expect(nextStep(t)).toBeNull();
    expect(question(t)).toBeNull();
    expect(progress(t)).toEqual({ done: 4, of: 4 });
    expect(t.lines.at(-1)!.text).toContain("Create app");
    expect(rows(t).every((r) => r.filled)).toBe(true);
    // Each answer is recorded as the person's own line.
    expect(t.lines.filter((l) => l.who === "you").map((l) => l.text)).toEqual([
      "Track our release checklist on the Dashboard", "Release board", "main widget skill", "Northwind Labs",
    ]);
  });

  it("asks which sites only when the blueprint reaches the network, and keeps plain hosts only", () => {
    let t = begin("Check that status.example.com is up every few minutes");
    expect(t.plan!.blueprint).toBe("watch");
    expect(steps(t)).toContain("hosts");
    t = answer(t, t.plan!.name);
    t = answer(t, question(t)!.offers[0]!.value);
    expect(nextStep(t)).toBe("hosts");
    expect(question(t)!.offers[0]!.value).toBe("status.example.com");
    t = answer(t, "https://api.acme.io/health, javascript:alert(1), status.acme.io");
    expect(t.plan!.hosts).toEqual(["api.acme.io", "status.acme.io"]);
    const d = draftFrom(t)!;
    expect(d.capabilities.find((c) => c.id === "net.fetch")!.hosts).toEqual(["api.acme.io", "status.acme.io"]);
  });

  it("ignores an answer when nothing is being asked", () => {
    const t = startTalk(current);
    expect(answer(t, "hello")).toBe(t);
  });
});

describe("the card", () => {
  it("an edit by hand counts as the answer and moves the conversation on", () => {
    let t = begin("Rank this sprint's tickets by impact");
    expect(nextStep(t)).toBe("name");
    t = edit(t, { field: "name", value: "Sprint ranker" });
    expect(t.plan!.name).toBe("Sprint ranker");
    expect(nextStep(t)).toBe("surfaces");
    expect(t.lines.at(-1)!.text).toContain("Where should it show up?");
  });

  it("an edit to a later field fills it without asking again", () => {
    let t = begin("Rank this sprint's tickets by impact");
    const before = t.lines.length;
    t = edit(t, { field: "publisher", value: "Contoso" });
    expect(t.publisherName).toBe("Contoso");
    expect(nextStep(t)).toBe("name");
    expect(t.lines.length).toBe(before);
  });

  it("changing the blueprint takes its surfaces and drops or adds the sites question", () => {
    let t = begin("Check that status.example.com is up");
    expect(steps(t)).toContain("hosts");
    t = edit(t, { field: "blueprint", value: "quick" });
    expect(t.plan!.blueprint).toBe("quick");
    expect(t.plan!.surfaces).toEqual(blueprint("quick").surfaces);
    expect(t.plan!.hosts).toEqual([]);
    expect(steps(t)).not.toContain("hosts");
    expect(rows(t).some((r) => r.field === "hosts")).toBe(false);
    // An unknown blueprint changes nothing.
    expect(edit(t, { field: "blueprint", value: "nope" }).plan!.blueprint).toBe("quick");
  });

  it("keeps a surface the blueprint offers and never one it does not", () => {
    let t = begin("Rank this sprint's tickets by impact");
    t = edit(t, { field: "surfaces", value: ["main", "widget", "bot"] });
    expect(t.plan!.surfaces).toEqual(["main"]);
    t = edit(t, { field: "surfaces", value: [] });
    expect(t.plan!.surfaces).toEqual(["main"]);
    expect(surfacesFrom("as an agent skill and a view", "triage")).toEqual(["main", "skill"]);
  });

  it("does not take Mini's own publisher id", () => {
    let t = begin("A timer");
    for (const name of ["Mini", "dev.mini"]) {
      const u = edit(t, { field: "publisher", value: name });
      expect(u.publisherName).toBe(name);
      expect(u.publisherId).toBe("acme");
    }
    t = startTalk({ publisherId: "mini", publisherName: "Mini" });
    expect(t.publisherId).toBe("acme");
  });
});

describe("the draft", () => {
  it("is the same draft an applied Draft with Agent plan makes, with the talk's publisher", () => {
    let t = begin("Track our release checklist on the Dashboard");
    t = answer(t, "Release board");
    t = answer(t, "Northwind");
    t = answer(t, "Northwind");
    expect(draftFrom(t)).toEqual(applyPlan(t.plan!, { publisherId: "northwind", publisherName: "Northwind" }));
    expect(draftFrom(t)!.id).toBe("com.northwind.releaseboard");
  });

  it("asks for no permission beyond the blueprint's own", () => {
    for (const what of ["Track tasks", "Check that a.example.com is up", "A pomodoro timer", "A bot that hands off to people"]) {
      const t = begin(what);
      const d = draftFrom(t)!;
      const own = blueprint(t.plan!.blueprint).draft.capabilities.map((c) => c.id);
      expect(d.capabilities.map((c) => c.id)).toEqual(own);
      expect(permissions(t)).toEqual(own);
    }
  });

  it("reads hosts as plain domain names, at most eight", () => {
    expect(hostsFrom("a.com b.com c.com d.com e.com f.com g.com h.com i.com")).toHaveLength(8);
    expect(hostsFrom("localhost, http://x, ftp")).toEqual([]);
  });
});
