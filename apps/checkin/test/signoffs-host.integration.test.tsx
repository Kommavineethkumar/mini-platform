// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { render } from "preact";
import { act } from "preact/test-utils";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { key } from "../src/service";

const mocked = vi.hoisted(() => ({
  ctx: { workspace: "unused" },
  cap: vi.fn<(capability: string, op: string, args: Record<string, unknown>) => Promise<unknown>>(),
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    get context() { return mocked.ctx; },
    on: () => () => {},
    ui: { setTitle() {} },
    cap: mocked.cap,
    call: async () => ({ board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [] }),
  },
}));
import { App } from "../src/App";

const roots: HTMLElement[] = [];
const mount = async () => {
  const el = document.createElement("div");
  document.body.append(el);
  roots.push(el);
  await act(() => { render(<App />, el); });
  return el;
};
afterEach(() => {
  for (const el of roots.splice(0)) { act(() => render(null, el)); el.remove(); }
  mocked.cap.mockReset();
});
const button = (el: HTMLElement, name: string) =>
  [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === name)!;
const gate = (el: HTMLElement) =>
  [...el.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Release gates")!;

it.skipIf(!process.env.MINI_P387_HOST)("preserves a second Check-ins view's sign-off in actual Host storage", async () => {
  const binary = process.env.MINI_P387_HOST!;
  const pkg = process.env.MINI_P387_FIXTURE!;
  for (const [file, sha] of [[binary, process.env.MINI_P387_HOST_SHA], [pkg, process.env.MINI_P387_FIXTURE_SHA]] as const) {
    expect(sha).toMatch(/^[a-f0-9]{64}$/);
    expect(createHash("sha256").update(await readFile(file)).digest("hex")).toBe(sha);
  }
  const app = "dev.test.checkin-signoffs";
  const instance = await guardedHostFixture(binary, app, (code, message, status) =>
    Object.assign(new Error(message), { code, status }));
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  try {
    const host = await instance.open();
    expect(await host.shell("GET", "/models/providers")).toEqual([]);
    const install = await host.shell("POST", "/apps/install", { source: { kind: "file", path: pkg }, scope: { kind: "user" } });
    if (install.status === "review") await host.shell("POST", "/apps/install/confirm", { reviewId: install.review.id, grants: [] });
    const ctx = (await host.shell("GET", "/contexts")).active as { workspace: string };
    expect(ctx.workspace).toMatch(/^local:/);
    mocked.ctx = ctx;
    const checklist = key(ctx, "signoffs:fixture-release");
    const local = (view: string, op: string, args: Record<string, unknown>) =>
      host.appViewRequest<{ value?: unknown; swapped?: boolean }>("POST", "/cap/storage.kv/" + op, view, ctx, args);
    await local("fixture-author", "set", { key: key(ctx, "milestones"), value: [{ id: "fixture-release", title: "Fixture release" }] });
    await local("fixture-author", "set", { key: checklist, value: [{ id: "qa", title: "QA review", reviewedAt: null }] });
    let waiting = false;
    const writes: boolean[] = [];
    mocked.cap.mockImplementation(async (capability, op, args) => {
      if (capability === "actions.invoke" && op === "list") return { actions: [{ id: "teamboard.tasks.list.v1" }] };
      expect(capability).toBe("storage.kv");
      const adding = JSON.stringify(args.replacement ?? null).includes("New fixture gate");
      if (op === "compareExchange" && adding && !waiting) { waiting = true; await held; }
      const result = await local(adding ? "fixture-author" : "fixture-reviewer", op, args);
      if (op === "compareExchange") writes.push(result.swapped === true);
      return result;
    });
    const author = await mount();
    const reviewer = await mount();
    await act(() => { gate(author).click(); gate(reviewer).click(); });
    const input = () => author.querySelector<HTMLInputElement>('input[placeholder="Checked on a phone"]')!;
    await vi.waitFor(() => expect(reviewer.textContent).toContain("QA review"));
    await act(() => { input().value = "New fixture gate"; input().dispatchEvent(new Event("input", { bubbles: true })); });
    await vi.waitFor(() => expect(button(author, "Add sign-off").disabled).toBe(false));
    await act(() => button(author, "Add sign-off").click());
    await vi.waitFor(() => expect(waiting).toBe(true));
    await act(() => reviewer.querySelector<HTMLInputElement>('.signoff input[type="checkbox"]')!.click());
    await vi.waitFor(() => expect(writes).toEqual([true]));

    release();
    await vi.waitFor(() => expect(author.textContent).toContain("Checklist changed in another Mini window"));
    expect(writes).toEqual([true, false]);
    expect((await local("fixture-reader", "get", { key: checklist })).value).toEqual([
      expect.objectContaining({ id: "qa", reviewedAt: expect.any(Number), reviewer: "You" }),
    ]);
    expect(input().value).toBe("New fixture gate");
    await act(() => button(author, "Add sign-off").click());
    await vi.waitFor(() => expect(writes).toEqual([true, false, true]));
    expect((await local("fixture-reader", "get", { key: checklist })).value).toEqual([
      expect.objectContaining({ id: "qa", reviewedAt: expect.any(Number), reviewer: "You" }),
      expect.objectContaining({ title: "New fixture gate", reviewedAt: null }),
    ]);
  } finally { release(); await instance.close(); }
}, 12000);
