// @vitest-environment happy-dom
// A line given to a bot, by keyboard alone: the buttons that go when they are pressed leave the keyboard where the person was.
import type { Message } from "@mini/types";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { BotForm, BotNote, GiveChip, GivenMark } from "../src/BotLine";
import type { Given } from "../src/bots";
import type { BotLines } from "../src/useBots";

const KEY = "m1:0", bot = { address: "bot:u1/b1" as never, name: "Scout", mine: true };
const given: Given = { task: "t1", bot: bot.address, name: "Scout", job: "reply", words: "Which day?", at: 1 };
const lines = (x: Partial<BotLines>): BotLines => ({ bots: [bot], usual: bot, preferred: null, shared: false, given: new Map(), look: () => ({ state: "done", notes: "", report: { text: "Reply: Friday.", at: 2 } }), giving: null, typed: new Map(), give: () => {}, undo: () => {}, see: () => {}, forget: () => {}, suggests: () => false, ...x });
const message = { id: "m1", body: "Which day?", from: "user:a", at: 1 } as unknown as Message;
const root = document.createElement("div");
document.body.appendChild(root);
afterEach(() => { act(() => render(null, root)); });
const button = (name: RegExp) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
const press = (b: HTMLElement | undefined) => { if (!b) throw new Error("no button"); b.focus(); act(() => b.click()); };

it("giving a line to the usual bot keeps the keyboard on the message", () => {
  const give = vi.fn(() => show({ giving: { key: KEY, name: "Scout" } as never }));
  const show = (x: Partial<BotLines>): void => render(<ol><li data-id="m1" tabIndex={-1}><GiveChip at={KEY} words="Which day?" job="reply" m={message} who="Asha" names={{}} bots={lines({ give, ...x })} /></li></ol>, root);
  act(() => show({}));
  press(button(/Give to Scout/));
  expect(give).toHaveBeenCalledTimes(1);
  expect(button(/Give to Scout/)).toBeUndefined();
  expect(document.activeElement).toBe(root.querySelector("li"));
});

it("closing what a bot wrote goes to the mark that opens it again", () => {
  const see = vi.fn(() => show(false));
  const show = (open: boolean): void => render(<ol><li data-id="m1" tabIndex={-1}><GivenMark at={KEY} g={{ ...given, seen: open ? "" : "done:2" }} bots={lines({ see })} />{open && <BotNote at={KEY} g={given} bots={lines({ see })} canUse onUse={() => {}} />}</li></ol>, root);
  act(() => show(true));
  press(button(/Close this note/));
  expect(root.querySelector("aside")).toBeNull();
  expect(document.activeElement).toBe(button(/Scout is done/));
});

it("what a bot gets can be read to its end with the keys", () => {
  act(() => render(<BotForm at={KEY} words="Which day?" job="reply" m={message} who="Asha" names={{}} bots={lines({})} onDone={() => {}} />, root));
  const box = root.querySelector<HTMLElement>(".brief-bot-gets > div");
  expect([box?.tabIndex, box?.getAttribute("aria-label")]).toEqual([0, "What Scout gets"]);
});
