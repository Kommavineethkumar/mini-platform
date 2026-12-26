import { describe, expect, it } from "vitest";
import { packagePathExample, sourceShort, tildePath } from "./pathWords";

describe("paths as Settings shows them", () => {
  it("shortens the usual home folders and leaves other paths whole", () => {
    expect(tildePath("/Users/mia/Library/Application Support/Mini/mcp.json")).toBe("~/Library/Application Support/Mini/mcp.json");
    expect(tildePath("/home/mia/.local/share/mini/mcp.json")).toBe("~/.local/share/mini/mcp.json");
    expect(tildePath("C:\\Users\\mia\\AppData\\mini\\mcp.json")).toBe("~\\AppData\\mini\\mcp.json");
    expect(tildePath("/srv/mini/mcp.json")).toBe("/srv/mini/mcp.json");
    expect(tildePath("/homes/mia/mcp.json")).toBe("/homes/mia/mcp.json");
  });
  it("gives an example path this computer could have", () => {
    expect(packagePathExample("macos")).toContain("/Users/");
    expect(packagePathExample("linux")).toBe("~/builds/notes-1.0.0.minipkg");
    expect(packagePathExample("windows")).toContain("C:\\");
  });
  it("names where an app came from in a word or two", () => {
    expect(["local", "file", "portal:acct_1"].map(sourceShort)).toEqual(["Built in", "Package file", "Organisation"]);
  });
});
