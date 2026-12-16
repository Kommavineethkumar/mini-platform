import { describe, expect, it } from "vitest";
import { QUICKLINK_URL_MAX } from "../../state/quicklinks";
import { quicklinkError } from "./Quicklinks";

describe("quicklinkError", () => {
  it("lets an empty row or a good row through", () => {
    expect(quicklinkError({ title: "", url: "" }, [])).toBeUndefined();
    const d = { title: "Docs", url: "https://docs.example.com/?q={query}" };
    expect(quicklinkError(d, [d])).toBeUndefined();
  });
  it("asks for a name, a web address, a shorter address and a name of its own", () => {
    expect(quicklinkError({ title: "", url: "https://x.test" }, [])).toMatch(/name/);
    expect(quicklinkError({ title: "x", url: "javascript:alert(1)" }, [])).toMatch(/https:\/\//);
    expect(quicklinkError({ title: "x", url: `https://x.test/${"a".repeat(QUICKLINK_URL_MAX)}` }, [])).toBe("This address is too long. Use a shorter one.");
    const a = { title: "Docs", url: "https://a.test" }, b = { title: "docs", url: "https://b.test" };
    expect(quicklinkError(a, [a, b])).toBe("Two quicklinks share this name.");
  });
});
