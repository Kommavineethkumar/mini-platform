// The team's own words (`mini.words`, CONTRACT § 5 "The team's words").
import { describe, expect, it, vi } from "vitest";
import { knownWords } from "@mini/types/wordMarks";
import { createMini } from "../src/mini";
import { makeFetch, makeShell, readyMini, tick } from "./harness";

const npi = { id: "w:1", word: "NPI", means: "New product introduction", by: { name: "Asha" } };
const wants = (fromApp: { type?: string }[]) => fromApp.filter((m) => m.type === "words.want").length;

describe("what an app is told", () => {
  it("is the explained words, and nothing else of them", () => {
    expect(knownWords([{ ...npi, asked: { id: "usr_ben", name: "Ben" }, at: 4, seq: 9, via: "Claude" }])).toEqual([{ ...npi, via: "Claude" }]);
    for (const bad of [null, "NPI", { ...npi, means: "" }, { ...npi, means: undefined }, { ...npi, word: 4 }, { word: "NPI", means: "x" }]) expect(knownWords([bad])).toEqual([]);
    for (const bad of [undefined, null, {}, "x"]) expect(knownWords(bad)).toEqual([]);
  });
});

describe("mini.words over the bridge", () => {
  it("asks once, when somebody listens, and hears each change", async () => {
    const { mini, shell } = await readyMini();
    expect(mini.words.list()).toEqual([]);
    expect(wants(shell.fromApp)).toBe(0);
    const one = vi.fn(), two = vi.fn();
    const stop = mini.words.onChange(one);
    mini.words.onChange(two);
    await tick(5);
    expect(wants(shell.fromApp)).toBe(1);
    shell.send({ type: "words", words: [npi] });
    await tick(5);
    expect(one).toHaveBeenLastCalledWith([npi]);
    expect(mini.words.list()).toEqual([npi]);
    stop();
    shell.send({ type: "words", words: [] });
    await tick(5);
    expect(one).toHaveBeenCalledTimes(1);
    expect(two).toHaveBeenLastCalledWith([]);
    mini.words.open("NPI"); mini.words.open(" ");
    await tick(5);
    expect(shell.fromApp.filter((m) => m.type === "words.open").map((m) => m.word)).toEqual(["NPI"]);
  });
  it("asks once the shell is there, for a view that listened before", async () => {
    const shell = makeShell(), { fetch } = makeFetch(() => ({ json: {} }));
    const mini = createMini({ bridge: shell.bridge, fetch });
    mini.words.onChange(() => {});
    await mini.ready();
    await tick(5);
    expect(wants(shell.fromApp)).toBe(1);
  });
});
