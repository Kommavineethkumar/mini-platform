import { describe, expect, it } from "vitest";
import {
  centerOf, describeNode, indexSnapshot, outlineOf, parseAutomation, remapRef, reportsUnsupported, scrollDelta, sensitiveField, textOfNodes, waitSeconds,
  WAIT_DEFAULT_SEC, WAIT_MAX_SEC, type SnapNode,
} from "./automation";

const n = (ref: string, role: string, name = "", extra: Partial<SnapNode> = {}): SnapNode => ({ ref, role, name, ...extra });

describe("features.automation", () => {
  it("keeps what the host said and drops what it did not", () => {
    expect(parseAutomation({ snapshot: true, network: "timing", inspect: false, console: "yes", bogus: true })).toEqual({ snapshot: true, network: "timing", inspect: false });
    expect(parseAutomation(undefined)).toBeUndefined();
    expect(parseAutomation([])).toBeUndefined();
    expect(parseAutomation("x")).toBeUndefined();
  });
  it("only an explicit false is unsupported; silence means try", () => {
    expect(reportsUnsupported(undefined, "inspect")).toBe(false);
    expect(reportsUnsupported({}, "inspect")).toBe(false);
    expect(reportsUnsupported({ inspect: true }, "inspect")).toBe(false);
    expect(reportsUnsupported({ inspect: false }, "inspect")).toBe(true);
    expect(reportsUnsupported({ network: false }, "network")).toBe(true);
    expect(reportsUnsupported({ network: "timing" }, "network")).toBe(false);
  });
});

describe("the outline", () => {
  const nodes = [
    n("e1", "main", "", { children: ["e2", "e3", "e9"] }), n("e2", "heading", "Sign in", { level: 1 }),
    n("e3", "form", "", { children: ["e4", "e5"] }), n("e4", "textbox", "Email", { required: true, value: "a@b.c" }), n("e5", "button", "Go", { disabled: true }),
    n("e6", "generic", ""), n("e7", "checkbox", "Remember me", { checked: true }), n("e8", "link", "Help", { href: "https://x.example/help" }),
    n("e9", "text", "  Multi\n line   text "),
  ];
  const o = outlineOf(nodes);
  it("shows named and interactive nodes with their refs and states, and skips empty wrappers", () => {
    expect(o.text).toContain('- heading "Sign in" [ref=e2] [level=1]');
    expect(o.text).toContain('- textbox "Email" [ref=e4] [value="a@b.c"] [required]');
    expect(o.text).toContain('- button "Go" [ref=e5] [disabled]');
    expect(o.text).toContain('- checkbox "Remember me" [ref=e7] [checked]');
    expect(o.text).toContain("[href=https://x.example/help]");
    expect(o.text).not.toContain("e6");
    expect(o.text).toContain('"Multi line text"');
    expect(o).toMatchObject({ total: 9, truncated: false });
  });
  it("indents children under the nearest shown ancestor", () => {
    const lines = o.text.split("\n");
    expect(lines.find((l) => l.includes("e4"))!.startsWith("    - ")).toBe(true);
    expect(lines.find((l) => l.includes("e2"))!.startsWith("  - ")).toBe(true);
  });
  it("stops at whole lines when it is too long, and says so", () => {
    const many = Array.from({ length: 500 }, (_, i) => n(`r${i}`, "button", `Button number ${i}`));
    const cut = outlineOf(many, { maxChars: 1000 });
    expect(cut.truncated).toBe(true);
    expect(cut.text.length).toBeLessThanOrEqual(1000);
    expect(cut.text.split("\n").every((l) => /\[ref=r\d+\]$/.test(l))).toBe(true);
    expect(cut.shown).toBeLessThan(500);
  });
  it("textOfNodes gathers names, values and placeholders", () => {
    expect(textOfNodes([n("a", "button", "Buy"), n("b", "textbox", "", { placeholder: "Search" }), n("c", "x", "")])).toBe("Buy\nSearch");
  });
  it("describeNode is one short phrase", () => {
    expect(describeNode({ role: "button", name: "Sign in" })).toBe("button “Sign in”");
    expect(describeNode({ role: "textbox", name: "", placeholder: "Search" })).toBe("textbox “Search”");
    expect(describeNode({ role: "", name: "" })).toBe("element");
  });
});

describe("re-finding an element after the page changed", () => {
  const old = indexSnapshot({ documentId: "d1", url: "https://a.example/", nodes: [n("e1", "button", "Pay"), n("e2", "button", "Cancel"), n("e3", "button", "Cancel"), n("e4", "generic", "")] });
  it("one match by role and name wins", () => {
    expect(remapRef(old, "e1", [n("z1", "button", "Pay"), n("z2", "link", "Pay")])).toBe("z1");
  });
  it("no match, or an element with nothing to match on, gives null", () => {
    expect(remapRef(old, "e1", [n("z1", "button", "Pay later")])).toBeNull();
    expect(remapRef(old, "e4", [n("z1", "generic", "")])).toBeNull();
    expect(remapRef(old, "nope", [n("z1", "button", "Pay")])).toBeNull();
    expect(remapRef(undefined, "e1", [n("z1", "button", "Pay")])).toBeNull();
  });
  it("look-alikes keep their order only when their number is unchanged", () => {
    expect(remapRef(old, "e3", [n("z1", "button", "Cancel"), n("z2", "button", "Cancel")])).toBe("z2");
    expect(remapRef(old, "e3", [n("z1", "button", "Cancel"), n("z2", "button", "Cancel"), n("z3", "button", "Cancel")])).toBeNull();
  });
});

describe("fields the agent never fills", () => {
  it.each([
    ["Password", "password field"], ["Confirm your passcode", "password field"], ["PIN", "password field"],
    ["Card number", "payment or one-time-code field"], ["CVV", "payment or one-time-code field"], ["Security code", "payment or one-time-code field"],
    ["Expiry date", "payment or one-time-code field"], ["IBAN", "payment or one-time-code field"], ["Verification code", "payment or one-time-code field"],
  ])("%s", (name, why) => expect(sensitiveField({ role: "textbox", name })).toBe(why));
  it.each(["Email", "Search", "Coupon code", "Full name", "Pinterest board", "Street address", "Message"])("%s is fine", (name) => expect(sensitiveField({ role: "textbox", name })).toBeNull());
  it("looks at the placeholder when there is no name; an unknown element is not blocked", () => {
    expect(sensitiveField({ role: "textbox", name: "", placeholder: "Card number" })).not.toBeNull();
    expect(sensitiveField(undefined)).toBeNull();
  });
});

describe("waiting and scrolling", () => {
  it("waitSeconds clamps to 1..120 and defaults to 30", () => {
    expect(waitSeconds(undefined)).toBe(WAIT_DEFAULT_SEC);
    expect(waitSeconds("5")).toBe(WAIT_DEFAULT_SEC);
    expect(waitSeconds(NaN)).toBe(WAIT_DEFAULT_SEC);
    expect(waitSeconds(0)).toBe(1);
    expect(waitSeconds(-9)).toBe(1);
    expect(waitSeconds(7)).toBe(7);
    expect(waitSeconds(9999)).toBe(WAIT_MAX_SEC);
    expect(WAIT_MAX_SEC).toBe(120);
  });
  it("scrollDelta: pages in a direction, explicit pixels first, sane limits", () => {
    expect(scrollDelta({})).toEqual({ x: 0, y: 600 });
    expect(scrollDelta({ direction: "up", pages: 2 })).toEqual({ x: 0, y: -1200 });
    expect(scrollDelta({ direction: "left" })).toEqual({ x: -600, y: 0 });
    expect(scrollDelta({ direction: "right", pages: 0.5 })).toEqual({ x: 300, y: 0 });
    expect(scrollDelta({ direction: "top" }).y).toBeLessThan(-10000);
    expect(scrollDelta({ direction: "bottom" }).y).toBeGreaterThan(10000);
    expect(scrollDelta({ direction: "up", deltaY: 40 })).toEqual({ x: 0, y: 40 });
    expect(scrollDelta({ deltaX: 5 })).toEqual({ x: 5, y: 0 });
    expect(scrollDelta({ deltaY: 1e9 }).y).toBe(20000);
    expect(scrollDelta({ pages: 1e6 }).y).toBe(12000);
  });
  it("centerOf needs a real box", () => {
    expect(centerOf({ x: 10, y: 20, w: 30, h: 40 })).toEqual({ x: 25, y: 40 });
    expect(centerOf({ x: 10, y: 20, w: 0, h: 40 })).toBeUndefined();
    expect(centerOf(undefined)).toBeUndefined();
  });
});
