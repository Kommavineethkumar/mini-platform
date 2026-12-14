// @vitest-environment happy-dom
// Round two hundred and ninety: the Editor's Compare versions dialog, opened when the file changed on disk while the person had
// unsaved edits, shows the lines the change on disk brought in with a card or routing number masked (`diskShown`), as the
// Diff view's Last checkpoint does since round two hundred and eighty-seven; the person's draft, and the disk version's lines
// the Editor's own text has, stay as written. Nothing is written.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { diskShown } from "../src/diff";

const mocks = vi.hoisted(() => ({ call: vi.fn(), write: vi.fn(), cap: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, (data: unknown) => void>());
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, cap: mocks.cap, call: mocks.call, context: { workspace: "ws-a" }, view: {}, ui: { setTitle: () => {}, toast: () => {} }, handle: () => () => {},
  on: (event: string, cb: (data: unknown) => void) => { listeners.set(event, cb); return () => { listeners.delete(event); }; },
} }));

// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

/** What the numbers the change on disk brought in would show of their digits if any were left unmasked. */
const FULL = ["4242 4242", "4242.4242", "42424242", "021000021"];
const unmasked = (text: string): string[] => FULL.filter((f) => text.includes(f));

describe("diskShown", () => {
  const own = "Payment notes\nMy card 4000 0566 5566 5556\nend";
  const disk = "Payment notes\r\nMy card 4000 0566 5566 5556\r\ncard: 4242.4242.4242.4242\r\n\"routing\": \"021000021\"\r\nend";

  it("masks in place each line the Editor's own text lacks, and keeps every other line and line break as written", () => {
    const shown = diskShown(disk, own.replace(/\n/g, "\r\n"));
    expect(shown.length).toBe(disk.length);
    expect(shown).toBe("Payment notes\r\nMy card 4000 0566 5566 5556\r\ncard: ••••.••••.••••.4242\r\n\"routing\": \"••••••021\"\r\nend");
    expect(unmasked(shown)).toEqual([]);
    expect(disk).toContain("4242.4242.4242.4242");
  });

  it("leaves a disk version with no new number, a date, a version or a phone number as it is", () => {
    const more = `${own}\nA new line with no number`;
    expect(diskShown(more, own)).toBe(more);
    expect(diskShown(own, own)).toBe(own);
    const plain = "Due 2026-12-10\nversion 1.2.3.4\ncall +44 20 7946 0958\nOrder 4242 4242 4242 4241";
    expect(diskShown(plain, "")).toBe(plain);
  });
});

describe("Compare versions", () => {
  let root: HTMLDivElement;
  let disk: { text: string; mtime: number };
  const view = () => {
    const el = root.querySelector(".cm-editor");
    if (!el) throw new Error("Missing the editor");
    return EditorView.findFromDOM(el as HTMLElement);
  };
  const btn = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);

  beforeEach(async () => {
    localStorage.clear(); listeners.clear(); vi.clearAllMocks();
    disk = { text: "Payment notes\nMy card 4000 0566 5566 5556\nend", mtime: 1 };
    mocks.list.mockImplementation(async () => [{ name: "pay.md", kind: "file" }]);
    mocks.stat.mockImplementation(async () => ({ kind: "file", size: disk.text.length, mtime: disk.mtime }));
    mocks.read.mockImplementation(async () => disk.text);
    root = document.createElement("div"); document.body.appendChild(root);
    await act(async () => { render(<App />, root); });
    await vi.waitFor(() => expect(root.querySelector('.trow[title="pay.md"]')).toBeTruthy());
    await act(async () => { root.querySelector<HTMLElement>('.trow[title="pay.md"]')?.click(); });
    await vi.waitFor(() => expect(root.querySelector(".cm-editor")).toBeTruthy());
  });
  afterEach(async () => { await act(() => { render(null, root); }); root.remove(); });

  it("shows the disk version's new lines masked, the person's draft and their own lines as written, and writes nothing", async () => {
    // The person's own edit, with a card number they typed.
    act(() => { view()?.dispatch({ changes: { from: 0, insert: "Pay with 4111 1111 1111 1111\n" } }); });
    // A write from elsewhere while the draft is unsaved.
    disk = { text: "Payment notes\nMy card 4000 0566 5566 5556\ncard: 4242.4242.4242.4242\n\"routing\": \"021000021\"\nend", mtime: 2 };
    await act(async () => { listeners.get("visibility")?.(true); window.dispatchEvent(new Event("focus")); });
    await vi.waitFor(() => expect(btn("Compare versions")).toBeTruthy());
    await act(async () => { btn("Compare versions")?.click(); });
    const diskPre = () => root.querySelector('[aria-label="Disk version"] pre')?.textContent ?? "";
    await vi.waitFor(() => expect(diskPre()).not.toBe(""));
    expect(diskPre()).toBe("Payment notes\nMy card 4000 0566 5566 5556\ncard: ••••.••••.••••.4242\n\"routing\": \"••••••021\"\nend");
    expect(unmasked(diskPre())).toEqual([]);
    expect(root.querySelector('[aria-label="Your draft"] pre')?.textContent).toBe("Pay with 4111 1111 1111 1111\nPayment notes\nMy card 4000 0566 5566 5556\nend");
    expect(view()?.state.doc.toString()).toBe("Pay with 4111 1111 1111 1111\nPayment notes\nMy card 4000 0566 5566 5556\nend");
    expect(disk.text).toContain("card: 4242.4242.4242.4242");
    expect(mocks.write).not.toHaveBeenCalled();
  });
});
