// What a team's shared prompts may hold, whose they are, and how "/" names them.
import { describe, expect, it } from "vitest";
import { keepPrompt, removePrompt } from "../src/core/team/jobs";
import { checkPrompt, mayRemove, PROMPT_CHARS, PROMPTS_ROOM, promptsOf, slashPrompts, type TeamPrompt } from "../src/core/team/prompts";
import { slashSuggestions } from "../src/core/skills";
import { type Person, teamRooms } from "./teamRooms";

const id = (c: string) => c.repeat(24);
const AMY = { id: "usr_amy", name: "Amy" }, BEN = { id: "usr_ben", name: "Ben" };
const prompt = (o: Partial<TeamPrompt> = {}): TeamPrompt => ({ v: 1, id: id("a"), by: AMY, at: 5, name: "Weekly update", text: "Write a weekly update.", ...o });
const row = (value: TeamPrompt, by = value.by.id) => ({ id: value.id, value, by }) as never;
const signal = new AbortController().signal;

describe("a shared prompt", () => {
  it("is words and a name, and nothing else", () => {
    expect(checkPrompt(id("a"), prompt())).toBeNull();
    for (const bad of [{ ...prompt(), send: true }, prompt({ name: "" }), prompt({ name: "Two\nlines" }), prompt({ text: "" }), prompt({ text: "a".repeat(PROMPT_CHARS + 1) }), prompt({ text: "turned\u202e round" }), prompt({ at: 0 }), prompt({ id: id("b") }), prompt({ by: { id: "", name: "Amy" } }), null, []])
      expect(checkPrompt(id("a"), bad), JSON.stringify(bad)?.slice(0, 80)).not.toBeNull();
  });

  it("is shown only under the account that wrote it, by name", () => {
    const rows = [row(prompt({ id: id("c"), name: "item 10" })), row(prompt({ id: id("b"), name: "Item 9", by: BEN })), row(prompt({ id: id("d"), name: "Not Amy's" }), "usr_ben")];
    expect(promptsOf(rows).map((p) => p.name)).toEqual(["Item 9", "item 10"]);
  });

  it("is taken down by the one who shared it, or someone who runs the workspace", () => {
    expect(mayRemove(prompt(), "usr_amy", "member")).toBe(true);
    expect(mayRemove(prompt(), "usr_ben", "member")).toBe(false);
    expect(mayRemove(prompt(), undefined, undefined)).toBe(false);
    for (const role of ["owner", "admin", "manager"]) expect(mayRemove(prompt(), "usr_ben", role)).toBe(true);
  });

  it("gets a name of its own after /, and never takes one that is in use", () => {
    const list = slashPrompts([prompt(), prompt({ id: id("b"), name: "Weekly  Update!" }), prompt({ id: id("c"), name: "Compact" }), prompt({ id: id("d"), name: "週報" })], ["compact"]);
    expect(list.map((p) => p.name)).toEqual(["weekly-update", "weekly-update-2", "compact-2", "team-prompt"]);
    expect(list[0]?.description).toBe("Amy: Write a weekly update.");
    expect(slashSuggestions("/week", [], [], 40, list).map((x) => [x.kind, x.name])).toEqual([["team", "weekly-update"], ["team", "weekly-update-2"]]);
    expect(slashSuggestions("/upd", [], [], 40, list).map((x) => x.name)).toEqual(["weekly-update", "weekly-update-2"]);
    const many = slashPrompts(Array.from({ length: 60 }, (_, i) => prompt({ id: String(i).padStart(24, "0"), name: `Idea ${i}` })), []);
    const all = slashSuggestions("/", [], [], 40, many);
    expect(all.filter((x) => x.kind === "team")).toHaveLength(6);
    expect(all.some((x) => x.kind === "command")).toBe(true);
  });
});

describe("keeping a prompt", () => {
  const opened = async (who: Person) => await who.collab.room(PROMPTS_ROOM, { validate: checkPrompt }) as never;

  it("takes no second one of the same name, no secret, and no change by someone else", async () => {
    const team = teamRooms(), amy = await opened(team.person(AMY.id, AMY.name)), ben = await opened(team.person(BEN.id, BEN.name));
    const first = await keepPrompt(amy, AMY, { name: " Weekly update ", text: "Write it.\r\nFive lines." }, signal);
    expect(first).toMatchObject({ name: "Weekly update", text: "Write it.\nFive lines." });
    await expect.poll(() => (ben as { entries(): unknown[] }).entries().length).toBe(1);
    await expect(keepPrompt(ben, BEN, { name: "weekly UPDATE", text: "Mine" }, signal)).rejects.toThrow("already a prompt called “Weekly update”");
    await expect(keepPrompt(ben, BEN, { name: "Mine now", text: "Mine" }, signal, first.id)).rejects.toThrow("Only the person who shared this can change it.");
    await expect(removePrompt(ben, BEN, "member", first.id, signal)).rejects.toThrow("Only the person who shared this can remove it.");
    await expect(keepPrompt(ben, BEN, { name: "Key", text: `Use token: ${"not-a-real-one-".repeat(2)}` }, signal)).rejects.toThrow("password or key");
    await expect(keepPrompt(ben, BEN, { name: "Long", text: "a".repeat(PROMPT_CHARS + 1) }, signal)).rejects.toThrow("too long");
    await keepPrompt(amy, AMY, { name: "Weekly update", text: "Six lines." }, signal, first.id);
    expect(team.held(PROMPTS_ROOM)).toMatchObject([{ value: { text: "Six lines." } }]);
    await expect.poll(() => promptsOf((ben as { entries(): never[] }).entries())[0]?.text).toBe("Six lines.");
    await removePrompt(ben, BEN, "admin", first.id, signal);
    expect(team.held(PROMPTS_ROOM)).toEqual([]);
  });
});
