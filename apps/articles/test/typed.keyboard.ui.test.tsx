// @vitest-environment happy-dom
// Every form in a dialog: Escape closes it while nothing was typed, and asks first once something was.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { withHighlights } from "../lab/marked";
import { all, button, key, must, press, row, settle, start, stop } from "./ui.setup";
beforeEach(() => { vi.stubGlobal("Highlight", class extends Array<Range> {}); vi.stubGlobal("CSS", { escape: CSS.escape.bind(CSS), highlights: new Map() }); });
afterEach(() => { stop(); vi.unstubAllGlobals(); });

const dialogs = () => all('[role="dialog"]').length;
const asks = () => all('[role="dialog"]').some((d) => d.textContent?.includes("Leave without saving?"));
const box = () => must(document.querySelector<HTMLInputElement | HTMLTextAreaElement>('[role="dialog"] :is(input:not([type="file"]), textarea)'), "a box");
const write = async (words: string) => { await act(async () => { const b = box(); b.focus(); b.value = words; b.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const TWO = `<opml><body>${[1, 2].map((n) => `<outline text="Site ${n}" xmlUrl="https://s${n}.example/f"/>`).join("")}</body></opml>`;
const bring = async () => { await start(); await press("More"); await press("Bring sites from another reader"); const paste = all('[role="dialog"] [aria-expanded="false"]')[0]; if (paste) await press(paste); };

describe.each<[name: string, open: () => Promise<void>]>([
  ["Add a site or a page", async () => { await start(); await press("Add"); }],
  ["Rename site", async () => { await start(); await press("Sites"); await press(row("site:smallrepairs")); await press("Site options"); await press("Rename"); }],
  ["Add a note", async () => { await start({ params: { highlights: true }, change: withHighlights }); await press("More for this highlight"); await press(must(all('[role^="menuitem"]').find((m) => m.textContent?.endsWith("note")))); }],
  ["Bring sites from another reader", bring],
])("%s", (_name, open) => {
  it("closes at once on Escape while nothing was typed", async () => {
    await open();
    expect(dialogs()).toBe(1);
    await key("Escape");
    expect(dialogs()).toBe(0);
  });
  it("asks on Escape once something was typed, and Keep editing goes back to it", async () => {
    await open();
    await write("example words");
    await key("Escape");
    expect(asks()).toBe(true);
    await press("Keep editing");
    expect(dialogs()).toBe(1);
    expect(box().value).toBe("example words");
  });
});

describe("the sites read from another reader's file", () => {
  const read = async () => { await bring(); await write(TWO); await press("Show the sites"); };
  it("count from the start", async () => {
    await read();
    expect(button("Follow 2 sites")).toBeTruthy();
    await key("Escape");
    expect(asks()).toBe(true);
    await press("Keep editing");
    expect(button("Follow 2 sites")).toBeTruthy();
  });
  it("leave their text counted when the person goes back to it", async () => {
    await read();
    await press("Choose another file");
    expect(all('[role="dialog"] textarea')).toHaveLength(1);
    await key("Escape");
    expect(asks()).toBe(true);
  });
});
