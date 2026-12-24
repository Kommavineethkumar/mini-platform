// @vitest-environment happy-dom
// Team highlights and the list of every excerpt without a mouse: a button that goes away, or turns itself off while it works,
// hands the keyboard on to what took its place.
import { act } from "preact/test-utils";
import { render } from "preact";
import { useState } from "preact/hooks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AllExcerpts, AllFoot, ROWS_SHOWN } from "../src/study/AllExcerpts";
import { pickKey, type PdfExcerpts } from "../src/study/library";
import type { AllApi } from "../src/study/useAllStudies";
import type { ShareApi } from "../src/study/useShare";
import { replyId, replyValue } from "../src/team/model";
import { fakeMini, KEY, makeSpace, openReader, personScope, type Page } from "./team-kit";

vi.setConfig({ testTimeout: 40_000 });
const pages: Page[] = [];
let watch: MutationObserver;
beforeEach(() => {
  // As browsers do: a control that is turned off loses the keyboard (happy-dom keeps it there).
  watch = new MutationObserver(() => {
    const at = document.activeElement as HTMLButtonElement;
    if (!at.disabled) return;
    Object.defineProperty(at, "disabled", { value: false, configurable: true });
    at.blur();
    Reflect.deleteProperty(at, "disabled");
  });
  watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["disabled"] });
});
afterEach(async () => {
  watch.disconnect();
  for (const p of pages.splice(0)) await p.leave();
  document.body.innerHTML = "";
  vi.doUnmock("@mini/sdk"); vi.doUnmock("../src/pdf"); vi.doUnmock("../src/view/PageScroller");
});
const focused = () => document.activeElement as HTMLElement;

it("goes on in the replies once all of them show, and back to Send when a reply could not be sent", async () => {
  const space = makeSpace(), mini = fakeMini(space, personScope("Asha")), p = await openReader(mini, "plan.pdf");
  pages.push(p);
  await p.highlight(0);
  await p.press("More");
  await p.press("Share highlights with Studio…");
  await act(async () => { p.root.querySelectorAll<HTMLInputElement>('.mini-dialog input[type="radio"]')[1]?.click(); });
  // Refused once: the question stays, and so does the keyboard.
  space.refuse("collab_failed");
  await p.press("Share highlights");
  await p.says("Couldn't share your highlights");
  await vi.waitFor(() => expect(focused().textContent).toBe("Share highlights"));
  space.refuse(null);
  await p.press("Share highlights");
  const mark = await vi.waitFor(() => { const e = space.entries().find((x) => x.id.startsWith("mark:")); if (!e) throw new Error("not shared"); return e.id; }, { timeout: 5000 });
  // Asha's own, from another of their devices: new ones by others are never folded away.
  await act(async () => { space.write(KEY, "asha", ["1", "2", "3", "4", "5"].map((n) => ({ op: "put", id: replyId("asha", n), value: replyValue(mark, `Reply ${n}`, "Asha") }))); });
  await p.press("Show all 5 replies");
  await vi.waitFor(() => expect(focused().getAttribute("aria-label")).toBe("Replies to your highlight"));
  expect(focused().textContent).toContain("Reply 1");

  await p.press("Reply to your highlight");
  await p.type(p.root.querySelector(".team-write textarea"), "Yes");
  space.refuse("collab_failed");
  await p.press("Send");
  await p.says("Couldn't send your reply. Try again.");
  await vi.waitFor(() => expect(focused().textContent).toBe("Send"));
});

it("goes to the first excerpt that Show more brings, and stays in the foot when the first one is selected", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const excerpts = Array.from({ length: ROWS_SHOWN + 20 }, (_, i) => ({ id: `e${i}`, page: 1, quote: `Line ${i}`, note: "", hue: "yellow", rects: [], rot: 0, at: i, parent: null }));
  const found = [{ path: "a.pdf", title: "A", excerpts }] as unknown as PdfExcerpts[];
  function List() {
    const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
    const all = { found, query: "", setQuery() {}, missing: new Set(), at: { path: "a.pdf", id: null }, picked, go: async () => {},
      pick: (keys: readonly string[], on: boolean) => setPicked(new Set(on ? keys : [])),
      chosen: picked.size ? [{ ...found[0], excerpts: excerpts.filter((e) => picked.has(pickKey("a.pdf", e.id))) }] : [] } as unknown as AllApi;
    return <><AllExcerpts all={all} /><AllFoot all={all} share={{} as ShareApi} /></>;
  }
  const press = async (text: string) => {
    const b = [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === text);
    if (!b) throw new Error(`no ${text}`);
    await act(async () => { b.focus(); b.click(); });
  };
  await act(async () => { render(<List />, root); });
  await press("Show 20 more");
  expect(focused().textContent).toContain(`Line ${ROWS_SHOWN}`);
  await press(`Select all ${ROWS_SHOWN + 20}`);
  expect(focused().textContent).toBe("Send to Notes");
  await press("More for the selected excerpts");
  await press("Clear the selection");
  await vi.waitFor(() => expect(focused().textContent, focused().outerHTML.slice(0, 300)).toBe(`Select all ${ROWS_SHOWN + 20}`));
  await act(async () => { render(null, root); });
});
