// The person's buttons as rows of Mini's command bar: what a row says, what it never says, and that it only ever opens Remote.
import { describe, expect, it } from "vitest";
import { checkLauncherScreen, launcherActionAllowed, launcherProblem, readLauncherScreen, type LauncherItem } from "@mini/types/launcher";
import { readFileSync } from "node:fs";
import worker from "../src/worker";
import { actionStep, buttonOf, openStep, pageOf, type PagesDoc } from "../src/pages/model";
import { askedButton, ownView } from "../src/pages/keys/own";
import { appsFrom, buttonScreen, buttonSearch } from "../src/pages/keys/rows";
import { NOTES, TERMINAL } from "./fixtures";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const step = (id: string, input?: Record<string, unknown>) => actionStep(NOTES, NOTES.actions.find((a) => a.id === id)!, input);
const SAVED = "Milk for the surprise party";
const standup = buttonOf([step("notes.create.v1", { text: SAVED }), openStep(TERMINAL)], { label: "Standup" });
const wipe = buttonOf([step("notes.purge.v1")], { label: "Wipe" });
const gone = buttonOf([{ kind: "action", appId: "dev.x.gone", actionId: "gone.do.v1", title: "Do it", appName: "Gone" }], { label: "Old one" });
const doc: PagesDoc = { pages: [pageOf("Morning", { buttons: [standup, wipe] }), pageOf("Évening", { buttons: [gone] })] };
const listed = NOTES.actions.map((a) => ({ ...a, appId: NOTES.id, appName: NOTES.name }));
const apps = appsFrom(listed);
const items = (a: ReturnType<typeof buttonSearch>): LauncherItem[] => { const { screen, problems } = readLauncherScreen(a); expect(problems).toEqual([]); if (screen?.screen !== "list") throw new Error("no list"); return screen.sections.flatMap((s) => s.items); };
const names = (q: string) => items(buttonSearch(doc, apps, q)).map((i) => i.title);

describe("rows of the command bar", () => {
  it("are declared as the launcher takes them", () => { expect(launcherProblem(manifest)).toBeNull(); expect(checkLauncherScreen(buttonScreen(doc, apps))).toBeNull(); });

  it("finds a button by its name or its page's, also after run, and not by what its steps do", () => {
    expect(names("stand")).toEqual(["Standup"]);
    expect(names("run standup")).toEqual(["Standup"]);
    expect(names("morning")).toEqual(["Standup", "Wipe"]);
    expect(names("evening")).toEqual(["Old one"]);
    expect(names("notes")).toEqual([]);
    expect(names("nothing like it")).toEqual([]);
  });

  it("says in words what it will do", () => {
    const [a, b, c] = items(buttonScreen(doc, apps));
    expect(a.subtitle).toBe("2 steps: Notes, then Terminal");
    expect(b.subtitle).toMatch(/ in Notes · asks first$/);
    expect(b.tags?.[0]).toMatchObject({ text: "Can't be undone", tone: "danger" });
    expect(c.tags?.[0]?.text).toBe("Can't run now");
    // The list of apps did not come: nothing is claimed.
    expect(items(buttonScreen(doc, []))[1].tags).toBeUndefined();
  });

  it("only opens Remote's own view with the button's id, and never runs anything", () => {
    for (const i of [...items(buttonScreen(doc, apps)), ...items(buttonSearch(doc, apps, ""))]) {
      expect(i.actions).toHaveLength(1);
      expect(i.actions![0]).toMatchObject({ do: "open", view: "main", params: { button: i.id } });
      expect(launcherActionAllowed(manifest, i.actions![0])).toBe(true);
    }
    expect(manifest.launcher.commands.every((c: { mode: string }) => c.mode === "screen")).toBe(true);
  });

  it("shows no saved input, takes odd names, and an empty list leads to Remote", () => {
    expect(JSON.stringify([buttonScreen(doc, apps), buttonSearch(doc, apps, "standup")])).not.toContain(SAVED);
    const odd = { pages: [pageOf("P", { buttons: [buttonOf(standup.steps, { label: "a\u202Eb\u2028" })] })] };
    expect(items(buttonScreen(odd, apps))[0].title).toBe("a b");
    expect(buttonScreen({ pages: [] }, [])).toMatchObject({ sections: [], empty: { action: { do: "open", view: "main" } } });
  });

  it("tells only the person, and asks the host only for its storage and its list of actions", async () => {
    const calls: string[] = [];
    const ctx = (kind: string) => ({ actor: { kind }, cap: async (c: string, m: string) => { calls.push(`${c}.${m}`); return c === "storage.kv" ? { value: { v: 1, pages: doc.pages } } : listed; } }) as never;
    const handlers = (worker as unknown as { handlers?: Record<string, unknown> }).handlers ?? (worker as unknown as Record<string, unknown>);
    const run = (id: string, kind: string) => (handlers[id] as (i: unknown, c: unknown) => Promise<ReturnType<typeof buttonSearch>>)({ query: "standup" }, ctx(kind));
    for (const id of ["remote.launcher.search.v1", "remote.launcher.buttons.v1"]) {
      for (const kind of ["agent", "app", "external"]) expect(items(await run(id, kind))).toEqual([]);
      expect(calls).toEqual([]);
      expect(items(await run(id, "user")).length).toBeGreaterThan(0);
      expect(calls.splice(0)).toEqual(["storage.kv.get", "actions.invoke.list"]);
    }
  });
});

describe("the look before it runs", () => {
  it("reads the button that is asked for, and nothing else", () => {
    expect(askedButton({ button: "b_1" })).toBe("b_1");
    expect(askedButton({ button: { id: "b_1" } })).toBe("");
    expect(askedButton({ button: "a b" })).toBe("");
    for (const p of [undefined, null, {}, "b_1", { pairAt: 1 }]) expect(askedButton(p)).toBeNull();
  });
  it("says what is filled in, but not a password", () => {
    const v = ownView(standup, [NOTES, TERMINAL]);
    expect(v.steps[0].values).toEqual([expect.objectContaining({ value: SAVED })]);
    expect(v.steps[1]).toMatchObject({ title: "Open Terminal", effects: ["none"] });
    const secret = "sk-ant-api03-Zx81kQw72LmNp0RtYv93BcDf5GhJ6sKq";
    expect(JSON.stringify(ownView(buttonOf([step("notes.create.v1", { text: secret })]), [NOTES]).steps[0].values)).not.toContain(secret);
    expect(ownView(gone, [NOTES]).problem).toContain("Gone is not in Mini");
  });
});
