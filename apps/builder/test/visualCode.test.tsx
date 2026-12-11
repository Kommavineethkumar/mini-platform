// @vitest-environment happy-dom
// BLD-06: the Visual studio's generated code: the files the canvas writes, shown beside it and following each change.
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { VisualStudio } from "../src/ui/VisualStudio";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { applyVisual, block, generatedFiles, visualOf } from "../src/core/visual";
import type { Draft } from "../src/core/types";

it("lists the files the canvas writes for an app, a skill and a bot, exactly as applyVisual writes them", () => {
  const d = draftOf("live");
  const v = visualOf(d);
  const app = generatedFiles(d, v);
  expect(app.map((f) => f.name)).toEqual(["src/main.tsx", "src/worker.ts"]);
  expect(app[0]?.text).toBe(applyVisual(d, v).files.view);
  expect(generatedFiles(d, { ...v, intent: "skill" }).map((f) => f.name)).toEqual(["skills/SKILL.md"]);
  expect(generatedFiles(d, { ...v, intent: "bot" }).map((f) => f.name)).toEqual(["bot.json", "skills/SKILL.md"]);
});

it("puts the blocks in canvas order into the generated view", () => {
  const d = draftOf("live");
  const a = { ...block("Card"), text: "First card" }, b = { ...block("Button"), text: "Then a button" };
  const view = generatedFiles(d, { ...visualOf(d), blocks: [a, b] })[0]?.text ?? "";
  expect(view.indexOf("First card")).toBeLessThan(view.indexOf("Then a button"));
  const swapped = generatedFiles(d, { ...visualOf(d), blocks: [b, a] })[0]?.text ?? "";
  expect(swapped.indexOf("Then a button")).toBeLessThan(swapped.indexOf("First card"));
});

it("shows the code beside the canvas, follows a reorder, and opens Code to edit it", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const onPreview = vi.fn();
  const start = draftOf("live");
  const first = { ...block("Card"), text: "Alpha" }, second = { ...block("Button"), text: "Beta" };
  const initial = applyVisual(start, { ...visualOf(start), blocks: [first, second] });
  function Host() {
    const [d, setD] = useState<Draft>(initial);
    return <VisualStudio draft={d} set={setD} store={new Store(null)} onPreview={onPreview} />;
  }
  try {
    await act(async () => { render(<Host />, root); });
    expect(root.querySelector('[aria-label="Generated code"]')).toBeNull();
    const press = (word: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === word)?.click();
    await act(async () => { press("Code"); });
    const pre = () => root.querySelector<HTMLTextAreaElement>('[aria-label="Generated code"] textarea')?.value ?? "";
    expect(pre().indexOf("Alpha")).toBeLessThan(pre().indexOf("Beta"));
    // Move the second block up with its keyboard shortcut; the code follows.
    const beta = root.querySelector('[aria-label="Button: Beta"]');
    await act(async () => { beta?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true })); });
    expect(pre().indexOf("Beta")).toBeLessThan(pre().indexOf("Alpha"));
    // The worker is the other file.
    const worker = [...root.querySelectorAll<HTMLElement>('[aria-label="File"] button')].find((b) => b.textContent === "src/worker.ts");
    await act(async () => { worker?.click(); });
    expect(pre()).toContain("studio.widget.v1");
    await act(async () => { press("Edit as code"); });
    expect(onPreview).toHaveBeenCalledTimes(1);
  } finally { act(() => render(null, root)); root.remove(); }
});
