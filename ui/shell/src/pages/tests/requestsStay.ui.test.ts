// @vitest-environment happy-dom
// The request a person is reading stays the one its buttons answer. Before, with nothing picked, the page showed whatever stood
// first in the list, which is ordered by what expires first: a request that arrived and expired sooner, or the shown one ending,
// put another request in its place, right under the pointer on Allow once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../../api/client";
import { pendingRequests } from "../../state";
import { keepClearBoxes } from "../../state/keepClear";
import { CLICK_GUARD_MS } from "../../state/trustModel";
import { RequestsPage } from "../requests";

const req = (id: string, inMin: number, o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", action: "notes.create.v1", actor: { kind: "external", agentId: id, name: id } as ApprovalRequest["actor"], summary: `Ask ${id}`,
  detail: {}, risk: "low", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + inMin * 60_000, routedTo: "user", ...o,
});

let list: ApprovalRequest[] = [];
let root: HTMLElement;
let decide: ReturnType<typeof vi.fn>;
beforeEach(() => {
  list = [req("a", 5), req("b", 6), req("c", 7)];
  vi.spyOn(api, "requests").mockImplementation(async () => [...list]);
  decide = vi.fn(async (id: string, d: string) => {
    list = list.map((r) => (r.id === id ? { ...r, status: d === "deny" ? "denied" : "allowed", decision: d, decidedAt: Date.now() } as ApprovalRequest : r));
    return list.find((r) => r.id === id) as ApprovalRequest;
  });
  vi.spyOn(api, "decide").mockImplementation(decide as unknown as typeof api.decide);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); pendingRequests.value = []; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const guard = () => act(async () => { await new Promise((r) => setTimeout(r, CLICK_GUARD_MS + 30)); });
const open = async (params: Record<string, unknown> = {}) => { act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {}, params } as never), root); }); await flush(); };
/** The host's list changed: the shell store hears it and the page reads again. */
const push = async (next: ApprovalRequest[]) => { list = next; await act(async () => { pendingRequests.value = next.filter((r) => r.status === "pending"); }); await flush(); };
const shown = () => root.querySelector("h2.t-title")?.textContent;
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const press = async (text: string) => { await act(async () => { button(text)?.click(); }); await flush(); };
const row = (id: string) => root.querySelector<HTMLButtonElement>(`button.row[data-request="${id}"]`);
const pick = async (id: string) => { await act(async () => { row(id)?.click(); }); await flush(); };
const tab = async (name: string) => { await act(async () => { [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === name)?.click(); }); await flush(); };

describe("the request being read", () => {
  it("stays when one that expires sooner arrives, and Allow once answers it", async () => {
    await open();
    expect(shown()).toBe("Ask a");
    await guard();
    await push([...list, req("new", 1)]);
    expect([...root.querySelectorAll<HTMLElement>("button.row")].map((b) => b.dataset.request)).toEqual(["new", "a", "b", "c"]);
    expect(shown()).toBe("Ask a");
    expect(row("a")?.getAttribute("aria-current")).toBe("true");
    expect(row("a")?.tabIndex).toBe(0);
    await press("Allow once");
    expect(decide.mock.calls.map((c) => c[0])).toEqual(["a"]);
  });

  it("stays, with how it ended and no buttons, when it runs out or is answered somewhere else", async () => {
    for (const end of [{ status: "expired" }, { status: "allowed", decision: "allow_once", decidedBy: "phone" }] as Partial<ApprovalRequest>[]) {
      list = [req("a", 5), req("b", 6)];
      await open();
      await guard();
      await push(list.map((r) => (r.id === "a" ? { ...r, ...end, decidedAt: Date.now() } : r)));
      expect(row("a")).toBeNull();
      expect(shown()).toBe("Ask a");
      expect(button("Allow once")).toBeUndefined();
      expect(button("Don't allow")).toBeUndefined();
      await pick("b");
      expect(shown()).toBe("Ask b");
      act(() => { render(null, root); });
    }
  });

  it("gives way to nothing, not to another request, when the host no longer lists it", async () => {
    await open();
    await push(list.filter((r) => r.id !== "a"));
    expect(shown()).toBeUndefined();
    expect(root.textContent).toContain("Select a request");
    // The countdown's next tick brings no other request in either.
    await act(async () => { await new Promise((r) => setTimeout(r, 1100)); });
    expect(shown()).toBeUndefined();
    await pick("c");
    expect(shown()).toBe("Ask c");
  });

  it("stays the picked one, and the first of the list again on the other tab and back", async () => {
    await open();
    await pick("c");
    await push([...list, req("new", 1)]);
    expect(shown()).toBe("Ask c");
    await tab("Decided");
    await tab("Waiting");
    expect(shown()).toBe("Ask new");
  });

  it("stays the one picked while an answer to another is still on its way", async () => {
    await open();
    await guard();
    let land: () => void = () => {};
    decide.mockImplementationOnce((id: string) => new Promise((done) => { land = () => { list = list.filter((r) => r.id !== id); done({ ...req(id, 5), status: "allowed" }); }; }));
    await press("Allow once");
    await pick("c");
    await act(async () => { land(); });
    await flush();
    expect(row("a")).toBeNull();
    expect(shown()).toBe("Ask c");
  });

  it("on Decided, stays when another decision arrives", async () => {
    const past = (id: string, ago: number) => req(id, -1, { status: "denied", decision: "deny", decidedAt: Date.now() - ago } as Partial<ApprovalRequest>);
    list = [req("a", 5), past("old", 60_000)];
    await open();
    await tab("Decided");
    expect(shown()).toBe("Ask old");
    await push([req("a", 5), past("old", 60_000), past("newer", 0)]);
    expect(shown()).toBe("Ask old");
  });
});

describe("right after an answer", () => {
  it("shows the next request, and a second press meant for the first answers nothing", async () => {
    await open();
    await guard();
    await press("Allow once");
    expect(shown()).toBe("Ask b");
    await press("Allow once");
    await press("Don't allow");
    expect(decide.mock.calls.map((c) => c[0])).toEqual(["a"]);
    await guard();
    await press("Don't allow");
    expect(decide.mock.calls.map((c) => c.slice(0, 2))).toEqual([["a", "allow_once"], ["b", "deny"]]);
  });

  it("never shows the answered one as waiting again before the host's list catches up", async () => {
    await open();
    await guard();
    let settle: (rs: ApprovalRequest[]) => void = () => {};
    vi.mocked(api.requests).mockImplementationOnce(() => new Promise((r) => { settle = r; }));
    await press("Allow once");
    expect(shown()).toBe("Ask b");
    await act(async () => { settle([...list]); });
    await flush();
    expect(shown()).toBe("Ask b");
  });

  it("keeps the next one when a request that expires sooner arrives just then", async () => {
    await open();
    await guard();
    await press("Allow once");
    expect(shown()).toBe("Ask b");
    await push([...list, req("new", 1)]);
    expect(shown()).toBe("Ask b");
  });
});

describe("the buttons that allow", () => {
  it("wait half a second on a request that just came into view; Don't allow does not", async () => {
    await open();
    expect(button("Allow once")?.disabled).toBe(true);
    expect(button("Don't allow")?.disabled).toBe(false);
    await guard();
    expect(button("Allow once")?.disabled).toBe(false);
    // The countdown's tick and a read that changes nothing do not start the wait again.
    await push([...list]);
    expect(button("Allow once")?.disabled).toBe(false);
  });

  it("wait again when what the request asks for changes in place", async () => {
    await open();
    await guard();
    await push(list.map((r) => (r.id === "a" ? { ...r, summary: "Ask a, but more" } : r)));
    expect(shown()).toBe("Ask a, but more");
    expect(button("Allow once")?.disabled).toBe(true);
    await guard();
    expect(button("Allow once")?.disabled).toBe(false);
  });

  it("a question's answer waits too once it took another request's place", async () => {
    list = [req("a", 5), req("q", 6, { kind: "question", summary: "Ask q", detail: { prompt: "Which?", choices: [{ id: "x", label: "X" }] } as ApprovalRequest["detail"] })];
    await open();
    await guard();
    await press("Allow once");
    expect(shown()).toBe("Ask q");
    expect(button("Send answer")?.disabled).toBe(true);
    expect(button("Cancel the question")?.disabled).toBe(true);
    await guard();
    expect(button("Send answer")?.disabled).toBe(false);
  });
});

describe("the bar with the buttons", () => {
  it("is kept clear of Mini's notices while the request waits, and let go once nothing there can be pressed", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ left: 635, top: 765, width: 640, height: 52, right: 1275, bottom: 817, x: 635, y: 765, toJSON: () => ({}) }) as DOMRect);
    await open();
    expect(keepClearBoxes()).toEqual([{ x: 635, y: 765, w: 640, h: 52, r: 0 }]);
    await guard();
    await press("Allow once");
    expect(shown()).toBe("Ask b");
    expect(keepClearBoxes()).toHaveLength(1);
    await push(list.map((r) => (r.id === "b" ? { ...r, status: "expired" } as ApprovalRequest : r)));
    expect(shown()).toBe("Ask b");
    expect(keepClearBoxes()).toEqual([]);
  });
});
