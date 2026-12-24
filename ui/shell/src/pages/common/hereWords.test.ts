import { describe, expect, it } from "vitest";
import { examplePath, hereWords } from "./hereWords";

/** A manifest variable as the app writes it. */
const v = (name: string) => `$\{${name}}`;

describe("hereWords", () => {
  it("says this computer off a Mac, and leaves a Mac's words alone", () => {
    expect(hereWords("Open terminal sessions on this Mac", false)).toBe("Open terminal sessions on this computer");
    expect(hereWords("Open terminal sessions on this Mac", true)).toBe("Open terminal sessions on this Mac");
    expect(hereWords("Use this Machine", false)).toBe("Use this Machine");
  });
  it("never shows a manifest variable", () => {
    expect(hereWords(`Read files in ${v("workspace")}`, true)).toBe("Read files in this workspace’s folder");
    expect(hereWords(`Read files in ${v("home")}, ${v("workspace")}`, false)).toBe("Read files in your home folder, this workspace’s folder");
  });
  it("gives an example path in this computer's shape", () => {
    expect(examplePath("a.minipkg", "MacIntel")).toBe("/Users/you/Downloads/a.minipkg");
    expect(examplePath("a.minipkg", "Win32")).toBe("C:\\Users\\you\\Downloads\\a.minipkg");
    expect(examplePath("a.minipkg", "Linux x86_64")).toBe("/home/you/Downloads/a.minipkg");
  });
});
