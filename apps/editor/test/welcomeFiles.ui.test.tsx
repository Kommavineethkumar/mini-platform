// @vitest-environment happy-dom
// The welcome screen's files: the project's first (Labs: Projects), opened lately or not, then the rest; without a project, as before.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { parseProjectHere, setProjectHere } from "@mini/kit";
import { PROJECT_FILES, WelcomeFiles } from "../src/WelcomeFiles";
import { folderFiles } from "../src/folderFiles";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { act(() => render(null, root)); setProjectHere(null); });
const seen = () => [...root.querySelectorAll("h3, button")].map((e) => (e as HTMLElement).title || e.textContent?.trim());
const enter = (ids: string[]) => act(() => setProjectHere(parseProjectHere({ name: "Trip site", color: "#0a84ff", ids })));

it("puts the project's files first, each once, and opens the one pressed", () => {
  const onOpen = vi.fn();
  act(() => render(<WelcomeFiles recent={["notes.md", "src/map.ts"]} onOpen={onOpen} />, root));
  expect(seen()).toEqual(["Recent", "notes.md", "src/map.ts"]);
  enter(["src/tram.ts", "src/map.ts"]);
  expect(seen()).toEqual(["In Trip site", "src/map.ts", "src/tram.ts", "Recent", "notes.md"]);
  act(() => root.querySelectorAll("button")[1]?.click());
  expect(onOpen).toHaveBeenCalledExactlyOnceWith("src/tram.ts");
  act(() => setProjectHere(null));
  expect(seen()).toEqual(["Recent", "notes.md", "src/map.ts"]);
});
it("shows a big project's first files only, and nothing when there is nothing", () => {
  act(() => render(<WelcomeFiles recent={[]} onOpen={() => {}} />, root));
  expect(root.innerHTML).toBe("");
  enter(Array.from({ length: 20 }, (_, i) => `f${i}.ts`));
  expect(root.querySelectorAll("button")).toHaveLength(PROJECT_FILES);
});
it("offers the folder's own files and another folder only while nothing was opened here", () => {
  const onOpen = vi.fn(), onFolder = vi.fn();
  const view = (recent: string[]) => act(() => render(<WelcomeFiles recent={recent} folder={["Welcome to Mini.md", "Scratchpad.md"]} onOpen={onOpen} onFolder={onFolder} />, root));
  view([]);
  expect(seen()).toEqual(["In this folder", "Welcome to Mini.md", "Scratchpad.md", "Work in another folder"]);
  act(() => root.querySelectorAll("button")[1]?.click());
  expect(onOpen).toHaveBeenCalledExactlyOnceWith("Scratchpad.md");
  act(() => root.querySelectorAll("button")[2]?.click());
  expect(onFolder).toHaveBeenCalledOnce();
  view(["notes.md"]);
  expect(seen()).toEqual(["Recent", "notes.md"]);
});
it("picks a welcome or a readme first, then writing, and leaves out what the editor can't show", () => {
  const file = (name: string) => ({ name, kind: "file" as const });
  expect(folderFiles([file("a.ts"), file("photo.png"), file(".env"), { name: "src", kind: "dir" }, file("plan.md"), file("README.md"), file("report.pdf"), file("b.ts"), file("c.ts"), file("d.ts")]))
    .toEqual(["README.md", "plan.md", "a.ts", "b.ts", "c.ts"]);
  expect(folderFiles(undefined)).toEqual([]);
});
