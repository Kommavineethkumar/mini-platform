// What agents can do with Mini: the rows come from the shared capability guide, the words are plain, and search finds them.
import { describe, expect, it } from "vitest";
import { CAPABILITY_GUIDE, PLATFORM_APP_ID, type CapabilityGuide } from "@mini/types";
import { ASKS_FIRST, platformAbilities, platformToolsState, platformToolsWords } from "./platformToolsModel";
import { searchSettings } from "./search";

const RAW_ID = /\b[a-z]+\.[a-z]+(\.[a-z0-9]+)*\b|__|\bv1\b|JSON|HTTP/;

describe("platformAbilities", () => {
  it("has one row for every capability the guide reaches through a platform tool, in the guide's order", () => {
    const want = Object.values(CAPABILITY_GUIDE).filter((g) => g.tools.some((t) => t.startsWith("platform."))).map((g) => g.id);
    expect(want.length).toBeGreaterThan(0);
    expect(platformAbilities().map((a) => a.id)).toEqual(want);
  });

  it("says each one in plain words: no action ids, capability ids or technical terms", () => {
    for (const a of platformAbilities()) {
      expect(`${a.title} ${a.sentence}`, a.id).not.toMatch(RAW_ID);
      expect(a.title, a.id).not.toBe(a.id);
      expect(a.title.length, a.id).toBeLessThanOrEqual(40);
      expect(a.sentence.length, a.id).toBeLessThanOrEqual(90);
      expect(a.sentence.endsWith("."), a.id).toBe(true);
    }
  });

  it("every capability shown today has its own plain words, and a new one falls back to the guide's", () => {
    const known = ["storage.kv", "host.git", "host.process", "net.fetch", "model", "notify", "activity.read", "schedule"];
    for (const a of platformAbilities().filter((x) => known.includes(x.id))) expect(a.sentence, a.id).not.toBe(CAPABILITY_GUIDE[a.id as keyof typeof CAPABILITY_GUIDE].does);
    expect(platformAbilities().filter((x) => known.includes(x.id)).length).toBe(known.length);
    const later = { id: "later.thing", title: "Later thing", does: "Does a later thing.", when: "", tools: ["platform.later.v1"], build: "" } as unknown as CapabilityGuide;
    const apps = { id: "apps.only", title: "Apps only", does: "x", when: "", tools: ["notes.search.v1"], build: "" } as unknown as CapabilityGuide;
    expect(platformAbilities({ a: later, b: apps })).toEqual([{ id: "later.thing", title: "Later thing", sentence: "Does a later thing.", exact: "Later thing" }]);
  });
});

describe("platformToolsState and its words", () => {
  it("reads the installed apps", () => {
    expect(platformToolsState([])).toBe("missing");
    expect(platformToolsState([{ id: "dev.mini.notes", enabled: true }])).toBe("missing");
    expect(platformToolsState([{ id: PLATFORM_APP_ID, enabled: true }])).toBe("on");
    expect(platformToolsState([{ id: PLATFORM_APP_ID }])).toBe("on");
    expect(platformToolsState([{ id: PLATFORM_APP_ID, enabled: false }])).toBe("off");
  });

  it("offers a button only when there is something to do, and says Mini asks first", () => {
    expect(platformToolsWords("on").button).toBeUndefined();
    expect(platformToolsWords("missing")).toMatchObject({ title: "Platform tools is not added", button: "Add Platform tools" });
    expect(platformToolsWords("missing").sub).toContain("Agents cannot use Mini's own abilities yet.");
    expect(platformToolsWords("off")).toMatchObject({ title: "Platform tools is switched off", button: "Turn on Platform tools" });
    for (const s of ["off", "missing"] as const) expect(platformToolsWords(s).sub).toContain(ASKS_FIRST);
    for (const s of ["on", "off", "missing"] as const) expect(`${platformToolsWords(s).title} ${platformToolsWords(s).sub}`).not.toMatch(RAW_ID);
  });
});

describe("Settings search", () => {
  const agents = [{ value: "agents", label: "Connected agents", icon: "link" }];
  it("finds the card and its rows", () => {
    expect(searchSettings(agents, "what agents can do")[0]).toMatchObject({ value: "agents", row: "agent-abilities-list" });
    expect(searchSettings(agents, "capabilities")[0]).toMatchObject({ value: "agents", row: "agent-abilities-list" });
    expect(searchSettings(agents, "platform tools")[0]).toMatchObject({ value: "agents", row: "platform-tools" });
    expect(searchSettings(agents, "agent tools")[0]).toMatchObject({ value: "agents" });
  });
});
