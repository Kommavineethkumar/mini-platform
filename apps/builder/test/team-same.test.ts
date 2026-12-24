// Two people about to make the same app: what counts as "like it", and which one is named.
import { describe, expect, it } from "vitest";
import type { TeamApp } from "../src/core/teamApps";
import type { TeamAsk } from "../src/core/teamAsks";
import { alike, sameAs, telling } from "../src/core/teamSame";

const app = (name: string, about = "", more: Partial<TeamApp> = {}): TeamApp => ({ key: `app~${name}~ub`, name, about, by: "Ben", mine: false, at: 1, number: 1, version: "v", question: "", ...more });
const ask = (text: string, more: Partial<TeamAsk> = {}): TeamAsk => ({ id: `ask~${text.length}~ua`, text, by: "Asha", mine: false, at: 1, wants: [], wanted: false, makers: [], ...more });
const named = (s: ReturnType<typeof sameAs>) => (s ? ("app" in s ? s.app.name : s.ask.text) : undefined);

describe("an app like the one being described", () => {
  it("goes by the words that say what an app is about", () => {
    expect([...telling("Make an app that lists who has which Keys")]).toEqual(["key"]);
    expect([...telling("Track the entries of a race, by class")]).toEqual(["entry", "race", "class"]);
    expect([...telling("Une liste des clés")]).toContain("cle");
    expect(telling("").size).toBe(0);
  });
  it("needs more than one word in common, unless that is all they say", () => {
    const t = telling;
    expect(alike(t("which key"), t("Keys"))).toBe(1);
    expect(alike(t("key performance chart by region"), t("Keys"))).toBe(0);
    expect(alike(t("water the office plants on a rota"), t("Office plant rota"))).toBeGreaterThan(0.5);
    expect(alike(t("office lunch orders with prices and a total"), t("Office plant rota"))).toBe(0);
  });
  it("names a teammate's app first, then what was asked for, never one's own or a suggested version", () => {
    const words = "an app for lending out meeting room keys";
    expect(named(sameAs(words, [app("Meeting room keys")], [ask("Meeting room keys, please")]))).toBe("Meeting room keys");
    expect(named(sameAs(words, [app("Meeting room keys", "", { mine: true }), app("Meeting room keys", "", { of: { app: "x", number: 1, version: "v" } as TeamApp["of"] })], [ask("Meeting room keys, please")]))).toBe("Meeting room keys, please");
    expect(sameAs(words, [], [ask("Meeting room keys", { mine: true }), ask("Meeting room keys", { makers: [{ by: "You", mine: true }] })])).toBeUndefined();
    expect(sameAs(words, [app("Lunch"), app("Holiday calendar")], [])).toBeUndefined();
    expect(sameAs("", [app("Lunch")], [])).toBeUndefined();
  });
  it("knows an app by what it was made for, and names the next best once one was dismissed", () => {
    const keys = app("Janitor"), asked = ask("Who lends out the meeting room keys", { makers: [{ by: "Ben", mine: false, app: keys }] }), other = app("Meeting room keys board");
    expect(named(sameAs("lend meeting room keys", [keys], [asked]))).toBe("Janitor");
    expect(named(sameAs("lend meeting room keys", [keys, other], [asked], new Set([keys.key])))).toBe("Meeting room keys board");
    expect(sameAs("lend meeting room keys", [keys], [asked], new Set([keys.key]))).toBeUndefined();
  });
});
