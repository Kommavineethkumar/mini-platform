// @vitest-environment happy-dom
// Look again: the composed reading takes text from open shadow roots and slots where the page draws it, matches the
// Reader's snapshot on a page without web components, and an older light-DOM reading starts again only when it would differ.
import { afterEach, describe, expect, it } from "vitest";
import { COMPOSED_FORMAT, LOOK_FETCH_SCRIPT } from "./lookAgainCompose";
import { READER_FETCH_SCRIPT, extractFromHtml } from "./reader";
import { applyCapture, pendingChanges } from "./lookAgain";
import { runScript } from "./testScript";

const run = (script: string) => runScript<{ url: string; html: string; shadow?: boolean }>(script);
const words = (s: string) => s.replace(/\s+/g, " ").trim();

afterEach(() => { document.body.innerHTML = ""; });

describe("the composed reading", () => {
  it("on a page without web components it is the Reader's snapshot", () => {
    document.body.innerHTML = `<article><h1>Ferries</h1><p>The ferry leaves at <b>noon</b>.</p><script>var x = 1;</script><style>p{}</style><svg><text>chart</text></svg><p>Back by six.</p></article>`;
    const a = run(LOOK_FETCH_SCRIPT), b = run(READER_FETCH_SCRIPT);
    expect(a.shadow).toBe(false);
    expect(a.html).toBe(b.html);
  });

  it("reads open shadow roots in place of the host's children, with slotted text where its slot is", () => {
    document.body.innerHTML = `<article><p>Trains to the coast run every hour from the main station.</p><fare-card id="h"><span slot="note">Booked online only.</span><span>Not slotted, not drawn.</span></fare-card></article>`;
    const sr = document.getElementById("h")!.attachShadow({ mode: "open" });
    sr.innerHTML = `<style>p{color:red}</style><p>The fare is now €24 each way.</p><p><slot name="note">No note.</slot> Seats are limited.</p>`;
    const r = run(LOOK_FETCH_SCRIPT);
    expect(r.shadow).toBe(true);
    const text = words(new DOMParser().parseFromString(r.html, "text/html").body.textContent ?? "");
    expect(text).toBe("Trains to the coast run every hour from the main station.The fare is now €24 each way.Booked online only. Seats are limited.");
    expect(r.html).not.toContain("color:red");
    expect(r.html).not.toContain("<slot");
    // The page itself is not changed.
    expect(sr.innerHTML).toContain("<slot");
  });

  it("a slot with nothing assigned keeps its fallback text", () => {
    document.body.innerHTML = `<p><x-note id="h"></x-note></p>`;
    document.getElementById("h")!.attachShadow({ mode: "open" }).innerHTML = `<slot>Nothing to say today.</slot>`;
    const r = run(LOOK_FETCH_SCRIPT);
    expect(words(new DOMParser().parseFromString(r.html, "text/html").body.textContent ?? "")).toBe("Nothing to say today.");
  });

  it("the Reader finds the component's paragraphs in the composed reading", () => {
    const para = (n: number) => `<p>Paragraph ${n} of the timetable notes, long enough to count as reading text for the reader here.</p>`;
    document.body.innerHTML = `<article>${para(1)}${para(2)}<time-table id="h"></time-table></article>`;
    document.getElementById("h")!.attachShadow({ mode: "open" }).innerHTML = `${para(3)}<p>The last train now leaves at 23:40 from platform two, not platform one.</p>`;
    const a = extractFromHtml(run(LOOK_FETCH_SCRIPT).html);
    expect(a.text).toContain("platform two");
  });
});

describe("an older reading meets a composed one", () => {
  const url = "https://news.example/story";
  const para = (s: string) => `${s} ${"words that fill out a paragraph ".repeat(3)}`;
  const old = applyCapture(undefined, { url, text: [para("One"), para("Two")].join("\n\n") }, 1000);

  it("starts again from a composed reading that took text from a component, so nothing shows as added", () => {
    const next = applyCapture(old, { url, text: [para("One"), para("Two"), para("Inside the component")].join("\n\n"), format: COMPOSED_FORMAT, shadow: true }, 2000);
    expect(next.format).toBe(2);
    expect(next.prev).toBeUndefined();
    expect(pendingChanges(next)).toBeUndefined();
  });

  it("carries on as before when the composed reading took nothing from a component", () => {
    const next = applyCapture(old, { url, text: [para("One"), para("Two"), para("Three is new")].join("\n\n"), format: COMPOSED_FORMAT, shadow: false }, 2000);
    expect(next.format).toBe(2);
    expect(pendingChanges(next)?.added).toBe(1);
  });

  it("once composed, a later reading is compared as usual", () => {
    const first = applyCapture(old, { url, text: [para("One"), para("Two")].join("\n\n"), format: COMPOSED_FORMAT, shadow: true }, 2000);
    const next = applyCapture(first, { url, text: [para("One"), para("Two"), para("Three is new")].join("\n\n"), format: COMPOSED_FORMAT, shadow: true }, 3000);
    expect(pendingChanges(next)?.added).toBe(1);
  });
});
