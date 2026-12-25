// Pre-mended in the Browser, STA-08 (settings.html#premended): with the shell's word that the lab is on, a tab the
// organization's policy stopped is the three-part card. Its only button is the one it always had (Open the https address),
// run only on a press; a blocked site gets no button. Off, today's card.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ComponentChild, h, render } from "preact";
import { act } from "preact/test-utils";
import { BlockedNote } from "./PageNotes";
import { premendedOn } from "../premended";
import { blockFor, NO_POLICY, type BrowserPolicy } from "../orgPolicy";

let root: HTMLElement | undefined;
const mount = async (vnode: ComponentChild) => {
  const el = document.createElement("div"); document.body.appendChild(el); root = el;
  await act(() => { render(vnode, el); });
};
afterEach(() => { if (root) { render(null, root); root.remove(); root = undefined; } document.body.innerHTML = ""; premendedOn.value = false; });
const btn = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a block"); return v; };
const P: BrowserPolicy = { ...NO_POLICY, org: "org_acme", blockedDomains: ["social.example"], httpsOnly: true };

describe("a tab the organisation's policy stopped, with Pre-mended on", () => {
  it("a blocked site: what happened, what is safe and the one thing to do, with no button but Details", async () => {
    premendedOn.value = true;
    const open = vi.fn();
    await mount(h(BlockedNote, { blocked: { ...must(blockFor("https://social.example/feed", {}, P)), before: true }, agent: false, onOpen: open }));
    const card = document.querySelector(".page-note.premended") as Element;
    expect(card.getAttribute("data-blocked")).toBe("blocked_domain");
    const text = card.textContent ?? "";
    expect(text).toContain("social.example is blocked");
    expect(text).toContain("What happened");
    expect(text).toContain("policy for Browser, blocked sites");
    expect(text).toContain("What is safe");
    expect(text).toContain("nothing was sent to social.example");
    expect(text).toContain("One thing to do");
    expect(text).not.toContain("browser.blockedDomains"); // behind Details until opened
    const labels = [...card.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(labels).toEqual(["Details"]);
    await act(async () => { btn("Details")?.click(); });
    expect(card.textContent).toContain("browser.blockedDomains");
    expect(open).not.toHaveBeenCalled();
  });

  it("https only: Open the https address runs only on the press, with the https address", async () => {
    premendedOn.value = true;
    const open = vi.fn();
    await mount(h(BlockedNote, { blocked: must(blockFor("http://docs.example/a", {}, P)), agent: false, onOpen: open }));
    expect(document.body.textContent).not.toContain("nothing was sent"); // not known to be before
    expect(open).not.toHaveBeenCalled();
    await act(async () => { btn("Open the https address")?.click(); });
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith("https://docs.example/a");
  });
});

describe("with Pre-mended off", () => {
  it("keeps today's card", async () => {
    await mount(h(BlockedNote, { blocked: must(blockFor("https://social.example/", {}, P)), agent: false, onOpen: vi.fn() }));
    expect(document.querySelector(".premended")).toBeNull();
    expect(document.body.textContent).toContain("social.example is blocked");
    expect(document.body.textContent).toContain("If you need this site, ask your administrator.");
    expect(btn("Open the https address")).toBeUndefined();
  });
});
