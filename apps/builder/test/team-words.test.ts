import { describe, expect, it } from "vitest";
import { openTeamApps } from "../src/core/teamApps";
import { canReword, MAX_REWORD, readWords, reworded, wordsAsk } from "../src/core/teamWords";
import { fakeTeam } from "./fakeTeam";

const html = '<!doctype html><html><body><h1>Habits</h1><button> Add habit </button><p>Same</p><p>Same</p><script>say("Not here")</script></body></html>';
const header = { name: "Habits", description: "", icon: "check", permissions: [] };

describe("other words for a part of a teammate's app", () => {
  it("reads only two pieces of text that differ and are short enough", () => {
    expect(readWords({ was: " Add  habit", to: "New\nhabit" })).toEqual({ was: "Add habit", to: "New habit" });
    for (const bad of [undefined, "x", {}, { was: "a" }, { was: "a", to: "" }, { was: "a", to: " a " }, { was: 1, to: "b" }, { was: "a", to: "x".repeat(MAX_REWORD + 1) }]) expect(readWords(bad)).toBeUndefined();
  });
  it("changes nothing but those words, where they stand once", () => {
    expect(reworded(html, { was: "Add habit", to: "New <b>habit</b>" })).toBe(html.replace("Add habit", "New &lt;b&gt;habit&lt;/b&gt;"));
    expect(["Habits", "Same", "Not here", "Gone", undefined, "x".repeat(MAX_REWORD + 1)].map((w) => canReword(html, w))).toEqual([true, false, false, false, false, false]);
  });
  it("tells the team, whose comment says exactly what would be put in", async () => {
    const team = fakeTeam(), asha = await openTeamApps(team.person("ua", "Asha")), ben = await openTeamApps(team.person("ub", "Ben"));
    if (!asha || !ben) throw new Error("no team");
    await asha.show({ projectId: "h-1", name: "Habits", about: "", number: 1, page: { header, html } } as never);
    const app = ben.list()[0], part = { label: "Button: Add habit", path: "body > button", words: "Add habit" };
    await ben.sayWords(app, { was: "Add habit", to: "New habit" }, part);
    expect(asha.comments(app.key)[0]).toMatchObject({ text: "Change “Add habit” to “New habit”", words: { was: "Add habit", to: "New habit" }, part: { label: part.label, path: part.path } });
    expect(asha.comments(app.key)[0].part).not.toHaveProperty("words");
    expect(wordsAsk({ was: "a", to: "b" })).toBe("Change “a” to “b”");
    // Someone else's client can write a text that says something else: the words are what is shown.
    const entry = [...team.rooms.values()].flatMap((r) => [...r.entries()]).find(([k]) => k.startsWith("say~"))?.[1] as unknown as { value: { text: string } };
    entry.value.text = "Looks great";
    expect(asha.comments(app.key)[0].text).toBe("Change “Add habit” to “New habit”");
  });
});
