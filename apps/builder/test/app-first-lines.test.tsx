// @vitest-environment happy-dom
// App first: what lines up with the app, what stays in sight while a change is made, and a message that never lies on the box to ask.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DownloadToast } from "../src/ui/useDownload";

const css = readFileSync(join(import.meta.dirname, "../src/ui/AppFirst.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); document.body.replaceChildren(); });

describe("app first, lined up", () => {
  it("gives a notice the app's sides and room under it, and the app the same room on both sides", () => {
    expect(css).toMatch(/\.bd-working\[data-room\] > \.mini-banner \{ margin: 0 var\(--sp-3\) var\(--sp-2\); \}/);
    expect(css).toMatch(/\.bd-work:not\(:has\(> \.bd-rail\)\) \{ padding-left: 0; \}/);
  });
  it("keeps the words of the change being made in sight", () => {
    expect(css).toMatch(/\.bd-turn\[aria-busy="true"\]\) \.bd-turn-ask \{ display: block;/);
  });
});

describe("the message about a download", () => {
  const box = (html: string, sel: string, top: number) => {
    const at = document.createElement("div");
    at.innerHTML = html;
    document.body.append(at);
    const el = at.querySelector<HTMLElement>(sel);
    if (!el) throw new Error("No box");
    el.getBoundingClientRect = () => ({ top }) as DOMRect;
  };
  const show = () => act(() => { render(h(DownloadToast, { said: { at: 1, ok: true, text: "Downloaded a.minipkg", sub: "Look for it in your Downloads folder." }, onGone: vi.fn() }), root); });
  const bottom = () => root.querySelector<HTMLElement>("div")?.style.getPropertyValue("--toast-bottom");
  it("stands over the whole docked box", () => {
    box('<section class="bd-thread bd-docked"><div class="bd-thread-card"><div class="bd-thread-composer"></div></div></section>', ".bd-thread-card", window.innerHeight - 130);
    show();
    expect(bottom()).toBe("138px");
  });
  it("stands over the box of the chat, and where Mini puts messages when there is no box", () => {
    show();
    expect(bottom()).toBe("");
    act(() => render(null, root));
    box('<section class="bd-thread"><div class="bd-thread-card"><div class="bd-thread-composer"></div></div></section>', ".bd-thread-composer", window.innerHeight - 90);
    show();
    expect(bottom()).toBe("98px");
  });
});
