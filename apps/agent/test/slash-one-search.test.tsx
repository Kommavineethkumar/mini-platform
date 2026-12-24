// @vitest-environment happy-dom
// "/" belongs to one search at a time. With a side panel's find box on the page it goes there; with none, it opens Find in this chat.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { FindInChat } from "../src/ui/FindInChat";
import { useSlashFind } from "../src/ui/slashFind";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

function Side({ box }: { box: boolean }) { useSlashFind("Search notes"); return box ? <input aria-label="Search notes" /> : <p>Notes</p>; }
const show = (box: boolean) => act(() => { render(<><Side box={box} /><FindInChat target={() => null} chatId="c" /></>, root); });
const slash = () => act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });
const inputs = () => [...root.querySelectorAll("input")].length;

it("goes to the side panel's box, and the chat's search stays closed", async () => {
  await show(true);
  await slash();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Search notes");
  expect(inputs()).toBe(1);
});

it("opens the chat's search when the panel shows no box", async () => {
  await show(false);
  await slash();
  expect(inputs()).toBe(1);
});
