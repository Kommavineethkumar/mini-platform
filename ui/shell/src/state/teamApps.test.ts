// Which apps a team works in that somebody does not have, and the words for them.
import { describe, expect, it } from "vitest";
import { addAllWords, addWords, appsWords, missingApps, usedApps, whyWords, type TeamApp } from "./teamApps";

const NOW = 100 * 864e5, DAY = 864e5;
const u = (app: string, key: string) => ({ app, key, title: `${app} ${key}` });
const by = (id: string, app: string, key: string, days = 1) => ({ ...u(app, key), by: { id }, at: NOW - days * DAY });
const used = (kept: ReturnType<typeof u>[], changed: ReturnType<typeof by>[] = []) => usedApps({ kept, changed, me: "me", now: NOW });

describe("which apps the team works in", () => {
  it("counts what is kept or named in the first steps at once, and what was changed only from the second thing on", () => {
    expect([...used([u("canvas", "a")], [by("ben", "notes", "1"), by("ben", "board", "1"), by("eli", "board", "2")]).keys()].sort()).toEqual(["board", "canvas"]);
  });
  it("takes one thing that two people changed as one thing", () => expect(used([], [by("ben", "notes", "1"), by("eli", "notes", "1")]).size).toBe(0));
  it("leaves out your own changes and those older than a month", () => {
    expect(used([], [by("me", "notes", "1"), by("me", "notes", "2"), by("ben", "board", "1", 31), by("ben", "board", "2", 40)]).size).toBe(0);
  });
  it("puts what is kept first and says each thing once", () => expect(used([u("c", "b")], [by("ben", "c", "a"), by("ben", "c", "b")]).get("c")?.map((x) => x.key)).toEqual(["b", "a"]));
});

describe("which of them can be offered", () => {
  const all = used([u("canvas", "a"), u("board", "a"), u("board", "b"), u("theirs", "a"), u("notes", "a")]);
  const bundled = new Map([["canvas", { name: "Canvas" }], ["board", { name: "Teamboard" }], ["notes", { name: "Notes" }]]);
  it("only those that come with Mini and are not here, the most used first", () => {
    expect(missingApps(all, new Set(["notes"]), bundled).map((a) => a.name)).toEqual(["Teamboard", "Canvas"]);
  });
  it("none before it is known what comes with Mini", () => expect(missingApps(all, new Set(), new Map())).toEqual([]));
});

describe("the words", () => {
  const app = (name: string, ...things: string[]): TeamApp => ({ id: name, name, things });
  const one = [app("Canvas", "Launch plan")], two = [...one, app("Cookbook", "Soup", "Bread")];
  it("name the apps", () => {
    expect(appsWords(one)).toBe("Canvas"); expect(appsWords(two)).toBe("Canvas and Cookbook");
    expect(appsWords([...two, app("Notes", "x")])).toBe("Canvas, Cookbook and Notes");
    expect(appsWords([...two, app("Notes", "x"), app("Voice", "x")])).toBe("Canvas, Cookbook and 2 more");
  });
  it("name what a press does", () => {
    expect(addWords(one)).toBe("Add Canvas"); expect(addWords(two)).toBe("Add 2 apps");
    expect(addAllWords(one)).toBe("Add Canvas, which your team uses"); expect(addAllWords(two)).toBe("Add the 2 apps your team uses");
  });
  it("say what cannot be opened without them", () => {
    expect(whyWords(one)).toBe("“Launch plan” opens in it. It comes with Mini and is not on this computer yet.");
    expect(whyWords([app("Canvas", "a", "b")])).toBe("“a” and 1 more thing open in it. It comes with Mini and is not on this computer yet.");
    expect(whyWords(two)).toBe("“Launch plan” and 2 more things open in them. They come with Mini and are not on this computer yet.");
  });
});
