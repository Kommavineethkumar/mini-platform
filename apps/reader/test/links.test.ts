// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import type { PdfAnnotation } from "../src/pdf";
import { FIRST_PAGE, GO_TO_PAGE, LAST_PAGE, MAX_URL, NEXT_PAGE, PREVIOUS_PAGE, linksOf, safeUrl, type LinkTarget, type PageLink } from "../src/view/links";
import { LinkLayer } from "../src/view/LinkLayer";

const BASE = "https://example.com/"; // 20 characters, unchanged by normalising

describe("safeUrl", () => {
  it.each(["javascript:alert(1)", "JavaScript:alert(1)", "  javascript:alert(1)", "java\tscript:alert(1)", "\u0001javascript:alert(1)",
    "data:text/html,x", "file:///etc/passwd", "vbscript:x", "blob:https://a/b", "", "not a url", 42, null, "https://" + "a".repeat(3000)])
    ("rejects %s", (u) => expect(safeUrl(u)).toBeNull());

  it("accepts and normalises http(s)", () => expect(safeUrl("  HTTPS://Example.com/a b ")).toEqual({ kind: "url", url: "https://example.com/a%20b" }));
  it("accepts plain http", () => expect(safeUrl("http://example.com/")).toEqual({ kind: "url", url: "http://example.com/" }));

  it.each(["https://user@example.com/", "https://user:pw@example.com/", "http://user@example.com/", "http://user:pw@example.com/",
    "https://:pw@example.com/", "https://bank.com@evil.example/"])
    ("rejects a URL carrying credentials: %s", (u) => expect(safeUrl(u)).toBeNull());

  it("checks MAX_URL against the normalised string too", () => {
    const raw = BASE + " x".repeat(700);
    expect(raw.length).toBeLessThan(MAX_URL);
    expect(safeUrl(raw)).toBeNull();
  });

  it("checks MAX_URL against the raw string too", () => {
    const raw = " ".repeat(MAX_URL) + BASE;
    expect(safeUrl(raw.trim())).toEqual({ kind: "url", url: BASE });
    expect(safeUrl(raw)).toBeNull();
  });

  it("drops control characters inside the URL rather than encoding them", () =>
    expect(safeUrl("https://example.com/a\u0001b\u007fc")).toEqual({ kind: "url", url: "https://example.com/abc" }));

  it("accepts exactly MAX_URL characters and rejects one more", () => {
    const exact = BASE + "a".repeat(MAX_URL - BASE.length);
    expect(exact).toHaveLength(MAX_URL);
    expect(safeUrl(exact)).toEqual({ kind: "url", url: exact });
    expect(safeUrl(exact + "a")).toBeNull();
  });

  it.each(["//example.com/a", "/a", "a/b", "example.com", "?q=1", "#top"])
    ("rejects a protocol-relative or relative string: %s", (u) => expect(safeUrl(u)).toBeNull());

  it("mailto becomes an address", () => expect(safeUrl("mailto:a@b.co?subject=x")).toEqual({ kind: "mail", address: "a@b.co" }));
  it("accepts a plain mailto", () => expect(safeUrl("mailto:a@b.co")).toEqual({ kind: "mail", address: "a@b.co" }));

  it.each([
    ["a hidden bcc", "mailto:alice@corp.com%3Fbcc%3Dleak@evil.com"],
    ["a right-to-left override", "mailto:%E2%80%AEmoc.live@x"],
    ["a zero-width space", "mailto:a@b%E2%80%8B"],
  ])("rejects a mailto carrying %s", (_, u) => expect(safeUrl(u)).toBeNull());

  it.each(["foo", "@", "%25", "a@", "@b.com", "a@@b.com", "a@b@c.com", "a%26b@host.com", "a%23b@host.com", "a@-b.com", "a@b..com",
    "a@b.com.", `${"a".repeat(65)}@b.com`, "%C3%A9@b.com", "a@b-.com", `a@${"b".repeat(64)}.com`, `a@${"b.".repeat(126)}co`])
    ("rejects the mail address %s", (addr) => expect(safeUrl(`mailto:${addr}`)).toBeNull());

  it.each([
    ["mailto:Alice.Smith+tag@Example.com", "Alice.Smith+tag@Example.com"],
    ["mailto:a@localhost", "a@localhost"],
    ["mailto:a@b.com?subject=x", "a@b.com"],
    ["mailto:a@b.com#x", "a@b.com"],
    [`mailto:${"a".repeat(64)}@b.com`, `${"a".repeat(64)}@b.com`],
    ["mailto:!$'*+-._=^`{|}~@b-c.d0", "!$'*+-._=^`{|}~@b-c.d0"],
  ])("keeps the plain address in %s as written", (u, address) => expect(safeUrl(u)).toEqual({ kind: "mail", address }));

  it("holds the mail limits at their exact edges", () => {
    const labels = `${"b".repeat(63)}.`.repeat(3); // 192 characters
    const mail = (address: string) => safeUrl(`mailto:${address}`);
    expect(mail(`a@${labels}${"c".repeat(61)}`)).toEqual({ kind: "mail", address: `a@${labels}${"c".repeat(61)}` }); // domain 253
    expect(mail(`a@${labels}${"c".repeat(62)}`)).toBeNull(); // domain 254
    expect(mail(`a@${"b".repeat(63)}.com`)).toEqual({ kind: "mail", address: `a@${"b".repeat(63)}.com` }); // label 63
    expect(mail(`a@${"b".repeat(64)}.com`)).toBeNull(); // label 64
    expect(mail(`${"a".repeat(64)}@b.com`)).toEqual({ kind: "mail", address: `${"a".repeat(64)}@b.com` }); // local 64
    expect(mail(`${"a".repeat(65)}@b.com`)).toBeNull(); // local 65
  });

  it("rejects a URL led by a no-break space", () => expect(safeUrl(" https://example.com/")).toBeNull());
  it("keeps a URL with leading and trailing ASCII spaces", () =>
    expect(safeUrl("   https://example.com/   ")).toEqual({ kind: "url", url: "https://example.com/" }));

  it.each(["mailto:", "mailto:?to=a@b.co", "mailto:a@b.co,c@d.co", "mailto:a@b.co%2Cc@d.co", "mailto:a@b.co;c@d.co",
    "mailto:a@b.co%0Abcc:x@y.z", "mailto:a@b.co%0D%0Abcc:x@y.z", "mailto:a%20b@c.co", "mailto:a%ZZ@b.co"])
    ("rejects a mailto that is not one clean address: %s", (u) => expect(safeUrl(u)).toBeNull());

  it("rejects non-string input of every basic type", () => {
    for (const v of [undefined, null, 0, 42, NaN, 1n, true, false, Symbol("x"), {}, [], ["https://example.com/"], () => "https://example.com/",
      { toString: () => "https://example.com/" }]) {
      expect(safeUrl(v)).toBeNull();
    }
  });
});

const link = (o: Partial<PdfAnnotation> & Record<string, unknown>): PdfAnnotation => ({ subtype: "Link", rect: [10, 10, 60, 30], ...o }) as PdfAnnotation;

describe("linksOf", () => {
  it("linksOf keeps only usable links", () => {
    const out = linksOf([
      { subtype: "Link", rect: [10, 10, 60, 30], url: "https://example.com/a" },
      { subtype: "Link", rect: [10, 40, 60, 60], dest: [{ num: 5, gen: 0 }, { name: "XYZ" }, 0, 700, null] },
      { subtype: "Link", rect: [10, 70, 60, 90], action: "NextPage" },
      { subtype: "Link", rect: [10, 100, 60, 120], unsafeUrl: "javascript:alert(1)" },
      { subtype: "Link", rect: [5, 5, 5, 5], unsafeUrl: "https://example.com/zero" },
      { subtype: "Text", rect: [0, 0, 10, 10] }]);
    expect(out.map((l) => l.target.kind)).toEqual(["url", "dest", "action"]);
  });

  it("uses pdf.js's url, never the raw unsafeUrl, when both are present", () => {
    expect(linksOf([link({ url: "https://example.com/u" })])[0]!.target).toEqual({ kind: "url", url: "https://example.com/u" });
    expect(linksOf([link({ unsafeUrl: "https://example.com/unsafe", url: "https://example.com/u" })])[0]!.target)
      .toEqual({ kind: "url", url: "https://example.com/u" });
    expect(linksOf([link({ unsafeUrl: "javascript:alert(1)", url: "https://example.com/u" })])[0]!.target)
      .toEqual({ kind: "url", url: "https://example.com/u" });
  });

  it("keeps the URL pdf.js repaired", () =>
    expect(linksOf([link({ unsafeUrl: "www.example.com", url: "http://www.example.com/" })])[0]!.target)
      .toEqual({ kind: "url", url: "http://www.example.com/" }));

  it("drops a link whose unsafeUrl pdf.js refused, with or without a dest or action", () => {
    expect(linksOf([link({ unsafeUrl: "https://example.com/a" })])).toEqual([]);
    expect(linksOf([link({ unsafeUrl: "javascript:alert(1)", dest: "chapter" })])).toEqual([]);
    expect(linksOf([link({ unsafeUrl: "javascript:alert(1)", action: "NextPage" })])).toEqual([]);
  });

  it("still checks pdf.js's url like any other", () => {
    expect(linksOf([link({ unsafeUrl: "https://ok.example/", url: "javascript:alert(1)" })])).toEqual([]);
    expect(linksOf([link({ url: "https://user:pw@host/" })])).toEqual([]);
  });

  it("drops a Widget even when it carries a url", () =>
    expect(linksOf([{ subtype: "Widget", rect: [10, 10, 60, 30], url: "https://example.com/" }])).toEqual([]));

  it("takes the URL before the action, and the action before the dest", () => {
    expect(linksOf([link({ url: "https://example.com/", action: "NextPage", dest: "d" })])[0]!.target.kind).toBe("url");
    expect(linksOf([link({ action: "PrevPage", dest: "d" })])[0]!.target).toEqual({ kind: "action", action: "prev" });
  });

  it("drops a rejected URL rather than rerouting it to its dest or action", () => {
    expect(linksOf([link({ unsafeUrl: "javascript:alert(1)", dest: "chapter", action: "NextPage" })])).toEqual([]);
    expect(linksOf([link({ url: "data:text/html,x", dest: ["x"] })])).toEqual([]);
  });

  it("maps the four named actions and drops any other", () => {
    const out = linksOf(["NextPage", "PrevPage", "FirstPage", "LastPage"].map((action) => link({ action })));
    expect(out.map((l) => l.target)).toEqual(["next", "prev", "first", "last"].map((action) => ({ kind: "action", action })));
    for (const action of ["Print", "GoBack", "toString", "constructor", "nextpage", ""]) {
      expect(linksOf([link({ action, dest: "chapter" })])).toEqual([]);
    }
  });

  it("counts a dest only when it is a non-empty string or a non-empty array", () => {
    expect(linksOf([link({ dest: "chapter-2" })])[0]!.target).toEqual({ kind: "dest", dest: "chapter-2" });
    for (const dest of ["", [], 5, {}, null, true]) expect(linksOf([link({ dest })])).toEqual([]);
    expect(linksOf([link({})])).toEqual([]);
  });

  it("titles a URL by itself, a mail link by its address and the rest as going to a page", () => {
    const out = linksOf([link({ url: "  HTTPS://Example.com/a b" }), link({ url: "mailto:a@b.co?subject=x" }), link({ dest: "d" }),
      link({ action: "LastPage" })]);
    expect(out.map((l) => l.title)).toEqual(["https://example.com/a%20b", "a@b.co", GO_TO_PAGE, LAST_PAGE]);
    expect(GO_TO_PAGE).toBe("Go to page");
  });

  it.each([["NextPage", "Next page"], ["PrevPage", "Previous page"], ["FirstPage", "First page"], ["LastPage", "Last page"]])
    ("titles the %s action %j", (action, title) => {
      expect(linksOf([link({ action })])[0]!.title).toBe(title);
      expect({ NextPage: NEXT_PAGE, PrevPage: PREVIOUS_PAGE, FirstPage: FIRST_PAGE, LastPage: LAST_PAGE }[action]).toBe(title);
    });

  it("keeps a rect only when its four numbers are finite and it has width and height, with its corners ordered", () => {
    expect(linksOf([link({ dest: "d", rect: [60, 30, 10, 10] })])[0]!.rect).toEqual([10, 10, 60, 30]);
    expect(linksOf([link({ dest: "d", rect: [60, 10, 10, 30] })])[0]!.rect).toEqual([10, 10, 60, 30]);
    for (const rect of [[NaN, 0, 10, 10], [0, 0, Infinity, 10], [0, -Infinity, 10, 10], [0, 0, 0, 10], [0, 0, 10, 0], [0, 0, 10],
      [0, 0, 10, 10, 5], ["0", "0", "10", "10"], null, undefined, "0 0 10 10", { 0: 0, 1: 0, 2: 10, 3: 10, length: 4 }]) {
      expect(linksOf([link({ dest: "d", rect: rect as never })])).toEqual([]);
    }
  });

  it("gives no links, without throwing, for input that is not an array or entries that are not objects", () => {
    for (const v of [null, undefined, 42, "Link", {}, { length: 1, 0: link({ dest: "d" }) }]) {
      expect(linksOf(v as never)).toEqual([]);
    }
    expect(linksOf([null, undefined, 1, "Link", true, [], () => 0] as never)).toEqual([]);
  });
});

describe("LinkLayer", () => {
  const host = document.createElement("div");
  document.body.append(host);
  afterEach(() => { render(null, host); vi.restoreAllMocks(); });

  const links: PageLink[] = [
    { rect: [10, 10, 60, 30], target: { kind: "url", url: "https://example.com/a" }, title: "https://example.com/a" },
    { rect: [10, 40, 60, 60], target: { kind: "dest", dest: "chapter" }, title: GO_TO_PAGE },
  ];
  /** A stand-in for the page's box function: x and y over 100. */
  const toBox = (r: [number, number, number, number]) => ({ left: r[0], top: r[1], width: r[2] - r[0], height: r[3] - r[1] });
  const mount = (ls: PageLink[] = links) => {
    const onLink = vi.fn<(t: LinkTarget) => void>();
    render(h(LinkLayer, { links: ls, toBox, onLink }), host);
    return { onLink, anchors: [...host.querySelectorAll<HTMLAnchorElement>(".linkLayer a")] };
  };
  const key = (el: Element, k: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
    el.dispatchEvent(e);
    return e;
  };

  it("draws one focusable, named anchor per link with no href", () => {
    const { anchors } = mount();
    expect(anchors).toHaveLength(2);
    for (const [i, a] of anchors.entries()) {
      expect(a.getAttribute("role")).toBe("link");
      expect(a.getAttribute("tabindex")).toBe("0");
      expect(a.getAttribute("title")).toBe(links[i]!.title);
      expect(a.getAttribute("aria-label")).toBe(links[i]!.title);
      expect(a.hasAttribute("href")).toBe(false);
      expect(a.textContent).toBe("");
    }
  });

  it("places each anchor from toBox, in percent of the layer", () => {
    const { anchors } = mount();
    const s = anchors[1]!.style;
    expect([s.left, s.top, s.width, s.height]).toEqual(["10%", "40%", "50%", "20%"]);
    const layer = host.querySelector<HTMLElement>(".linkLayer")!.style;
    expect([layer.left, layer.top, layer.width, layer.height]).toEqual(["0px", "0px", "100%", "100%"]);
  });

  it("calls onLink once with the link's target on a click", () => {
    const { anchors, onLink } = mount();
    anchors[1]!.click();
    expect(onLink).toHaveBeenCalledTimes(1);
    expect(onLink).toHaveBeenCalledWith(links[1]!.target);
  });

  const clickWith = (el: Element, init: MouseEventInit) => {
    const e = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
    el.dispatchEvent(e);
    return e;
  };

  it("follows the first click of a double click only", () => {
    const { anchors, onLink } = mount();
    clickWith(anchors[0]!, { detail: 1 });
    const second = clickWith(anchors[0]!, { detail: 2 });
    clickWith(anchors[0]!, { detail: 3 });
    expect(onLink).toHaveBeenCalledTimes(1);
    expect(onLink).toHaveBeenCalledWith(links[0]!.target);
    // The extra clicks are still the link's: the webview does nothing with them either.
    expect(second.defaultPrevented).toBe(true);
  });

  it("follows a click from a keyboard or script, which has no click count", () => {
    const { anchors, onLink } = mount();
    clickWith(anchors[1]!, { detail: 0 });
    expect(onLink).toHaveBeenCalledExactlyOnceWith(links[1]!.target);
  });

  it.each(["ctrlKey", "metaKey", "altKey", "shiftKey"] as const)("follows a click with %s held", (mod) => {
    const { anchors, onLink } = mount();
    const e = clickWith(anchors[1]!, { detail: 1, [mod]: true });
    expect(onLink).toHaveBeenCalledExactlyOnceWith(links[1]!.target);
    expect(e.defaultPrevented).toBe(true);
  });

  it("calls onLink once on Enter, and Enter goes no further than the anchor", () => {
    const { anchors, onLink } = mount();
    const reader = vi.fn();
    window.addEventListener("keydown", reader);
    try {
      const e = key(anchors[0]!, "Enter");
      expect(onLink).toHaveBeenCalledTimes(1);
      expect(onLink).toHaveBeenCalledWith(links[0]!.target);
      expect(e.defaultPrevented).toBe(true);
      expect(reader).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", reader);
    }
  });

  it.each(["composing", "IME commit", "already handled"] as const)("does not follow a PDF link on %s Enter", (mode) => {
    const { anchors, onLink } = mount();
    const [anchor] = anchors;
    const [link] = links;
    if (!anchor || !link) throw new Error("Expected a PDF link");
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: mode === "composing" });
    if (mode === "IME commit") Object.defineProperty(enter, "keyCode", { value: 229 });
    if (mode === "already handled") enter.preventDefault();
    anchor.dispatchEvent(enter);
    expect(onLink).not.toHaveBeenCalled();
    expect(enter.defaultPrevented).toBe(mode === "already handled");
    key(anchor, "Enter");
    expect(onLink).toHaveBeenCalledExactlyOnceWith(link.target);
  });

  it("follows once on Shift+Enter too", () => {
    const { anchors, onLink } = mount();
    const e = key(anchors[0]!, "Enter", { shiftKey: true });
    expect(onLink).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
  });

  it("does not follow a held Enter, but still keeps it from the Reader", () => {
    const { anchors, onLink } = mount();
    const reader = vi.fn();
    window.addEventListener("keydown", reader);
    try {
      const e = key(anchors[0]!, "Enter", { repeat: true });
      expect(onLink).toHaveBeenCalledTimes(0);
      expect(e.defaultPrevented).toBe(true);
      expect(reader).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", reader);
    }
  });

  it.each(["ctrlKey", "metaKey", "altKey"] as const)("leaves Enter with %s alone", (mod) => {
    const { anchors, onLink } = mount();
    const reader = vi.fn();
    window.addEventListener("keydown", reader);
    try {
      const e = key(anchors[0]!, "Enter", { [mod]: true });
      expect(onLink).toHaveBeenCalledTimes(0);
      expect(e.defaultPrevented).toBe(false);
      expect(reader).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", reader);
    }
  });

  it("ignores other keys", () => {
    const { anchors, onLink } = mount();
    for (const k of [" ", "Tab", "n", "g", "Escape"]) key(anchors[0]!, k);
    expect(onLink).not.toHaveBeenCalled();
  });

  it("renders no anchors for an empty list", () => {
    const { anchors } = mount([]);
    expect(anchors).toHaveLength(0);
  });
});
