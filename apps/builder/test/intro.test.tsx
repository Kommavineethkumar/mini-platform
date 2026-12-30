// @vitest-environment happy-dom
// First look (Labs): the note an app shows once to each person the first time they open a new version. The manifest carries it only
// once a note is complete; the checks match the host's (crates/mini-contract validate_intro); drafts keep it and old drafts have none;
// the workshop review shows it as new, changed, unchanged or removed; the editor and its preview write and show plain text.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { revive } from "../src/core/edit";
import { manifestProblems, validateDraft } from "../src/core/validate";
import { addNote, clearIntro, introOf, introProblems, patchNote, removeNote, reviveIntro, setBadge, startIntro, INTRO_LIMITS } from "../src/core/intro";
import { PrivateCatalog, appFromTemplate, diffIntro, freezeDraft, runOnFixture, type Fixture } from "../src/core/workshop";
import { FirstLookEditor, FirstLookPreview } from "../src/ui/FirstLook";
import type { Draft, IntroDraft } from "../src/core/types";

const withIntro = (intro: IntroDraft, d: Draft = draftOf("focus")): Draft => ({ ...d, intro });
const NOTE = { title: "Focus is here", body: "Start a timer from the pane." };
const codes = (d: Draft) => validateDraft(d).map((i) => i.code);

describe("the manifest", () => {
  it("has no intro until a note has a title and a body", () => {
    expect(draftToManifest(draftOf("focus")).intro).toBeUndefined();
    expect(draftToManifest(startIntro(draftOf("focus"))).intro).toBeUndefined();
    expect(draftToManifest(withIntro({ badge: "New", notes: [{ title: "Only a title", body: "" }] })).intro).toBeUndefined();
  });

  it("writes complete notes trimmed, drops blank rows, and keeps a half-written one so the check can name it", () => {
    const d = withIntro({ badge: " New ", notes: [{ title: " Focus is here ", body: "Start a timer from the pane. ", view: "main" }, { title: "", body: "" }, { title: "Half", body: "" }] });
    expect(draftToManifest(d).intro).toEqual({ badge: "New", notes: [{ title: "Focus is here", body: "Start a timer from the pane.", view: "main" }, { title: "Half", body: "" }] });
    expect(introOf(withIntro({ badge: "  ", notes: [NOTE] }))).toEqual({ notes: [NOTE] });
  });
});

describe("the checks", () => {
  it("a complete note is clean", () => {
    expect(codes(withIntro({ badge: "New", notes: [NOTE] })).filter((c) => c.startsWith("intro") || c.startsWith("manifest.intro"))).toEqual([]);
  });

  it("names a missing title or text, a long field, a line break and an unknown view, in plain words, once", () => {
    const issues = validateDraft(withIntro({
      badge: "Brand new here!",
      notes: [{ title: "", body: "Text" }, { title: "x".repeat(INTRO_LIMITS.title + 1), body: "two\nlines" }, { title: "Ok", body: "Ok", view: "nope" }],
    }));
    const intro = issues.filter((i) => i.code.startsWith("intro."));
    expect(intro.map((i) => [i.code, i.path])).toEqual([
      ["intro.badge", "intro.badge"],
      ["intro.title", "intro.notes[0].title"],
      ["intro.title", "intro.notes[1].title"],
      ["intro.body", "intro.notes[1].body"],
      ["intro.view", "intro.notes[2].view"],
    ]);
    expect(intro.every((i) => i.severity === "error")).toBe(true);
    expect(intro[4].message).toContain("“nope”");
    expect(issues.some((i) => i.code.startsWith("manifest.intro"))).toBe(false);
  });

  it("counts characters as the host does", () => {
    expect(introProblems(withIntro({ notes: [{ title: "é".repeat(INTRO_LIMITS.title), body: "😀".repeat(INTRO_LIMITS.body) }] }), ["main"])).toEqual([]);
  });

  it("the contract check matches the host's rules for a manifest from elsewhere", () => {
    const m = { ...draftToManifest(draftOf("focus")) };
    const at = (intro: unknown) => manifestProblems({ ...m, intro }).filter((p) => p.code.startsWith("manifest.intro")).map((p) => p.code);
    expect(at({ notes: [NOTE] })).toEqual([]);
    expect(at({ notes: [] })).toEqual(["manifest.intro-notes"]);
    expect(at({ notes: [NOTE, NOTE, NOTE, NOTE] })).toEqual(["manifest.intro-notes"]);
    expect(at({ badge: "", notes: [NOTE] })).toEqual(["manifest.intro-badge"]);
    expect(at({ notes: [{ title: "a\tb", body: "x" }] })).toEqual(["manifest.intro-title"]);
    expect(at({ notes: [{ title: "a", body: "x".repeat(INTRO_LIMITS.body + 1) }] })).toEqual(["manifest.intro-body"]);
    expect(at({ notes: [{ ...NOTE, view: "nope" }] })).toEqual(["manifest.intro-view"]);
  });
});

describe("editing and keeping", () => {
  it("starts with one note and New, adds up to three, and removing the last note removes the intro", () => {
    let d = startIntro(draftOf("focus"));
    expect(d.intro).toEqual({ badge: "New", notes: [{ title: "", body: "" }] });
    d = addNote(addNote(addNote(d)));
    expect(d.intro!.notes).toHaveLength(3);
    d = patchNote(d, 1, { title: "T", view: "main" });
    expect(d.intro!.notes[1]).toEqual({ title: "T", body: "", view: "main" });
    expect(patchNote(d, 1, { view: undefined }).intro!.notes[1]).toEqual({ title: "T", body: "" });
    expect(setBadge(d, "Beta").intro!.badge).toBe("Beta");
    d = removeNote(removeNote(removeNote(d, 0), 0), 0);
    expect(d.intro).toBeUndefined();
    expect("intro" in clearIntro(startIntro(draftOf("focus")))).toBe(false);
  });

  it("a kept draft keeps its intro; an old draft has none; a damaged one is cleaned", () => {
    const d = withIntro({ badge: "New", notes: [{ ...NOTE, view: "main" }] });
    expect(revive(JSON.parse(JSON.stringify(d)), "focus").intro).toEqual(d.intro);
    const { intro: _none, ...old } = d;
    expect("intro" in revive(JSON.parse(JSON.stringify(old)), "focus")).toBe(false);
    expect(reviveIntro({ badge: 3, notes: [{ title: "a", body: "b" }, { title: 1 }, null, { title: "c", body: "d" }, { title: "e", body: "f" }, { title: "g", body: "h" }] }))
      .toEqual({ notes: [{ title: "a", body: "b" }, { title: "c", body: "d" }, { title: "e", body: "f" }] });
    expect(reviveIntro({ notes: [] })).toBeUndefined();
    expect(reviveIntro("x")).toBeUndefined();
  });
});

describe("the workshop review", () => {
  const TEAM = { asha: "member", ben: "maintainer" } as const;
  const TICKETS: Fixture = { name: "one ticket", steps: [{ action: "triage.score.v1", input: { items: [{ title: "Login loops", impact: 5, effort: 2 }] } }] };
  const app = (version: string, intro?: IntroDraft): Draft => {
    const d = appFromTemplate("triage", { id: "com.support.triage", name: "Support triage", description: "Rank this week's tickets.", publisherId: "support", publisherName: "Support team", version });
    return intro ? { ...d, intro } : d;
  };
  let cat: PrivateCatalog;
  beforeEach(() => { let t = 1_700_000_000_000; cat = new PrivateCatalog("Support", TEAM, () => (t += 1000)); });
  afterEach(() => cat.dispose());
  const submit = async (d: Draft) => cat.submit(await freezeDraft(d, "asha", await runOnFixture(d, TICKETS)));
  const approve = async (d: Draft) => { const s = await submit(d); await cat.decide(s.id, "ben", { decision: "approve", acknowledged: cat.reviewView(s.id, "ben").mustAcknowledge }); };

  it("shows a first note as new, the same note as unchanged, an edited one as changed, and a dropped one as removed", async () => {
    const one = { badge: "New", notes: [{ title: "Triage is here", body: "Rank tickets by impact." }] };
    const first = await submit(app("1.0.0", one));
    expect(cat.reviewView(first.id, "ben").intro).toEqual({ ...one, change: "new" });
    expect(cat.reviewView(first.id, "ben").mustAcknowledge).not.toContain("intro");
    await cat.decide(first.id, "ben", { decision: "approve", acknowledged: cat.reviewView(first.id, "ben").mustAcknowledge });

    const same = await submit(app("1.0.1", one));
    expect(cat.reviewView(same.id, "ben").intro?.change).toBe("unchanged");
    await cat.decide(same.id, "ben", { decision: "reject", reason: "Not this week." });

    const edited = await submit(app("1.0.2", { ...one, notes: [{ title: "Triage is here", body: "Rank tickets, then save the top ones." }] }));
    expect(cat.reviewView(edited.id, "ben").intro).toMatchObject({ change: "changed", notes: [{ body: "Rank tickets, then save the top ones." }] });
    await cat.decide(edited.id, "ben", { decision: "reject", reason: "Not this week." });

    const dropped = await submit(app("1.0.3"));
    expect(cat.reviewView(dropped.id, "ben").intro).toEqual({ ...one, change: "removed" });
  });

  it("an app that never had a note shows none", async () => {
    await approve(app("1.0.0"));
    const next = await submit(app("1.1.0"));
    expect(cat.reviewView(next.id, "ben").intro).toBeUndefined();
  });

  it("reads a package's note defensively", () => {
    expect(diffIntro({ notes: [{ title: 1, body: "x" }] }, undefined)).toBeUndefined();
    expect(diffIntro({ badge: 2, notes: [{ title: "a", body: "b", view: 3 }] }, null)).toEqual({ notes: [{ title: "a", body: "b" }], change: "new" });
  });
});

describe("the editor and its preview", () => {
  let root: HTMLElement;
  let draft: Draft;
  const set = (d: Draft) => { draft = d; act(() => render(h(FirstLookEditor, { draft, set }), root)); };
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const q = <T extends Element>(s: string) => root.querySelector<T>(s);
  const button = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label);
  const type = (sel: string, value: string) => act(() => { const el = q<HTMLInputElement>(sel)!; el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });

  it("adds a note, previews it as members will see it, and steps through two", () => {
    set(draftOf("focus"));
    act(() => { button("Add a First look note")!.click(); });
    expect(draft.intro).toEqual({ badge: "New", notes: [{ title: "", body: "" }] });
    expect(q(".flk-empty")).not.toBeNull();
    type("#flk-title-0", "Focus is here");
    type("#flk-body-0", "Start a timer\nfrom the pane.");
    expect(draft.intro!.notes[0]).toEqual({ title: "Focus is here", body: "Start a timer from the pane." });
    expect(q(".flk-card .flk-title")?.textContent).toBe("Focus is here");
    expect(q(".flk-card .flk-badge")?.textContent).toBe("New");
    expect(q(".flk-btn")?.textContent).toBe("Got it");
    act(() => { button("Add another note")!.click(); });
    type("#flk-title-1", "Widgets");
    type("#flk-body-1", "Pin the timer to your sidebar.");
    expect(q(".flk-count")?.textContent).toBe("1 of 2");
    act(() => { q<HTMLButtonElement>(".flk-btn")!.click(); });
    expect(q(".flk-card .flk-title")?.textContent).toBe("Widgets");
    expect(q(".flk-btn")?.textContent).toBe("Got it");
    expect(draftToManifest(draft).intro).toEqual({ badge: "New", notes: [{ title: "Focus is here", body: "Start a timer from the pane." }, { title: "Widgets", body: "Pin the timer to your sidebar." }] });
  });

  it("allows the host's Unicode character limits for First look fields without hiding an over-limit edit", () => {
    set(withIntro({ badge: "New", notes: [NOTE] }));
    const fields = [
      ["#flk-badge", INTRO_LIMITS.badge],
      ["#flk-title-0", INTRO_LIMITS.title],
      ["#flk-body-0", INTRO_LIMITS.body],
    ] as const;
    for (const [selector, limit] of fields) {
      const field = q<HTMLInputElement | HTMLTextAreaElement>(selector);
      expect(field).not.toBeNull();
      expect(field?.maxLength).toBeGreaterThanOrEqual("😀".repeat(limit).length);
      type(selector, "😀".repeat(limit));
      expect(field?.value).toBe("😀".repeat(limit));
    }
    expect(draft.intro).toEqual({
      badge: "😀".repeat(INTRO_LIMITS.badge),
      notes: [{ title: "😀".repeat(INTRO_LIMITS.title), body: "😀".repeat(INTRO_LIMITS.body) }],
    });
    expect(q('[aria-label="First look problems"]')).toBeNull();
    expect(q(".flk-title")?.textContent).toBe("😀".repeat(INTRO_LIMITS.title));
    for (const [selector, limit] of fields) type(selector, "x".repeat(limit + 1));
    expect(q('[aria-label="First look problems"]')?.querySelectorAll("li")).toHaveLength(3);
    expect(draft.intro?.notes[0].title).toBe("x".repeat(INTRO_LIMITS.title + 1));
    type("#flk-badge", "New");
    type("#flk-title-0", "Title");
    type("#flk-body-0", "Body");
    expect(q('[aria-label="First look problems"]')).toBeNull();
    expect(q(".flk-title")?.textContent).toBe("Title");
  });

  it("lists problems, stops at three notes, and draws markup as text", () => {
    set(withIntro({ badge: "New", notes: [{ title: "<b>Hi</b>", body: "" }, NOTE, NOTE] }));
    expect(q('[aria-label="First look problems"]')?.textContent).toContain("Note 1 needs a line of text");
    expect(button("Add another note")!.disabled).toBe(true);
    expect(q(".flk-card")?.querySelector("b.flk-title")?.textContent).toBe("Focus is here");
    act(() => { button("Remove First look")!.click(); });
    expect(draft.intro).toBeUndefined();
    render(null, root);
    act(() => render(h(FirstLookPreview, { draft: withIntro({ notes: [{ title: "<img src=x>", body: "<a href='https://x.invalid'>go</a>" }] }) }), root));
    expect(q(".flk-title")?.textContent).toBe("<img src=x>");
    expect(root.querySelector("img, a")).toBeNull();
  });
});
