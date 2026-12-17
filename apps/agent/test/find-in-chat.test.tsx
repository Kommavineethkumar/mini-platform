// @vitest-environment happy-dom
// Find in this chat: "/" outside the message box opens a pill search; matches are counted and stepped through; Escape closes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it } from "vitest";
import { FindInChat, findHits, findPlaceholder, hitLine, openFindInChat, typingIn } from "../src/ui/FindInChat";

function thread() {
  const box = document.createElement("div");
  box.innerHTML = `<div data-item="a">Deploy the app</div><div data-item="b">Sure, deploying now</div><div data-item="c">Thanks</div>`;
  document.body.append(box);
  return box;
}

describe("find in this chat", () => {
  it("finds items by their text, ignoring case", () => {
    const box = thread();
    expect(findHits(box, "DEPLOY").map((el) => el.dataset.item)).toEqual(["a", "b"]);
    expect(findHits(box, "  ")).toEqual([]);
    box.remove();
  });

  it("hints how many messages it looks through", () => {
    expect(findPlaceholder(12)).toBe("Find in 12 messages");
    expect(findPlaceholder(1)).toBe("Find in 1 message");
    expect(findPlaceholder(0)).toBe("Find in this chat");
  });

  it("says where you are among the matches", () => {
    expect(hitLine("", 0, 0)).toBe("");
    expect(hitLine("x", 0, 0)).toBe("No matches");
    expect(hitLine("x", 1, 3)).toBe("2 of 3");
  });

  it("leaves / alone while typing", () => {
    const ta = document.createElement("textarea");
    const btn = document.createElement("button");
    expect(typingIn(ta)).toBe(true);
    expect(typingIn(btn)).toBe(false);
  });

  it("opens on /, counts matches, steps with Enter and closes on Escape", async () => {
    const box = thread();
    const root = document.createElement("div");
    document.body.append(root);
    await act(() => render(<FindInChat target={() => box} chatId="c1" />, root));
    expect(root.querySelector(".ag-find")).toBeNull();
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true })); });
    const input = root.querySelector<HTMLInputElement>(".ag-find-input")!;
    expect(input).not.toBeNull();
    input.value = "deploy";
    await act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.querySelector(".ag-find-count")!.textContent).toBe("1 of 2");
    expect(box.querySelector('[data-item="a"]')!.getAttribute("data-find-hit")).toBe("current");
    await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(root.querySelector(".ag-find-count")!.textContent).toBe("2 of 2");
    expect(box.querySelector('[data-item="b"]')!.getAttribute("data-find-hit")).toBe("current");
    await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(root.querySelector(".ag-find")).toBeNull();
    expect(box.querySelector("[data-find-hit]")).toBeNull();
    await act(() => { openFindInChat(); });
    expect(root.querySelector(".ag-find")).not.toBeNull();
    box.remove();
  });
});

describe("find in this chat: who said it", () => {
  it("keeps your messages or the agent's answers only", () => {
    const box = document.createElement("div");
    box.innerHTML = `<div data-item="a"><div class="msg-user">deploy it</div></div><div data-item="b">deploying</div>`;
    expect(findHits(box, "deploy", "you").map((el) => el.dataset.item)).toEqual(["a"]);
    expect(findHits(box, "deploy", "agent").map((el) => el.dataset.item)).toEqual(["b"]);
    expect(findHits(box, "deploy").length).toBe(2);
  });
});

describe("find in this chat: highlights", () => {
  it("finds each place the words sit in the hits", async () => {
    const { matchRanges } = await import("../src/ui/FindInChat");
    const box = document.createElement("div");
    box.innerHTML = `<div data-item="a">Deploy, then deploy <b>again</b></div>`;
    document.body.append(box);
    const ranges = matchRanges([box.firstElementChild as HTMLElement], "deploy");
    expect(ranges.map((r) => r.toString())).toEqual(["Deploy", "deploy"]);
    box.remove();
  });
});

it("moves Find in Chat scope with arrow keys and keeps keyboard focus within the radio group", async () => {
  const box = document.createElement("div"), root = document.createElement("div");
  box.innerHTML = '<div data-item="user"><div class="msg-user">deploy mine</div></div><div data-item="agent-a">deploy first</div><div data-item="agent-b">deploy again</div>';
  document.body.append(box, root);
  const radios = () => [...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
  const state = () => radios().filter(b => b.getAttribute("aria-checked") === "true").map(b => b.textContent);
  const count = () => root.querySelector('[role="status"]')?.textContent;
  const press = (key: string, extra: KeyboardEventInit = {}) => act(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
  });
  try {
    await act(() => { render(<FindInChat target={() => box} chatId="radio-test-chat" />, root); });
    await act(() => { openFindInChat(); });
    const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(() => {
      input.value = "deploy";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const [all, you, agent] = radios();
    expect(count()).toBe("1 of 3");
    all!.focus();
    await press("ArrowRight");
    expect(state()).toEqual(["You"]);
    expect(document.activeElement).toBe(you);
    expect(radios().map(b => b.tabIndex)).toEqual([-1, 0, -1]);
    expect(count()).toBe("1 of 1");
    expect(box.querySelector('[data-find-hit="current"]')?.getAttribute("data-item")).toBe("user");
    await press("ArrowDown", { ctrlKey: true });
    expect(state()).toEqual(["You"]);
    await press("ArrowDown");
    expect(state()).toEqual(["Agent"]);
    expect(document.activeElement).toBe(agent);
    expect(count()).toBe("1 of 2");
    await press("ArrowRight");
    expect(state()).toEqual(["All"]);
    expect(document.activeElement).toBe(all);
    await press("End");
    expect(state()).toEqual(["Agent"]);
    await act(() => { agent!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); });
    expect(document.activeElement).toBe(agent);
    await act(() => { you!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
    expect(document.activeElement).toBe(input);
    expect(state()).toEqual(["You"]);
    expect(input.value).toBe("deploy");
  } finally {
    await act(() => { render(null, root); }); root.remove(); box.remove();
  }
});
