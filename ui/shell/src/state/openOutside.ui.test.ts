// @vitest-environment happy-dom
// `open.outside` (CONTRACT § 5): the Browser's page that can't be shown inside Mini, in a tab of the browser Mini is shown in.
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseAppMessage } from "./bridgeMsg";
import { openOutside } from "./openOutside";

const from = {};
const parse = (data: unknown) => parseAppMessage({ data, source: from, origin: "null" } as never, from);
const app = (o: { firstParty?: boolean; caps?: string[] } = {}) => ({ firstParty: o.firstParty, manifest: { capabilities: (o.caps ?? ["host.webview"]).map((id) => ({ id })) } }) as never;
const URL_ = "https://bank.example/login?next=%2Fhome#top";

afterEach(() => vi.restoreAllMocks());

describe("the message", () => {
  it("carries one web address, as it was written, and an id", () => {
    expect(parse({ mini: 1, type: "open.outside", id: "a1", url: URL_, target: "_top" })).toEqual({ type: "open.outside", id: "a1", url: URL_ });
  });
  it.each([
    ["no id", { url: URL_ }], ["no address", { id: "a1" }], ["a script", { id: "a1", url: "javascript:alert(1)" }], ["a file", { id: "a1", url: "file:///etc/passwd" }],
    ["one of Mini's own", { id: "a1", url: "mini://open?app=x" }], ["a line break in it", { id: "a1", url: "https://bank.example/\nx" }], ["no site", { id: "a1", url: "https://" }],
    ["too long", { id: "a1", url: `https://bank.example/${"a".repeat(8200)}` }],
  ])("is dropped with %s", (_what, m) => { expect(parse({ mini: 1, type: "open.outside", ...m })).toBeNull(); });
});

describe("opening it", () => {
  it("opens a tab that knows nothing of Mini, right after a press in an app of Mini's own that shows web pages", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    expect(openOutside(app({ firstParty: true }), URL_, true)).toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith(URL_, "_blank", "noopener,noreferrer");
  });
  it("opens nothing without a press, for an app from elsewhere, one that shows no pages, or one the shell does not know", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    expect(openOutside(app({ firstParty: true }), URL_, false)).toBe(false);
    expect(openOutside(app({ firstParty: false }), URL_, true)).toBe(false);
    expect(openOutside(app({ firstParty: true, caps: ["net.fetch"] }), URL_, true)).toBe(false);
    expect(openOutside(undefined, URL_, true)).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });
});
