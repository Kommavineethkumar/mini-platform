// @vitest-environment happy-dom
// `mini.ui.selectionFrom`: an app that shows a page again as its own says where text selected there is from, or that it is private.
import { afterEach, describe, expect, it } from "vitest";
import type { Bridge } from "../src/bridge";
import { installSelection, makeSelection } from "../src/selection";

const posts: Record<string, unknown>[] = [];
const bridge = () => ({ post: (_t: string, p: Record<string, unknown> = {}) => { posts.push(p); } }) as unknown as Bridge;
let stop = () => {};
afterEach(() => { stop(); posts.length = 0; document.body.innerHTML = ""; });

function select(b: Bridge) {
  stop = installSelection(b, document);
  document.body.innerHTML = "<p id=a>the words of the page</p>";
  const p = document.getElementById("a") as HTMLElement;
  const r = document.createRange();
  r.selectNodeContents(p);
  const s = document.getSelection() as Selection;
  s.removeAllRanges(); s.addRange(r);
  document.dispatchEvent(new Event("mouseup"));
}

describe("selectionFrom", () => {
  it("adds the address and title to a selection in the app's own document", () => {
    const b = bridge();
    const asked: unknown[] = [];
    makeSelection(b).selectionFrom((s) => { asked.push(s); return { url: "https://a.example/p", title: "A page" }; });
    select(b);
    expect(posts.at(-1)).toMatchObject({ text: "the words of the page", url: "https://a.example/p", title: "A page" });
    expect(asked).toContainEqual({ editable: false });
  });
  it("sends only the fact when the app says it is private, or cannot say", () => {
    for (const fn of [() => ({ private: true, url: "https://secret.example/" }), () => { throw new Error("no tab"); }]) {
      const b = bridge();
      makeSelection(b).selectionFrom(fn);
      select(b); stop();
      expect(posts.at(-1)).toEqual({ text: "", private: true });
      expect(JSON.stringify(posts)).not.toContain("words of the page");
      posts.length = 0;
    }
  });
  it("changes nothing for null, once stopped, or for what the app reports itself", () => {
    const b = bridge(), ui = makeSelection(b);
    const off = ui.selectionFrom(() => ({ url: "https://a.example/" }));
    ui.reportSelection({ text: "a native page's words" });
    expect(posts.at(-1)).toEqual({ text: "a native page's words" });
    off();
    select(b);
    expect(posts.at(-1)).not.toHaveProperty("url");
    expect(posts.at(-1)).toMatchObject({ text: "the words of the page" });
  });
});
