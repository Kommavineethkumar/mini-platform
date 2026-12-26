// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({ caps: [] as [string, string, Record<string, unknown>][], taken: new Set<string>(), fail: "" as string, invoke: vi.fn(), frame: { appId: "dev.mini.vault", ready: true }, call: vi.fn() }));
vi.mock("../../api/client", async (load) => {
  const real = await load<typeof import("../../api/client")>();
  return { ...real, api: {
    ...real.api, appToken: async (id: string) => ({ token: `t:${id}` }), invoke: host.invoke,
    capAs: async (token: string, _cap: string, op: string, args: Record<string, unknown>) => {
      host.caps.push([token, op, args]);
      if (host.fail === op) throw new real.HostError(507, { code: "internal", message: "The disk is full." } as never);
      if (host.fail === "folder") throw new real.HostError(403, { code: "forbidden", message: "no folder", detail: { reason: "no_workspace_folder" } } as never);
      if (op === "create" && host.taken.has(String(args.path))) throw new real.HostError(409, { code: "conflict", message: "exists" } as never);
      return {};
    } } };
});
vi.mock("../bridge", async (load) => ({ ...await load<typeof import("../bridge")>(), frameById: () => host.frame, callFrame: host.call }));

import type { ShellApp } from "../../api/client";
import { apps } from "../../state/store";
import { addNotes, handToApp, hasFolder, keepCopy } from "./carry";

const app = (key: string) => ({ id: `dev.mini.${key}`, enabled: true, scope: { kind: "user" }, manifest: { id: `dev.mini.${key}`, name: key, views: [{ id: "main", title: key, slots: ["pane"] }], capabilities: [] } }) as unknown as ShellApp;
beforeEach(() => { host.caps.length = 0; host.taken.clear(); host.fail = ""; host.invoke.mockReset(); host.call.mockReset(); apps.value = ["files", "vault"].map(app); });

describe("a copy in the workspace folder", () => {
  it("never writes over a file: a taken name gets a number", async () => {
    host.taken.add("Budget.csv");
    const o = await keepCopy(new File(["a,b"], "Budget.csv"), "files");
    expect(o).toMatchObject({ ok: true, note: "Kept as Budget 2.csv in your workspace folder." });
    expect(host.caps.map(([t, op, a]) => [t, op, a.path])).toEqual([["t:dev.mini.files", "create", "Budget.csv"], ["t:dev.mini.files", "create", "Budget 2.csv"]]);
  });
  it("sends a large file in pieces, and takes half a copy away when it fails", async () => {
    host.fail = "write";
    const o = await keepCopy(new File([new Uint8Array(7 * 1024 * 1024)], "film.mov"), "files");
    expect(o).toEqual({ ok: false, note: "The disk is full." });
    expect(host.caps.map(([, op]) => op)).toEqual(["create", "write", "remove"]);
  });
  it("tells a workspace with no folder from one it cannot ask about", async () => {
    expect(await hasFolder()).toBe(true);
    host.fail = "folder";
    expect(await hasFolder()).toBe(false);
    apps.value = [];
    expect(await hasFolder()).toBeNull();
  });
});

it("adds text as notes and says of each file what became of it", async () => {
  host.invoke.mockResolvedValue({ status: "ok", output: { imported: [{ file: "a.md", id: "n1", title: "a" }], skipped: [{ file: "b.md", reason: "Already in your notes" }] } });
  const out = await addNotes([new File(["# A"], "a.md"), new File([new Uint8Array([0xff, 0xfe])], "bad.md"), new File(["b"], "b.txt")]);
  expect(host.invoke.mock.calls[0]?.[0].input.files).toEqual([{ name: "a.md", text: "# A" }, { name: "b.md", text: "b" }]);
  expect(out.map((o) => [o.ok, o.note])).toEqual([[true, "Added to Notes."], [false, "Its text could not be read. Save it as UTF-8 and choose it again."], [false, "Not added: already in your notes."]]);
});

describe("handing a file to an app", () => {
  it("asks the view in front until it takes the file, with one id, so it is taken once", async () => {
    host.call.mockResolvedValueOnce({ error: { code: "not_found" } }).mockResolvedValueOnce({ output: { taken: false, later: true } }).mockResolvedValue({ output: { taken: true } });
    const f = new File(["x"], "p.csv");
    expect(await handToApp("vault", f)).toMatchObject({ ok: true });
    expect(host.call).toHaveBeenCalledTimes(3);
    expect(new Set(host.call.mock.calls.map((c) => (c[2] as { id: string }).id)).size).toBe(1);
    expect(host.call.mock.calls[0]?.[1]).toBe("file.bring");
  });
  it("sends the files of a folder with their places, and nothing that is not a file or is too much", async () => {
    host.call.mockResolvedValue({ output: { taken: true } });
    const f = new File(["x"], "a.md"), files = [{ file: f, path: "Trip/a.md" }];
    expect(await handToApp("vault", files)).toMatchObject({ ok: true });
    expect(host.call.mock.calls[0]?.[2]).toEqual({ id: expect.any(String), file: f, files });
    host.call.mockClear();
    const big = new File(["x"], "b"); Object.defineProperty(big, "size", { value: 2 ** 31 });
    expect(await handToApp("vault", [{ file: big, path: "b" }])).toMatchObject({ ok: false });
    expect(await handToApp("vault", [{ file: { name: "b" } as File, path: "b" }])).toMatchObject({ ok: false });
    expect(await handToApp("vault", [])).toMatchObject({ ok: false });
    expect(host.call).not.toHaveBeenCalled();
  });
  it("passes on why an app will not, and gives up on one that never answers", async () => {
    host.call.mockResolvedValue({ output: { taken: false, why: "Save the new item first." } });
    expect(await handToApp("vault", new File(["x"], "p.csv"))).toEqual({ ok: false, note: "Save the new item first." });
    host.call.mockResolvedValue({ error: { code: "not_found" } });
    expect(await handToApp("vault", new File(["x"], "p.csv"), 300)).toMatchObject({ ok: false });
  });
});
