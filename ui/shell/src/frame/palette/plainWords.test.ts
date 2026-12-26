import { describe, expect, it } from "vitest";
import { clipName, plainWords, readsAsCode, shortAddress, sizeWords } from "./plainWords";

describe("plain words", () => {
  it("takes the code marks off, and leaves a lone mark alone", () => {
    expect(plainWords("Pass `replaces` when `ok` is false.")).toBe("Pass replaces when ok is false.");
    expect(plainWords("5` wide")).toBe("5` wide");
  });
  it("says how much a copy holds", () => {
    expect(sizeWords("a")).toBe("1 character");
    expect(sizeWords("x".repeat(1204))).toBe("1,204 characters");
    expect(sizeWords("a\nb\n")).toBe("2 lines · 4 characters");
  });
  it("names a copy by what it is", () => {
    expect(clipName("https://example.com/a")).toBe("Copied link");
    expect(clipName("hello@example.com")).toBe("Copied email address");
    expect(clipName(" \n ")).toBe("Copied blank space");
    expect(clipName("see https://example.com")).toBe("Copied text");
  });
  it("tells code from prose", () => {
    expect(readsAsCode("function a() {\n  return 1;\n}")).toBe(true);
    expect(readsAsCode("npm-token")).toBe(true);
    expect(readsAsCode("Meeting notes; bring tea.\n\n- Ship it")).toBe(false);
  });
  it("shortens an address", () => expect(shortAddress("https://example.com/")).toBe("example.com"));
});
