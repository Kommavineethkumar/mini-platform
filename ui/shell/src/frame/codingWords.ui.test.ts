// @vitest-environment happy-dom
// Someone who codes types their own words. Each phrase has to lead somewhere in Settings search and in the command bar.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { noSettingFor, searchSettings, type SettingsHit } from "../pages/settings/search";
import { CODING_FINDS } from "../state/codingFinds";
import { EDITOR_APP, FILES_APP, LABS, TERMINAL_APP } from "../state/labs";
import { LAB_SETS } from "../state/labSets";
import { rankItems } from "../state/rank";
import { apps, boot } from "../state/store";
import { CODING_COMMANDS, CODING_PALETTE_COMMANDS } from "./codingCommands";
import { labPaletteItems } from "./labsPalette";

const sections = [
  { value: "general", label: "General", icon: "gear" }, { value: "appearance", label: "Appearance", icon: "wand" }, { value: "shortcuts", label: "Shortcuts", icon: "keyboard" },
  { value: "agent", label: "Agent", icon: "agent" }, { value: "models", label: "Models", icon: "agent" }, { value: "privacy", label: "Privacy", icon: "lock" }, { value: "labs", label: "Labs", icon: "wand" },
];
/** What Settings shows for the words: the line that says where it is, or rows of the Labs page. */
const inSettings = (q: string): { say?: string; hits: SettingsHit[] } => noSettingFor(sections, q) ?? { hits: searchSettings(sections, q) };
/** What the command bar lists for them. */
const inBar = (q: string): string[] => [
  ...rankItems(CODING_PALETTE_COMMANDS.filter((c) => c.available()).map((c) => ({ id: c.name, kind: "view" as const, title: c.title, sub: c.sub, keywords: c.keywords })), q).map((i) => i.id),
  ...labPaletteItems(q).map((i) => i.id),
];

beforeEach(() => {
  vi.restoreAllMocks();
  apps.value = [EDITOR_APP, TERMINAL_APP, FILES_APP].map((id) => ({ id, version: "1", manifest: { name: id }, enabled: true }) as never);
  boot.value = { state: "ready" } as never;
});

const TABLE: readonly (readonly [typed: string, id: string])[] = [
  ["run tests", "runandfix"], ["lint", "runandfix"], ["run lint", "runandfix"], ["npm run", "scripts"], ["makefile", "scripts"], ["run a script", "scripts"],
  ["watch mode", "repeatrun"], ["run on save", "runandfix"], ["type errors", "runerrors"], ["next error", "runerrors"], ["failing tests", "afterfail"], ["ask about a failure", "afterfail"], ["git pull", "afterpull"], ["missing settings", "afterpull"], ["it worked before", "afterfail"], ["console.log", "seevalue"], ["print a variable", "seevalue"],
  ["undo commit", "termsay"], ["commit message", "commitfiles"], ["stash", "commitfiles"], ["git push", "commitfiles"], ["discard changes", "commitfiles"], ["git commit", "commitfiles"],
  ["review changes", "gitchanges"], ["git diff", "gitchanges"], ["changed files", "gitchanges"], ["git status", "filesgit"], ["file history", "filesgit"], ["change branch", "branchwork"],
  ["where i stopped in the code", "codeleftoff"], ["go to definition", "findnames"], ["rename symbol", "findnames"], ["code outline", "parts"],
  ["merge conflict", "coding.conflict"], ["stack trace", "coding.place"], ["rerun", "coding.again"], ["localhost", "coding.site"], ["dev server", "coding.site"], ["port in use", "coding.port"], ["run this test", "coding.test"], ["go to test", "coding.tests"], ["unit tests", "coding.tests"], ["test what i changed", "runandfix"],
];

describe("coding, by the words people type", () => {
  it.each(TABLE)("%s", (typed, id) => {
    const { say, hits } = inSettings(typed), find = CODING_FINDS.find((f) => `coding.${f.id}` === id);
    if (find) {
      expect(say).toBe(find.say);
      expect(hits.map((h) => h.row)).toEqual([...find.labs, "labs-set-coding"]);
      expect(hits.at(-1)?.match).toBe("Coding set");
      expect(inBar(typed)).toContain(id);
    } else {
      expect(say).toBeUndefined();
      expect(hits.find((h) => h.value === "labs")?.row).toBe(`lab-${id}`);
      expect(inBar(typed)).toContain(`lab:${id}`);
    }
  });

  it("answers while the words are still being typed, and not in place of a setting", () => {
    expect(inSettings("merge conf").say).toBe(CODING_FINDS[0]?.say);
    expect(inSettings("theme").say).toBeUndefined();
  });

  it("every switch of the Coding set, and every one beside it, is found by its own name", () => {
    for (const id of [...(LAB_SETS.find((s) => s.id === "coding")?.labs ?? []), "openerrors", "localsite", "findnames", "termsay", "cmdlist", "parts", "filechanges"]) {
      const lab = LABS.find((l) => l.id === id);
      expect(inBar(lab?.name ?? "?"), id).toContain(`lab:${id}`);
      expect(inSettings(lab?.name ?? "?").hits.some((h) => h.row === `lab-${id}`), id).toBe(true);
    }
  });

  it("offers nothing of an app that is not here, and each row does something", () => {
    apps.value = [];
    expect(CODING_PALETTE_COMMANDS.filter((c) => c.available())).toEqual([]);
    expect(Object.keys(CODING_COMMANDS)).toEqual(CODING_PALETTE_COMMANDS.map((c) => c.name));
  });
});
