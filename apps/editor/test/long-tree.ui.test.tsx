// @vitest-environment happy-dom
// A folder of thousands in the Editor's list: a part of it is drawn, and the keyboard still walks all of it.
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Tree, type DirState } from "../src/Tree";

const HEIGHT = 520, ROW = 26;
const files = (n: number, name: (i: number) => string) => Array.from({ length: n }, (_, i) => ({ name: name(i), kind: "file" as const, size: 0, mtime: 1 }));
const folder = (name: string) => ({ name, kind: "dir" as const, size: 0, mtime: 1 });
const dirs: Record<string, DirState> = {
  "": { entries: [folder("flat"), ...files(5, (i) => `z${i}.ts`)] },
  flat: { entries: [folder("inner"), ...files(3000, (i) => `component-with-a-long-name-${i}.tsx`)] },
  "flat/inner": { entries: files(200, (i) => `in${i}.ts`) },
};
let root: HTMLElement;
const tree = () => root.querySelector(".tree") as HTMLElement;
const rows = () => [...root.querySelectorAll<HTMLElement>(".trow")];
const at = () => (document.activeElement as HTMLElement).dataset.path;
const key = (value: string) => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true })); });
const tall = () => [...root.querySelectorAll<HTMLElement>("[aria-hidden=true][style*=height]")].reduce((h, el) => h + Number.parseFloat(el.style.height), rows().length * ROW);

function Fixture({ keep, active = null }: { keep?: string; active?: string | null }) {
  const [expanded, setExpanded] = useState(new Set(["flat", "flat/inner"]));
  return <Tree dirs={dirs} expanded={expanded} active={active} dirty={new Set()} selectedDir="" keep={keep} onOpen={() => {}} onSelectDir={() => {}}
    onToggle={(path) => setExpanded((was) => { const next = new Set(was); if (!next.delete(path)) next.add(path); return next; })} />;
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(HEIGHT);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

it("draws the rows near what is in sight and keeps the whole height", () => {
  act(() => render(<Fixture />, root));
  expect(rows().length).toBeLessThan(80);
  expect(tall()).toBe(3207 * ROW);
  act(() => { tree().scrollTop = 40_000; tree().dispatchEvent(new Event("scroll")); });
  expect(rows().length).toBeLessThan(80);
  expect(rows().some((r) => r.dataset.path === `flat/component-with-a-long-name-${Math.floor(40_000 / ROW) - 202}.tsx`)).toBe(true);
  expect(tall()).toBe(3207 * ROW);
});

it("walks to rows that are not drawn yet, and back to a folder's own row", () => {
  act(() => render(<Fixture />, root));
  rows()[0]?.focus();
  key("End");
  expect(at()).toBe("z4.ts");
  for (let i = 0; i < 5; i++) key("ArrowUp");
  expect(at()).toBe("flat/component-with-a-long-name-2999.tsx");
  key("ArrowLeft");
  expect(at()).toBe("flat");
  key("ArrowRight");
  expect(at()).toBe("flat/inner");
  key("ArrowLeft");
  key("ArrowDown");
  expect(at()).toBe("flat/component-with-a-long-name-0.tsx");
});

it("keeps the keyboard on its row when the list is scrolled away from it", () => {
  act(() => render(<Fixture />, root));
  rows()[0]?.focus();
  key("ArrowDown");
  act(() => { tree().scrollTop = 60_000; tree().dispatchEvent(new Event("scroll")); });
  expect(at()).toBe("flat/inner");
  key("ArrowDown");
  expect(at()).toBe("flat/inner/in0.ts");
});

it("draws the row a renamed file is about to be found at", () => {
  act(() => render(<Fixture keep="flat/component-with-a-long-name-2500.tsx" />, root));
  expect(rows().some((r) => r.dataset.path === "flat/component-with-a-long-name-2500.tsx")).toBe(true);
});

it("does not measure every long name again when the keyboard moves", () => {
  act(() => render(<Fixture />, root));
  rows()[0]?.focus();
  const asked = vi.spyOn(window, "requestAnimationFrame");
  key("ArrowDown");
  expect(at()).toBe("flat/inner");
  expect(asked).not.toHaveBeenCalled();
});

it("brings the open file's row into sight when another file is opened from somewhere else", () => {
  const shown: (string | undefined)[] = [];
  HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) { shown.push(this.dataset.path); };
  act(() => render(<Fixture active="z1.ts" />, root));
  expect(shown).toEqual(["z1.ts"]); // the list came back: at the open file, not at its top
  act(() => render(<Fixture active="flat/component-with-a-long-name-2500.tsx" />, root));
  expect(shown).toEqual(["z1.ts", "flat/component-with-a-long-name-2500.tsx"]);
  act(() => { tree().scrollTop = 0; tree().dispatchEvent(new Event("scroll")); });
  expect(shown.length).toBe(2); // scrolled away: it is left alone
});
