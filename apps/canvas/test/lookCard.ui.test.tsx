// @vitest-environment happy-dom
// The card a frame's mark opens while teammates were asked to look at it, and the list of people to ask (LookCard.tsx): what each
// person is offered, that nothing typed is lost, and that someone who may only view the board is offered nothing.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Askable } from "../src/asks";
import { summaryWords, type Look, type Round } from "../src/frameLooks";
import { AskForLook, LookCard } from "../src/LookCard";
import type { ShapeId } from "../src/model";

const F = "abc:1" as ShapeId, ASHA = "usr_asha", BEN = "usr_ben", CHEN = "usr_chen";
const look = (over: Partial<Look>): Look => ({ says: "good", line: "", earlier: false, at: 2, ...over });
const round = (ben?: Look, chen?: Look, over: Partial<Round> = {}): Round => ({
  frame: F, by: ASHA, byName: "Asha", at: Date.now(), pending: false, print: "1:a", note: "n1", changed: false,
  people: [{ id: BEN, name: "Ben", ...(ben ? { look: ben } : {}) }, { id: CHEN, name: "Chen", ...(chen ? { look: chen } : {}) }], ...over,
});
const host = document.createElement("div");
document.body.append(host);
afterEach(() => { act(() => render(null, host)); document.body.replaceChildren(host); });
const card = () => document.querySelector<HTMLElement>('[role="dialog"]');
const buttons = () => [...(card()?.querySelectorAll("button") ?? [])].map((b) => b.textContent?.trim());
const press = async (name: string) => { const b = [...(card()?.querySelectorAll("button") ?? [])].find((x) => x.textContent?.trim() === name); if (!b) throw new Error(`no ${name} in ${buttons().join(", ")}`); await act(async () => { b.click(); }); await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const type = async (el: HTMLInputElement, text: string) => { el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); };

function show(r: Round, me: string, over: Partial<Parameters<typeof LookCard>[0]> = {}) {
  const did = { answer: vi.fn(async () => true), again: vi.fn(async () => null), tell: vi.fn(async () => {}), openComments: vi.fn(), agree: vi.fn(), change: vi.fn(), onClose: vi.fn() };
  const drafts = over.drafts ?? new Map<ShapeId, string>();
  act(() => render(<LookCard key={Math.random()} x={0} y={0} round={r} name="Checkout" says={summaryWords(r, me)} me={me} canEdit online comments={0} untold={false} {...did} {...over} drafts={drafts} />, host));
  return { ...did, drafts };
}

it("asks whoever is asked for their look, and offers the others nothing they cannot do", async () => {
  const ben = show(round(), BEN);
  expect(card()?.getAttribute("aria-label")).toBe("Who looked at “Checkout”");
  expect(card()?.textContent).toContain("0 of 2 looked");
  expect([...(card()?.querySelectorAll("li") ?? [])].map((x) => x.textContent)).toEqual(["BBen (you)Has not looked yet", "CChenHas not looked yet"]);
  expect(buttons()).toEqual(["Looks good", "Needs changes…", "Change the mark…"]);
  await press("Looks good");
  expect(ben.answer).toHaveBeenCalledWith("good", "");
  // Whoever asked waits; there is no answer for them to give.
  show(round(), ASHA);
  expect(buttons()).toEqual(["Change the mark…"]);
  // Someone who may only look sees every word of it and no button that would fail.
  show(round(), BEN, { canEdit: false });
  expect(card()?.textContent).toContain("Your access is view only, so you cannot answer here.");
  expect(buttons()).toEqual([]);
  show(round(look({ says: "changes", line: "Bigger button" })), "usr_vic", { canEdit: false, untold: true });
  expect(card()?.textContent).toContain("Bigger button");
  expect(buttons()).toEqual([]);
});

it("keeps what was typed when it is closed with Escape, and sends it with the answer", async () => {
  const r = round(), first = show(r, BEN);
  await press("Needs changes…");
  const field = card()?.querySelector("input");
  if (!field) throw new Error("no field");
  expect(document.activeElement).toBe(field);
  await type(field, "The total is wrong");
  await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect([first.onClose.mock.calls.length, first.answer.mock.calls.length]).toEqual([1, 0]);
  // Opened again later: the words are there.
  const later = show(r, BEN, { drafts: first.drafts });
  expect(card()?.querySelector("input")?.value).toBe("The total is wrong");
  await press("Say it needs changes");
  expect(later.answer).toHaveBeenCalledWith("changes", "The total is wrong");
  expect(later.drafts.size).toBe(0);
});

it("offers Agreed once everyone said it looks good, and asking again once the frame changed after an answer", async () => {
  const all = show(round(look({}), look({ chat: true })), ASHA, { comments: 2 });
  expect(card()?.textContent).toContain("Both looked, looks good to all");
  expect(buttons()).toEqual(["2 comments are still open", "Mark as agreed", "Change the mark…"]);
  await press("Mark as agreed");
  await press("2 comments are still open");
  expect([all.agree.mock.calls.length, all.openComments.mock.calls.length]).toEqual([1, 1]);

  const changed = round(look({ says: "changes", earlier: true }), undefined, { changed: true }), some = show(changed, ASHA);
  expect(card()?.textContent).toContain("Needs changes, earlier version");
  expect(card()?.textContent).toContain("It has changed since.");
  await press("Ask again");
  expect(some.again).toHaveBeenCalledOnce();
  expect(show(changed, ASHA, { online: false }) && card()?.textContent).toContain("You are offline.");
  // Nobody has said anything yet: they look at it as it is now, and are not called a second time.
  show(round(undefined, undefined, { changed: true }), ASHA);
  expect(buttons()).toEqual(["Change the mark…"]);
});

it("offers to ask again only where there is somebody else to ask, and says who asked", async () => {
  const mine = round(look({ says: "changes", earlier: true }), undefined, { changed: true });
  // Only Ben's own answer is to an earlier version: he looks again, and there is nobody for him to ask again.
  show(mine, BEN);
  expect(buttons()).toEqual(["Looks good", "Needs changes…", "Change the mark…"]);
  show(mine, CHEN);
  expect(buttons()).toContain("Ask again");
  show(round(undefined, undefined, { sender: { id: BEN, name: "Ben" } }), CHEN);
  expect(card()?.querySelector(".look-by")?.textContent).toMatch(/^Asked by Asha and Ben, just now\.$/);
  show(round(undefined, undefined, { sender: { id: BEN, name: "Ben" } }), ASHA);
  expect(card()?.querySelector(".look-by")?.textContent).toMatch(/^Asked by you and Ben, /);
});

it("keeps who is in somebody else's round, and counts only who is told", async () => {
  const people: Askable[] = [{ person: { id: BEN, name: "Ben" }, label: "Ben" }, { person: { id: "usr_dana", name: "Dana" }, label: "Dana" }], ask = vi.fn(async (): Promise<string | null> => null);
  act(() => render(<AskForLook name="Checkout" where="Launch" people={people} load={() => {}} online was={[{ id: BEN, name: "Ben" }]} stays tells={(p) => p.filter((x) => x.id !== BEN)} ask={ask} onClose={() => {}} />, host));
  const [ben, dana] = [...(card()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])], go = () => card()?.querySelector<HTMLButtonElement>("button.primary");
  expect([ben?.checked, ben?.disabled, dana?.disabled, go()?.disabled]).toEqual([true, true, false, true]);
  await act(async () => { dana?.click(); });
  expect([go()?.textContent?.trim(), go()?.disabled]).toEqual(["Ask", false]);
});

it("says that they were not told, and tells them", async () => {
  const p = show(round(), ASHA, { untold: true });
  expect(card()?.textContent).toContain("They have not been told yet.");
  await press("Tell them");
  expect(p.tell).toHaveBeenCalledOnce();
});

it("lists who can be asked, says who will be told, and keeps the choice when it did not go", async () => {
  const people: Askable[] = [{ person: { id: BEN, name: "Ben" }, label: "Ben" }, { person: { id: CHEN, name: "Chen" }, label: "Chen" }];
  const load = vi.fn(), onClose = vi.fn(), ask = vi.fn(async (): Promise<string | null> => "This could not be saved.");
  const put = (p: Parameters<typeof AskForLook>[0]["people"], was: { id: string; name: string }[] = []) => act(() => render(<AskForLook name="Checkout" where="Launch" people={p} load={load} online was={was} stays={false} tells={(p) => p} ask={ask} onClose={onClose} />, host));
  put(null);
  expect(load).toHaveBeenCalledOnce();
  expect(card()?.textContent).toContain("Finding the people here…");
  put("failed");
  expect(card()?.textContent).toContain("could not be read");
  put(people);
  expect(card()?.querySelector("button.primary")?.hasAttribute("disabled")).toBe(true);
  for (const box of card()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? []) await act(async () => { box.click(); });
  expect(card()?.textContent).toContain("They are told in their inbox. Everyone on this board can see the answers.");
  await press("Ask 2 teammates");
  expect(ask).toHaveBeenCalledWith([{ id: BEN, name: "Ben" }, { id: CHEN, name: "Chen" }]);
  expect([card()?.querySelector('[role="alert"]')?.textContent, onClose.mock.calls.length, buttons().includes("Ask 2 teammates")]).toEqual(["This could not be saved.", 0, true]);
  ask.mockResolvedValue(null);
  await press("Ask 2 teammates");
  expect(onClose).toHaveBeenCalledOnce();
  act(() => render(null, host));
  put([]);
  expect(card()?.textContent).toContain("Nobody else in Launch can answer yet.");
});
