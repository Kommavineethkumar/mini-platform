// @vitest-environment happy-dom
// Pour (Labs) in Builder's visual studio: its own switch, declared in the manifest and off by default; off, the studio has no
// Add pill. On, the tiles are the studio's own blocks (an app screen's first, a bot's flow blocks first for a bot); a tile adds
// that block; a block dropped on the pill is kept (and stays) and pours back out as a new block.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { VisualStudio } from "../src/ui/VisualStudio";
import { studioKinds } from "../src/ui/StudioPour";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { visualOf } from "../src/core/visual";
import type { Draft } from "../src/core/types";
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };

const manifest = JSON.parse(readFileSync(resolve(__dirname, "../manifest.json"), "utf8")) as { settings?: { key: string; type: string; title: string; default: unknown }[] };

let root: HTMLDivElement;
let draft: Draft;
const set = (d: Draft) => { draft = d; draw(); };
let pour = false;
const draw = () => render(<VisualStudio draft={draft} set={set} store={new Store(null)} onPreview={() => {}} pour={pour} />, root);
const pill = () => root.querySelector<HTMLButtonElement>(".pour-pill");
const tick = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const fire = (target: Element, names: string[]) => { for (const n of names) target.dispatchEvent(new Event(n, { bubbles: true, cancelable: true })); };

beforeEach(() => { root = document.body.appendChild(document.createElement("div")); draft = draftOf("focus"); pour = false; });
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe("Pour in Builder", () => {
  it("is a boolean app setting, off by default, named in plain words", () => {
    const s = manifest.settings?.find((x) => x.key === "labsPour");
    expect(s).toMatchObject({ type: "boolean", default: false });
    expect(s?.title.startsWith("Labs: ")).toBe(true);
  });

  it("orders the blocks for what is being made first", () => {
    expect(studioKinds("app").slice(0, 7)).toEqual(["Hero", "Card", "Metric", "Button", "Form", "List", "Chart"]);
    expect(studioKinds("bot").slice(0, 4)).toEqual(["Trigger", "Condition", "AI Step", "Handoff"]);
    expect(studioKinds("app")).toHaveLength(11);
  });

  it("shows no pill while the switch is off", async () => {
    await act(async () => { draw(); });
    expect(root.querySelector(".studio-center")).not.toBeNull();
    expect(pill()).toBeNull();
    expect(must(root.querySelector(".studio-center")).classList.contains("pour-host")).toBe(false);
  });

  it("offers the studio's blocks, and a tile adds that block", async () => {
    pour = true;
    await act(async () => { draw(); });
    const before = visualOf(draft).blocks.length;
    await act(async () => { must(pill()).click(); });
    const words = [...root.querySelectorAll(".pour-tile .pour-tile-word")].map((t) => t.textContent);
    expect(words.slice(0, 6)).toEqual(["Hero", "Card", "Metric", "Button", "Form", "List"]);
    expect(root.querySelector(".pour-more")?.textContent).toContain("More");
    const metric = must([...root.querySelectorAll<HTMLElement>(".pour-tile")].find((t) => t.textContent?.includes("Metric")));
    await act(async () => { metric.click(); });
    await tick();
    const after = visualOf(draft).blocks;
    expect(after).toHaveLength(before + 1);
    expect(must(after[after.length - 1]).kind).toBe("Metric");
  });

  it("keeps a block dropped on the pill, leaves it in place, and pours it back as a new block", async () => {
    pour = true;
    await act(async () => { draw(); });
    const blocks = visualOf(draft).blocks;
    const first = must(root.querySelector<HTMLElement>(".canvas-block"));
    await act(async () => { fire(first, ["dragstart", "DragStart"]); });
    await act(async () => { fire(must(pill()), ["dragenter", "DragEnter", "dragover", "DragOver"]); });
    await act(async () => { fire(must(pill()), ["drop", "Drop"]); });
    await tick();
    expect(visualOf(draft).blocks).toHaveLength(blocks.length);
    await act(async () => { must(pill()).click(); });
    const back = root.querySelector<HTMLButtonElement>(`[aria-label^="Pour back ${must(blocks[0]).kind}"]`);
    expect(back).not.toBeNull();
    await act(async () => { must(back).click(); });
    await tick();
    const after = visualOf(draft).blocks;
    expect(after).toHaveLength(blocks.length + 1);
    expect(after[after.length - 1]).toMatchObject({ kind: must(blocks[0]).kind, text: must(blocks[0]).text });
    expect(must(after[after.length - 1]).id).not.toBe(must(blocks[0]).id);
  });
});
