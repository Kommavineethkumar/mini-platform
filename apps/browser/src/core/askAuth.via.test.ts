// @vitest-environment happy-dom
// Labs, Ask from where it asked, round seventy-six (core/askAuth.ts `authViaScript`, `authViaOf`, `authSiteLine`): a sign-in from
// another site said only "It may be a link being opened or a part of this page", since the engine does not say which frame asked.
// The page script now tells the two apart: the control just used leads to the site that asks (a link or a form), or one visible
// embedded frame on the page loads from it. Run here in a real DOM; it draws and changes nothing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTH_VIA_MARK, authHostKey, authSiteLine, authViaOf, authViaScript, readAuthVia } from "./askAuth";
import { runScript } from "./testScript";

type Box = { x: number; y: number; w: number; h: number };
const at = <T extends Element>(el: T, b: Box): T => {
  el.getBoundingClientRect = () => ({ left: b.x, top: b.y, width: b.w, height: b.h, right: b.x + b.w, bottom: b.y + b.h, x: b.x, y: b.y }) as DOMRect;
  return el;
};
const add = <T extends Element>(el: T): T => document.body.appendChild(el);
const link = (href: string, text = "Open report") => add(Object.assign(document.createElement("a"), { href, textContent: text }));
/** An iframe whose src attribute reads `src` (happy-dom would try to load a real one and log that it can't). */
const frame = (src: string, b: Box = { x: 0, y: 300, w: 300, h: 200 }) => {
  const f = document.createElement("iframe");
  const own = f.getAttribute.bind(f);
  f.getAttribute = (n: string) => (n === "src" ? src : own(n));
  return at(add(f), b);
};
const stackAt = (els: Element[]) => { document.elementsFromPoint = vi.fn(() => els); };
const focus = (el: Element | null) => { Object.defineProperty(document, "activeElement", { configurable: true, get: () => el }); };
const look = (host: string, box?: Box) => readAuthVia(runScript(authViaScript(host, box)));
const BOX: Box = { x: 10, y: 20, w: 80, h: 24 };

afterEach(() => {
  document.body.innerHTML = "";
  stackAt([]);
  focus(document.body);
});

describe("authHostKey", () => {
  it("writes the engine's host as a page's URL.host would", () => {
    expect(authHostKey("Files.Example.com")).toBe("files.example.com");
    expect(authHostKey("files.example.com:443")).toBe("files.example.com");
    expect(authHostKey("intranet.example:8443")).toBe("intranet.example:8443");
    expect(authHostKey("https://files.example/x?y")).toBe("files.example");
    expect(authHostKey("  ")).toBe("");
  });
});

describe("the page script", () => {
  it("finds a link just used that leads to the site that asks", () => {
    const a = link("https://files.example.com/q3.pdf");
    stackAt([a]);
    expect(look("files.example.com", BOX)).toEqual({ lead: "link", frames: 0 });
  });

  it("falls back to the focused control when the look found no box", () => {
    focus(link("https://files.example.com:8443/q3.pdf"));
    expect(look("files.example.com:8443")).toEqual({ lead: "link", frames: 0 });
    expect(look("files.example.com")).toEqual({ lead: "", frames: 0 });
  });

  it("finds a form just sent to the site that asks", () => {
    const form = add(document.createElement("form"));
    form.setAttribute("action", "https://files.example.com/login");
    const b = form.appendChild(Object.assign(document.createElement("button"), { textContent: "Open" }));
    stackAt([b]);
    expect(look("files.example.com", BOX)).toEqual({ lead: "form", frames: 0 });
  });

  it("does not count a plain button in a form", () => {
    const form = add(document.createElement("form"));
    form.setAttribute("action", "https://files.example.com/login");
    const b = form.appendChild(Object.assign(document.createElement("button"), { textContent: "Show" }));
    b.setAttribute("type", "button");
    stackAt([b]);
    expect(look("files.example.com", BOX)).toEqual({ lead: "", frames: 0 });
  });

  it("counts visible embedded frames from the site that asks, and nothing else", () => {
    frame("https://files.example.com/widget");
    frame("https://files.example.com/hidden", { x: 0, y: 0, w: 0, h: 0 });
    frame("https://ads.example/x");
    expect(look("files.example.com")).toEqual({ lead: "", frames: 1 });
  });

  it("says nothing for a link to another site", () => {
    stackAt([link("https://elsewhere.example/")]);
    expect(look("files.example.com", BOX)).toEqual({ lead: "", frames: 0 });
  });

  it("answers with its mark, and nothing else counts as its answer", () => {
    expect((runScript(authViaScript("files.example")) as { mark: string }).mark).toBe(AUTH_VIA_MARK);
    expect(readAuthVia({ found: false })).toBeNull();
    expect(readAuthVia(null)).toBeNull();
    expect(readAuthVia({ mark: AUTH_VIA_MARK, lead: "script", frames: -2 })).toEqual({ lead: "", frames: 0 });
  });

  it("draws and changes nothing on the page", () => {
    stackAt([link("https://files.example.com/")]);
    frame("https://files.example.com/w");
    const before = document.body.innerHTML;
    look("files.example.com", BOX);
    expect(document.body.innerHTML).toBe(before);
  });
});

describe("authViaOf", () => {
  it("names a link or form when no frame from the site is on the page", () => {
    expect(authViaOf({ lead: "link", frames: 0 })).toEqual({ kind: "link", by: "you" });
    expect(authViaOf({ lead: "form", frames: 0 }, true)).toEqual({ kind: "form", by: "agent" });
  });

  it("names the one embedded frame when no control led there", () => {
    expect(authViaOf({ lead: "", frames: 1 })).toEqual({ kind: "frame" });
  });

  it("keeps the hedge when it can't tell", () => {
    expect(authViaOf(null)).toBeUndefined();
    expect(authViaOf({ lead: "", frames: 0 })).toBeUndefined();
    expect(authViaOf({ lead: "", frames: 2 })).toBeUndefined();
    expect(authViaOf({ lead: "link", frames: 1 })).toBeUndefined();
  });
});

describe("the site line", () => {
  const base = { asker: "files.example", page: "news.example" };
  it("says a link or form leads to the site that asks", () => {
    expect(authSiteLine({ ...base, via: { kind: "link", by: "you" } })).toBe("Asked by files.example, where the link you used leads. news.example, the page in this tab, is not the one asking.");
    expect(authSiteLine({ ...base, via: { kind: "form", by: "agent" } })).toBe("Asked by files.example, where the form the agent used sends. news.example, the page in this tab, is not the one asking.");
  });

  it("says an embedded frame asks, and who gets the password", () => {
    expect(authSiteLine({ ...base, via: { kind: "frame" } })).toBe("Asked by an embedded frame from files.example, inside news.example, the page in this tab. A password typed here goes to files.example.");
  });

  it("keeps the hedge without a finding, and says nothing for the page's own site", () => {
    expect(authSiteLine(base)).toBe("Asked by files.example, not by news.example, the page in this tab. It may be a link being opened or a part of this page.");
    expect(authSiteLine({ asker: "news.example", page: "news.example", via: { kind: "frame" } })).toBeNull();
  });
});
