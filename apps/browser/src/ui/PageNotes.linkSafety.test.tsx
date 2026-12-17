// The look-alike warning card: what it says, the two buttons, and that an agent gets no Open anyway.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ComponentChild, h, render } from "preact";
import { act } from "preact/test-utils";
import { LinkWarnNote } from "./PageNotes";
import type { Warned } from "../linkWarn";

let root: HTMLElement | undefined;
const mount = async (vnode: ComponentChild) => {
  const el = document.createElement("div"); document.body.appendChild(el); root = el;
  await act(() => { render(vnode, el); });
};
afterEach(() => { if (root) { render(null, root); root.remove(); root = undefined; } document.body.innerHTML = ""; });
const labels = () => [...document.body.querySelectorAll("button")].map((b) => b.textContent?.trim());
const btn = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const W: Warned = { url: "https://paypal-login.example.com/", why: "brand_in_host", host: "paypal-login.example.com", shown: "paypal-login.example.com" };

describe("LinkWarnNote", () => {
  it("offers Go back and Open anyway to a person, and each runs only on a press", async () => {
    const back = vi.fn(); const open = vi.fn();
    await mount(h(LinkWarnNote, { warned: W, agent: false, onBack: back, onOpenAnyway: open }));
    expect(document.body.textContent).toContain("Nothing was sent to paypal-login.example.com");
    expect(labels()).toContain("Go back");
    expect(labels()).toContain("Open anyway");
    expect(back).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled();
    await act(async () => { btn("Open anyway")?.click(); });
    expect(open).toHaveBeenCalledTimes(1);
    await act(async () => { btn("Go back")?.click(); });
    expect(back).toHaveBeenCalledTimes(1);
  });
  it("gives an agent's tab no Open anyway", async () => {
    await mount(h(LinkWarnNote, { warned: W, agent: true, onBack: vi.fn(), onOpenAnyway: vi.fn() }));
    expect(labels()).toContain("Go back");
    expect(labels()).not.toContain("Open anyway");
    expect(document.body.textContent).not.toContain("was told");
  });
});
