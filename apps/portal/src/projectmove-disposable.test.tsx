// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { setAccount } from "./portal";
import { ImportProjectDialog } from "./sections/ProjectMove";
import type { MoveBundle } from "./projectmove";

const request = vi.hoisted(() => vi.fn());
vi.mock("./host", async original => ({
  ...(await original<typeof import("./host")>()), mini: { portal: { request } },
}));

const raw = process.env.MINI_PROJECT_MOVE_UI_FIXTURE;
it.skipIf(!raw)("imports one source Portal bundle into the workspace selected in the real dialog", async () => {
  const f = JSON.parse(raw ?? "{}") as {
    base: string; token: string; org: string; first: string; target: string; bundle: MoveBundle;
    mapping: Record<string, string | null>;
  };
  const base = new URL(f.base);
  if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port ||
      base.pathname !== "/" || base.username || base.password || base.search || base.hash) throw new Error("Disposable Portal required.");
  const endpoint = `/workspaces/${encodeURIComponent(f.target)}/project-imports`;
  request.mockImplementation(async (account: string, method: string, path: string, body?: unknown) => {
    if (account !== "project-move-fixture" ||
      !((method === "GET" && path === `/orgs/${encodeURIComponent(f.org)}/members`) || (method === "POST" && path === endpoint))) {
      throw new Error("Unexpected request from the import rehearsal.");
    }
    const r = await fetch(`${base.origin}/portal/v1${path}`, {
      method, headers: { Authorization: `Bearer ${f.token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error", signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw new Error(`Fixture Portal refused ${method}: ${r.status}`);
    return r.json();
  });
  const root = document.body.appendChild(document.createElement("div"));
  const renderDialog = () => render(<ImportProjectDialog org={f.org}
    workspaces={[{ id: f.first, name: "First workspace" }, { id: f.target, name: "Reviewed workspace" }]}
    onClose={() => render(null, root)} />, root);
  const button = (label: string) => [...document.querySelectorAll("button")].find(el => el.textContent === label);
  const selects = () => [...document.querySelectorAll<HTMLSelectElement>('[role="dialog"] select')];
  const change = (select: HTMLSelectElement, value: string) => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const choose = async () => {
    const input = document.querySelector('[role="dialog"] input[type="file"]') as HTMLInputElement;
    const file = new File([""], "source.miniproject.json");
    Object.defineProperty(file, "text", { value: async () => JSON.stringify(f.bundle) });
    Object.defineProperty(input, "files", { value: [file] });
    await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await vi.waitFor(() => expect(selects().length).toBe(f.bundle.manifest.identities.length + 1));
    await vi.waitFor(() => {
      for (const [i, identity] of f.bundle.manifest.identities.entries()) {
        const id = f.mapping[identity.sourceUserId];
        if (id) expect([...selects()[i + 1].options].some(option => option.value === id)).toBe(true);
      }
    });
    for (const [i, identity] of f.bundle.manifest.identities.entries()) {
      await act(() => change(selects()[i + 1], f.mapping[identity.sourceUserId] ?? "-"));
    }
    await vi.waitFor(() => expect(button("Import")?.disabled).toBe(false));
  };
  try {
    setAccount("project-move-fixture");
    await act(renderDialog);
    await choose();
    const stale = button("Import");
    await act(() => { button("Cancel")?.click(); stale?.click(); });
    expect(request.mock.calls.some(([, method]) => method === "POST")).toBe(false);

    await act(renderDialog);
    await choose();
    const submit = button("Import");
    await act(() => {
      change(selects()[0], f.target);
      const name = document.querySelector('[role="dialog"] input:not([type="file"])') as HTMLInputElement;
      name.value = "Reviewed UI import";
      name.dispatchEvent(new Event("input", { bubbles: true }));
      submit?.click(); submit?.click();
    });
    await vi.waitFor(() => expect(document.body.textContent).toContain("Source access carried: none"));
    await vi.waitFor(() => expect(button("Done")).toBeTruthy());
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toEqual([
      ["project-move-fixture", "POST", endpoint, { bundle: f.bundle, identityMap: f.mapping, name: "Reviewed UI import" }],
    ]);
  } finally {
    render(null, root);
    root.remove();
    setAccount("");
  }
});
