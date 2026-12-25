// The search bar asks an app for its whole list once, not at each pause in the typing (state/keptLists.ts).
import type { ActionInfo, InvokeRequest, InvokeResponse, MiniEvent } from "@mini/types";
import { expect, it, vi } from "vitest";
import { searchWorkspace } from "./crossSearch";
import { keptLists, LIST_KEPT_MS } from "./keptLists";

const action = (id: string, sideEffect = "none") => ({ id, appId: `dev.mini.${id.split(".")[0]}`, appName: id.split(".")[0], title: id, sideEffect }) as unknown as ActionInfo;
const TABS = "browser.tabs.list.v1", NOTES = "notes.search.v1", CLOSE = "browser.tabs.close.v1";
const ACTIONS = [action(TABS), action("browser.bookmarks.list.v1"), action(NOTES), action("schedule.events.list.v1"), action("reader.library.list.v1"), action(CLOSE, "local")];
const did = (id?: string): MiniEvent => ({ type: "activity.appended", at: 0, activity: { kind: "action.invoke", ...(id ? { action: id } : {}) } });

function bar() {
  let at = 1000, tabs = [{ id: "t1", title: "Budget sheet", url: "https://example.com/budget" }];
  const asked: string[] = [];
  const invoke = vi.fn(async (r: InvokeRequest): Promise<InvokeResponse> => {
    asked.push(r.action);
    const q = (r.input as { query?: string }).query;
    return { status: "ok", invocation: "i", output: r.action === TABS ? { tabs } : r.action === NOTES ? { notes: [{ id: "n1", title: `Note on ${q}` }] } : {} } as InvokeResponse;
  });
  const lists = keptLists(() => at);
  const search = async (q: string, workspace = "w1") => { asked.length = 0; const r = await searchWorkspace(q, ACTIONS, lists.through(invoke), { workspace } as never); return { asked: [...asked], titles: r.hits.map((h) => h.title) }; };
  return { lists, invoke, search, wait: (ms: number) => { at += ms; }, closeTab: () => { tabs = []; } };
}

it("asks for the words at each pause, and for whole lists only at the first", async () => {
  const b = bar();
  expect((await b.search("bud")).asked).toHaveLength(6); // the calendar is asked in two pieces
  const next = await b.search("budget");
  expect(next.asked).toEqual([NOTES]);
  expect(next.titles).toEqual(["Budget sheet", "Note on budget"]); // the same rows in the same order
});

it("asks again after a while, in another workspace, and once the bar forgets", async () => {
  const b = bar();
  await b.search("bud");
  expect((await b.search("budget", "w2")).asked).toHaveLength(6);
  b.wait(LIST_KEPT_MS);
  expect((await b.search("budget")).asked).toHaveLength(6);
  b.lists.forget();
  expect((await b.search("budget")).asked).toHaveLength(6);
});

it("a closed tab is gone at the next key: anything but a read drops what is kept", async () => {
  const b = bar();
  await b.search("bud");
  b.lists.heard(did(NOTES), ACTIONS);
  expect((await b.search("budg")).asked).toEqual([NOTES]);
  b.closeTab();
  b.lists.heard(did(CLOSE), ACTIONS);
  expect((await b.search("budget")).titles).toEqual(["Note on budget"]);
  b.lists.heard(did("some.unknown.v1"), ACTIONS);
  expect((await b.search("budget")).asked).toHaveLength(6);
  b.lists.heard(did(), ACTIONS);
  expect((await b.search("budget")).asked).toHaveLength(6);
});

it("keeps no failure, and no answer that was on its way when something changed", async () => {
  const lists = keptLists(() => 0);
  const r = { action: TABS, input: {} } as InvokeRequest;
  const no = vi.fn(async () => ({ status: "error" }) as unknown as InvokeResponse);
  await lists.through(no)(r); await lists.through(no)(r);
  expect(no).toHaveBeenCalledTimes(2);
  let answer!: (a: InvokeResponse) => void;
  const slow = vi.fn(() => new Promise<InvokeResponse>((ok) => { answer = ok; }));
  const on = lists.through(slow)(r);
  lists.forget();
  answer({ status: "ok", invocation: "i", output: {} } as InvokeResponse);
  await on;
  void lists.through(slow)(r);
  expect(slow).toHaveBeenCalledTimes(2);
});
