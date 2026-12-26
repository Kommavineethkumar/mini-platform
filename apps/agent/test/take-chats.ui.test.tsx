// @vitest-environment happy-dom
// An export of chats handed over by Mini's "Bring something in": the import window opens with it, once, and adds nothing by itself.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { BroughtFile } from "@mini/bring/drop";
import { ImportChatsDialog } from "../src/ui/ImportChats";
import { takeChats } from "../src/ui/takeChats";

afterEach(() => { document.body.innerHTML = ""; });

type S = { ready: boolean; importChats?: boolean; broughtChats?: BroughtFile[]; convs: unknown[] };
function heard() {
  const c = { state: { ready: false, convs: [] } as S, set(p: Partial<S>) { Object.assign(c.state, p); } };
  let answer: (v: unknown) => unknown = () => undefined;
  takeChats({ handle: (_name: string, fn: (v: unknown) => unknown) => { answer = fn; return () => {}; } }, c as never);
  return { c, bring: (id: string) => answer({ id, file: new File(["[]"], "conversations.json") }) };
}

it("waits until the chats are read, opens the window with the file, and says when one is open already", () => {
  const { c, bring } = heard();
  expect(bring("1")).toEqual({ taken: false, later: true });
  c.state.ready = true;
  expect(bring("1")).toEqual({ taken: true });
  expect(bring("1")).toEqual({ taken: true });
  expect(c.state.importChats).toBe(true);
  expect(c.state.broughtChats?.map((f) => f.path)).toEqual(["conversations.json"]);
  expect(bring("2")).toMatchObject({ taken: false, why: "Finish or close what is open in Agent first." });
});

it("the window reads what it was opened with and shows it before anything is added", async () => {
  const kv = { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined), list: vi.fn(async () => []), delete: vi.fn(async () => undefined) };
  const c = { mini: { context: {} }, state: { convs: [] }, set: vi.fn(), store: { kv, listConversations: async () => [] } };
  const chats = [{ uuid: "u1", name: "Soup for six", chat_messages: [{ sender: "human", text: "Hello" }] }];
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => { render(<ImportChatsDialog c={c as never} brought={[{ file: new File([JSON.stringify(chats)], "conversations.json"), path: "conversations.json" }]} onClose={() => {}} />, host); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("1 chat you can add from Claude"));
  expect(document.body.textContent).toContain("Add 1 chat");
  expect(kv.set).not.toHaveBeenCalled();
  // What the file holds and what a search finds are said by lines that were there before.
  const said = () => [...document.querySelectorAll('.ag-imp [role="status"].sr-only')].map((el) => el.textContent);
  expect(said()).toEqual(["1 chat you can add from Claude", ""]);
  const lines = [...document.querySelectorAll('.ag-imp [role="status"].sr-only')], search = document.querySelector<HTMLInputElement>('.ag-imp input[type="search"]');
  if (!search) throw new Error("no search");
  await act(async () => { search.value = "stew"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(lines[1]?.textContent).toBe("No chat is named “stew”.");
  await act(async () => { search.value = "soup"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(lines[1]?.textContent).toBe("1 chat found");
  render(null, host);
});
