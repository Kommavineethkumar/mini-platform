// @vitest-environment happy-dom
// The team's own words in a comment: marked once, beside a mention and an address, and pressed to open the list.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const words = vi.hoisted(() => ({ open: vi.fn(), now: [{ id: "w:1", word: "NPI", means: "New product introduction" }] as { id: string; word: string; means: string }[] }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: { on: () => () => {}, words: { list: () => words.now, onChange: () => () => {}, open: words.open } } }));
import { CommentText } from "../src/LinkedText";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => { act(() => render(null, root)); });
const said = "@{u1} the NPI is at https://example.com/NPI and the NPI waits";
const show = () => act(() => { render(<p><CommentText text={said} people={[{ id: "u1", name: "Ana" }]} /></p>, root); });

it("marks a word once, and leaves the mention, the address and the text as they are", async () => {
  await show();
  expect(root.textContent).toBe("@Ana the NPI is at https://example.com/NPI and the NPI waits");
  const marks = [...root.querySelectorAll<HTMLElement>(".mini-word")];
  expect(marks.map((m) => m.textContent)).toEqual(["NPI"]);
  expect(root.querySelector("a")?.querySelector(".mini-word")).toBeNull();
  await act(() => marks[0]?.click());
  expect(words.open).toHaveBeenCalledWith("NPI");
});
it("is the plain text while there are no words", async () => {
  words.now = [];
  await show();
  expect(root.querySelector(".mini-word")).toBeNull();
  expect(root.textContent).toContain("the NPI is at");
});
