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
