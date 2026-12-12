// @vitest-environment happy-dom
// Living seams, round sixty: a report of selected text carries the app's seam place (`mini.seam.place`, ids only), so a quote of
// it across a seam can lead back there. Never for a cleared or private selection, never a place that could carry words.
import { describe, expect, it } from "vitest";
import { makeSeam } from "../src/seam";
import { makeSelection, selectionPlace } from "../src/selection";
import type { Bridge } from "../src/bridge";

const fakeBridge = () => { const posts: Record<string, unknown>[] = []; return { posts, bridge: { post: (_t: string, payload: Record<string, unknown> = {}) => { posts.push(payload); } } as unknown as Bridge }; };

describe("selectionPlace", () => {
  it("adds the app's place to a report of selected text, read when the report is made", () => {
    const { posts, bridge } = fakeBridge();
    const seam = makeSeam(() => {});
    let page = 3;
    seam.place(() => ({ docRef: "d_1", page }));
    selectionPlace(bridge, () => seam.placeNow());
    const ui = makeSelection(bridge);
    ui.reportSelection({ text: "a passage" });
    page = 4;
    ui.reportSelection({ text: "a passage" }); // the same words further on: reported again with the new place
    expect(posts).toEqual([{ text: "a passage", place: { docRef: "d_1", page: 3 } }, { text: "a passage", place: { docRef: "d_1", page: 4 } }]);
  });

  it("never adds one to a cleared or private selection", () => {
    const { posts, bridge } = fakeBridge();
    selectionPlace(bridge, () => ({ noteId: "n_1" }));
    const ui = makeSelection(bridge);
    ui.reportSelection({ text: "secret", private: true });
    ui.reportSelection(null);
    expect(posts).toEqual([{ text: "", private: true }, { text: "" }]);
  });

  it("drops a place that could carry words, an address or a path, and survives one that throws", () => {
    const { posts, bridge } = fakeBridge();
    let where: () => unknown = () => ({ q: "meeting notes" });
    selectionPlace(bridge, () => where() as never);
    const ui = makeSelection(bridge);
    ui.reportSelection({ text: "a" });
    where = () => ({ url: "https://fixture.invalid/x" });
    ui.reportSelection({ text: "b" });
    where = () => { throw new Error("no place"); };
    ui.reportSelection({ text: "c" });
    expect(posts).toEqual([{ text: "a" }, { text: "b" }, { text: "c" }]);
  });

  it("stops when told to, and an app without a place adds none", () => {
    const { posts, bridge } = fakeBridge();
    const stop = selectionPlace(bridge, () => ({ tabId: "t_2", seam: true }));
    const ui = makeSelection(bridge);
    ui.reportSelection({ text: "a" });
    stop();
    ui.reportSelection({ text: "b" });
    const other = fakeBridge();
    makeSelection(other.bridge).reportSelection({ text: "c" });
    expect(posts).toEqual([{ text: "a", place: { tabId: "t_2", seam: true } }, { text: "b" }]);
    expect(other.posts).toEqual([{ text: "c" }]);
  });
});

describe("through a ready mini", () => {
  it("a selection the app reports carries the place it named with mini.seam.place", async () => {
    const { readyMini, tick } = await import("./harness");
    document.body.innerHTML = "";
    const { mini, shell } = await readyMini(() => ({ json: {} }), { document });
    const stop = mini.seam.place(() => ({ noteId: "n_7" }));
    mini.ui.reportSelection({ text: "the passage", url: "https://fixture.invalid/a", title: "A" });
    await tick(20);
    const sels = shell.fromApp.filter((m) => m?.type === "selection");
    expect(sels.at(-1)).toMatchObject({ text: "the passage", place: { noteId: "n_7" } });
    stop(); shell.close();
  });
});
