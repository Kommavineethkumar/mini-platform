import { describe, expect, it } from "vitest";
import { plainTextOf } from "../src/ui/MessageMenu";

describe("Copy as plain text", () => {
  it("drops Markdown symbols and keeps the words", () => {
    const md = "## Steps\n\n- **Open** the `config` file\n- Read [the guide](https://example.com/g)\n\n> A note\n\n```ts\nconst a = 1;\n```";
    expect(plainTextOf(md)).toBe("Steps\n\n• Open the config file\n• Read the guide (https://example.com/g)\n\nA note\n\nconst a = 1;");
  });
  it("keeps a bare link once and leaves plain text alone", () => {
    expect(plainTextOf("[https://a.dev](https://a.dev)")).toBe("https://a.dev");
    expect(plainTextOf("2 * 3 = 6")).toBe("2 * 3 = 6");
  });
});
