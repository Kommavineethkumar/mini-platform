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
  startProject: string; decoy: string; task: string; title: string; mapped: Actor; peer: Actor; posted: string };
const input = process.env.MINI_PROJECT_MOVE_MEMBER_FIXTURE;

it.skipIf(!input)("continues the exact imported assignment and shows one reply to a separate destination teammate", async () => {
  const fixture = JSON.parse(input!) as Fixture;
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
  function signIn(actor: Actor) {
    // Only the renderer→Shell transport is stubbed; every GET and the one intentional comment traverse the real loopback Portal.
    const request = async (accountId: string, method: string, path: string, body?: unknown) => {
      expect(accountId).toBe(active(actor));
      if (method !== "GET") {
        if (actor !== fixture.mapped || method !== "POST" || path !== route || writes.length)
          throw new Error("Unexpected additional fixture mutation");
        writes.push({ actor: actor.id, path, body });
      }
      const target = new URL(`/portal/v1/${path}`, base);
      if (target.origin !== base.origin || !target.pathname.startsWith("/portal/v1/")) throw new Error("Unexpected fixture route");
      const result = await fetch(target, { method, body: body === undefined ? undefined : JSON.stringify(body),
        headers: { Authorization: `Bearer ${actor.token}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(3500), redirect: "error" });
      if (!result.ok) throw new Error(`Fixture ${method} ${target.pathname}: ${result.status}`);
      if (method === "GET" && path === route) readComments.push(actor.id);
      return result.json();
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
  try {
    signIn(fixture.mapped);
    await mount(account(fixture.mapped, fixture.startWs, fixture.startProject), "mine");
    const rows = () => [...root.querySelectorAll<HTMLButtonElement>("button.mine")]
      .filter(row => row.querySelector(".mine-title")?.textContent === fixture.title);
    await vi.waitFor(() => expect(rows()).toHaveLength(2), { timeout: 3500 });
    const matching = rows().filter(row => row.querySelector(".mine-meta")?.textContent?.startsWith(`${fixture.projectName} ·`));
    expect(matching).toHaveLength(1);
    expect(writes).toEqual([]);
    await act(() => matching[0]!.click());
    const [opening] = shell.mini.ui.openView.mock.calls[0] ?? [];
    expect(shell.mini.ui.openView).toHaveBeenCalledExactlyOnceWith({
      view: "main", context: account(fixture.mapped, fixture.workspace, fixture.project), params: { task: fixture.task },
    });
    expect(writes).toEqual([]);
    await mount(opening.context, opening.view, opening.params);
    await vi.waitFor(() => expect(one("Write a comment")).not.toBeNull(), { timeout: 3500 });
    await vi.waitFor(() => expect(root.textContent).toContain("No comments yet."), { timeout: 3500 });
    expect(one("Task title")?.value).toBe(fixture.title);
    expect(writes).toEqual([]);
    await act(() => {
      const field = one("Write a comment")!;
      field.value = fixture.posted;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const send = root.querySelector<HTMLButtonElement>('button[aria-label="Post comment"]');
    expect(send?.disabled).toBe(false);
    await act(() => send!.click());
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
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
}, 18000);
