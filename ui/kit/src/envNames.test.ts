import { describe, expect, it } from "vitest";
import { addedLines, envNames, envRows, missingRows, plainValue } from "./envNames";

describe("the names of a settings file", () => {
  it("reads names and values, with export, quotes, remarks and a key over several lines", () => {
    const text = 'A=1\nexport B = two # why\n# just words\nC="x # y"\nKEY="-----BEGIN-----\nNOT_A_NAME=1\n-----END-----"\nD=\'it\'\nE=\r\n';
    expect(envRows(text)).toEqual([{ name: "A", value: "1" }, { name: "B", value: "two" }, { name: "C", value: "x # y" }, { name: "KEY", value: "-----BEGIN-----\nNOT_A_NAME=1\n-----END-----" }, { name: "D", value: "it" }, { name: "E", value: "" }]);
  });
  it("goes on after a quote that never ends", () => { expect(envRows('A="x\nB=1').map((r) => r.name)).toEqual(["A", "B"]); });
  it("says which are missing; one that was left out on purpose is known", () => {
    expect(missingRows("A=1\nB=2\nC=3\n", envNames("A=secret\n# B=\n")).map((r) => r.name)).toEqual(["C"]);
  });
});

describe("what is added", () => {
  it("takes over a value only when it is plainly not a secret", () => {
    const kept = (name: string, value: string) => plainValue({ name, value });
    expect([kept("PORT", "3000"), kept("LOG_LEVEL", "info"), kept("DEBUG", "false"), kept("API_URL", "http://localhost:4000/api")]).toEqual(["3000", "info", "false", "http://localhost:4000/api"]);
    for (const [name, value] of [["API_KEY", "abc"], ["STRIPE_SECRET", "test"], ["DB_PASSWORD", "postgres"], ["DATABASE_URL", "postgres://me:pw@localhost/db"], ["HOOK", "https://hooks.example.com/T0/B1/x"], ["REGION", "your-region"], ["MODE", "changeme"], ["CODE", "a8Fk29xQ"], ["X", "sk_live_1"], ["CLIENT_ID", "main"]] as const) expect(kept(name, value), name).toBe("");
  });
  it("starts on a line of its own, with the file's line breaks", () => {
    const rows = [{ name: "PORT", value: "3000" }, { name: "API_KEY", value: "x" }];
    expect(addedLines("A=1", rows)).toBe("\nPORT=3000\nAPI_KEY=\n");
    expect(addedLines("A=1\r\n", rows)).toBe("PORT=3000\r\nAPI_KEY=\r\n");
    expect(addedLines("", rows)).toBe("PORT=3000\nAPI_KEY=\n");
  });
});
