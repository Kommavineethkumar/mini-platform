// @vitest-environment happy-dom
// Opt-in only: tools/e2e/project-move.e2e.mjs supplies two ordinary users of its disposable destination Portal.
import { act } from "preact/test-utils";
import { render } from "preact";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { Ctx } from "../src/core";

const shell = vi.hoisted(() => ({
  mini: {
    context: {} as Ctx, view: { id: "mine", params: {} as object },
    portal: { request: vi.fn() }, request: vi.fn(),
    on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {},
    kv: { get: async () => undefined }, sidebar: { on: () => () => {}, set: async () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  },
}));
vi.mock("@mini/sdk", async original => ({ ...await original<object>(), mini: shell.mini }));

type Actor = { token: string; id: string; name: string };
type Fixture = { base: string; org: string; workspace: string; project: string; projectName: string; startWs: string;
  startProject: string; decoy: string; task: string; title: string; mapped: Actor; peer: Actor; posted: string; reply?: string };
const input = process.env.MINI_PROJECT_MOVE_MEMBER_FIXTURE;
const must = <T,>(value: T | null | undefined, what = "value"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

it.skipIf(!input)("continues the exact imported assignment with a separate destination teammate", async () => {
  const fixture = JSON.parse(must(input, "member fixture")) as Fixture;
  const base = new URL(fixture.base);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port || base.pathname !== "/" ||
    base.username || base.password || base.search || base.hash || !fixture.mapped.token || !fixture.peer.token ||
    fixture.mapped.id === fixture.peer.id || fixture.mapped.token === fixture.peer.token ||
    ![fixture.org, fixture.workspace, fixture.project, fixture.startWs, fixture.startProject, fixture.task, fixture.decoy]
      .every(id => /^[\w-]+$/.test(id))) throw new Error("A disposable two-person loopback fixture is required.");
  const root = document.createElement("div");
  document.body.append(root);
  const readComments: string[] = [];
  const writes: { actor: string; path: string; body: unknown }[] = [];
  const active = (actor: Actor) => `fixture-${actor.id}`;
  const account = (actor: Actor, workspace: string, project: string): Ctx =>
    ({ account: active(actor), org: fixture.org, workspace: `${active(actor)}/${workspace}`, project });
  const route = `tasks/${fixture.task}/comments`;
  let parentId: string | undefined;
  function signIn(actor: Actor) {
    // Only the renderer→Shell transport is stubbed. Reads and the allowed explicit comments go to the fixture Portal.
    const request = async (accountId: string, method: string, path: string, body?: unknown) => {
      expect(accountId).toBe(active(actor));
      if (method !== "GET") {
        const rootPost = actor === fixture.mapped && writes.length === 0;
        const replyPost = actor === fixture.peer && writes.length === 1 && fixture.reply !== undefined && parentId !== undefined;
        if (method !== "POST" || path !== route || (!rootPost && !replyPost)) throw new Error("Unexpected fixture mutation");
        expect(body).toEqual(rootPost
          ? { body: fixture.posted, via: undefined }
          : { body: fixture.reply, via: undefined, parentId });
        writes.push({ actor: actor.id, path, body });
      }
      const target = new URL(`/portal/v1/${path}`, base);
      if (target.origin !== base.origin || !target.pathname.startsWith("/portal/v1/")) throw new Error("Unexpected fixture route");
      const result = await fetch(target, { method, body: body === undefined ? undefined : JSON.stringify(body),
        headers: { Authorization: `Bearer ${actor.token}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(3500), redirect: "error" });
      if (!result.ok) throw new Error(`Fixture ${method} ${target.pathname}: ${result.status}`);
      if (method === "GET" && path === route) readComments.push(actor.id);
      const value = await result.json();
      if (method === "POST" && path === route && actor === fixture.mapped) {
        expect(value.comment).toMatchObject({ taskId: fixture.task, author: { id: actor.id }, body: fixture.posted });
        expect(value.comment.id).toMatch(/^[\w-]+$/);
        parentId = value.comment.id;
      }
      return value;
    };
    shell.mini.portal.request.mockImplementation(request);
    shell.mini.request.mockImplementation((method: string, path: string, body: unknown) => {
      const prefix = `/api/v1/portal/${encodeURIComponent(active(actor))}/`;
      if (!path.startsWith(prefix)) throw new Error("Unexpected fixture account route");
      return request(active(actor), method, path.slice(prefix.length), body);
    });
  }
  const mount = (ctx: Ctx, view: string, params: object = {}) => act(() => {
    render(null, root);
    shell.mini.context = ctx;
    shell.mini.view = { id: view, params };
    render(<App />, root);
  });
  const comments = () => [...root.querySelectorAll(".cm-body")].map(node => node.textContent);
  const one = (label: string) => root.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  const openAssignment = async () => {
    signIn(fixture.mapped);
    shell.mini.ui.openView.mockClear();
    await mount(account(fixture.mapped, fixture.startWs, fixture.startProject), "mine");
    const rows = () => [...root.querySelectorAll<HTMLButtonElement>("button.mine")]
      .filter(row => row.querySelector(".mine-title")?.textContent === fixture.title);
    await vi.waitFor(() => expect(rows()).toHaveLength(2), { timeout: 3500 });
    const matching = rows().filter(row => row.querySelector(".mine-meta")?.textContent?.startsWith(`${fixture.projectName} ·`));
    expect(matching).toHaveLength(1);
    const writesBefore = writes.length;
    await act(() => must(matching[0], "matching row").click());
    const [opening] = shell.mini.ui.openView.mock.calls[0] ?? [];
    expect(shell.mini.ui.openView).toHaveBeenCalledExactlyOnceWith({
      view: "main", context: account(fixture.mapped, fixture.workspace, fixture.project), params: { task: fixture.task },
    });
    await mount(opening.context, opening.view, opening.params);
    await vi.waitFor(() => expect(one("Write a comment")).not.toBeNull(), { timeout: 3500 });
    expect(one("Task title")?.value).toBe(fixture.title);
    expect(writes).toHaveLength(writesBefore);
  };
  try {
    await openAssignment();
    await vi.waitFor(() => expect(root.textContent).toContain("No comments yet."), { timeout: 3500 });
    expect(writes).toEqual([]);
    await act(() => {
      const field = must(one("Write a comment"), "comment field");
      field.value = fixture.posted;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const send = root.querySelector<HTMLButtonElement>('button[aria-label="Post comment"]');
    expect(send?.disabled).toBe(false);
    await act(() => must(send, "post button").click());
    await vi.waitFor(() => expect(comments()).toEqual([fixture.posted]), { timeout: 3500 });
    expect(writes).toEqual([{ actor: fixture.mapped.id, path: route, body: { body: fixture.posted, via: undefined } }]);

    await act(() => render(null, root));
    signIn(fixture.peer);
    await mount(account(fixture.peer, fixture.workspace, fixture.project), "main", { task: fixture.task });
    await vi.waitFor(() => expect(comments()).toEqual([fixture.posted]), { timeout: 3500 });
    expect(root.querySelector(".cm-head b")?.textContent).toBe(fixture.mapped.name);
    expect(writes).toHaveLength(1);
    expect(readComments).toContain(fixture.mapped.id);
    expect(readComments.at(-1)).toBe(fixture.peer.id);
    const reply = fixture.reply;
    if (reply === undefined) return;

    const parentRow = [...root.querySelectorAll(".cm")].find(row => row.querySelector(".cm-body")?.textContent === fixture.posted);
    const replyButton = [...(parentRow?.querySelectorAll("button") ?? [])].find(button => button.textContent === "Reply");
    expect(replyButton?.disabled).toBe(false);
    await act(() => must(replyButton, "reply button").click());
    await vi.waitFor(() => {
      const context = root.querySelector("#ts-reply-context");
      expect(context?.textContent).toContain(fixture.mapped.name);
      expect(context?.textContent).toContain(fixture.posted);
    }, { timeout: 3500 });
    expect(writes).toHaveLength(1);
    await act(() => {
      const field = must(one("Write a comment"), "comment field");
      field.value = reply;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const sendReply = root.querySelector<HTMLButtonElement>('button[aria-label="Post comment"]');
    expect(sendReply?.disabled).toBe(false);
    await act(() => must(sendReply, "post button").click());
    await vi.waitFor(() => expect(comments()).toEqual([fixture.posted, fixture.reply]), { timeout: 3500 });
    expect(one("Write a comment")?.value).toBe("");
    expect(writes[1]).toEqual({ actor: fixture.peer.id, path: route, body: { body: fixture.reply, via: undefined, parentId } });

    await act(() => render(null, root));
    await openAssignment();
    await vi.waitFor(() => expect(comments()).toEqual([fixture.posted, fixture.reply]), { timeout: 3500 });
    const nestedRow = [...root.querySelectorAll(".cm")].find(row => row.querySelector(".cm-body")?.textContent === fixture.reply);
    expect(nestedRow?.querySelector(".cm-head b")?.textContent).toBe(fixture.peer.name);
    expect(nestedRow?.querySelector("small")?.textContent).toBe(`Reply to ${fixture.mapped.name}`);
    expect(readComments.at(-1)).toBe(fixture.mapped.id);
    expect(writes).toHaveLength(2);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
}, 18000);
