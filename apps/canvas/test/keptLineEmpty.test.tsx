// @vitest-environment happy-dom
// The board remembers the sketch (Trail, Labs; src/KeptLine.tsx), Polish: a list with nothing to compare says so in one calm
// sentence instead of an empty list, in Vinny's words ("the saved sketch", "this frame"); each row's full words stay in its title.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { KEPT_EMPTY, KEPT_TITLE, KeptLine } from "../src/KeptLine";
import type { KeptCompare } from "../src/sketchKept";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); });
const kept = (o: Partial<KeptCompare>): KeptCompare => ({
  line: "Keeps 1 of 2 sketched parts", summary: "This frame keeps 1 of 2 sketched parts.", counts: { sketched: 0, same: 0, renamed: 0, missing: 0, added: 0 },
  sketch: [], added: [], talk: [], ...o,
});
const open = async (k: KeptCompare) => {
  await act(async () => { render(<KeptLine kept={k} />, root); });
  await act(async () => { root.querySelector<HTMLButtonElement>("button.sketch-kept")?.click(); });
  return document.querySelector<HTMLElement>(`[role="dialog"][aria-label="${KEPT_TITLE}"]`);
};

describe("the kept sketch's list, polished", () => {
  it("nothing to compare: one calm sentence, no summary and no empty list", async () => {
    const pop = await open(kept({}));
    expect(pop?.querySelector(".sketch-kept-empty")?.textContent).toBe(KEPT_EMPTY);
    expect(KEPT_EMPTY).toBe("There are no parts with words to compare in the saved sketch or this frame.");
    expect(pop?.querySelector(".sketch-kept-sum")).toBeNull();
    expect(pop?.querySelectorAll(".sketch-kept-list")).toHaveLength(0);
  });

  it("rows keep the state for the mark, and their whole words in the title", async () => {
    const long = `Sketch: ${"Export every entry".repeat(3)} · Frame: Download`;
    const pop = await open(kept({ sketch: [{ state: "renamed", words: long, meta: "Button · Other words in this frame" }] }));
    const row = pop?.querySelector<HTMLElement>(".sketch-kept-row");
    expect(row?.dataset.state).toBe("renamed");
    expect(row?.querySelector(".sketch-kept-words")?.getAttribute("title")).toBe(long);
    expect(pop?.querySelector(".sketch-kept-empty")).toBeNull();
  });
});
