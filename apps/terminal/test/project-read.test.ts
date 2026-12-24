import { describe, expect, it } from "vitest";
import { type FolderIo, type Ran, RunLog, type ScriptRow, type Scripts, readScripts } from "../src/projectRead";
import { scriptName, searchScripts } from "../src/ScriptPicker";

/** A workspace folder at /home/pat/shop. Anything outside it is refused, as the host does. */
function disk(files: Record<string, string>, refuse?: { code: string; message?: string }) {
  const TOP = "/home/pat/shop", asked: string[] = [];
  const inside = (path: string): string => {
    const full = path.replace(/^\$\{workspace\}/, TOP);
    if (refuse || (full !== TOP && !full.startsWith(`${TOP}/`))) throw Object.assign(new Error(refuse?.message ?? "outside"), { code: refuse?.code ?? "forbidden" });
    asked.push(full);
    return full.slice(TOP.length + 1);
  };
  const isDir = (rel: string) => !rel || Object.keys(files).some((f) => f.startsWith(`${rel}/`));
  const io: FolderIo = {
    stat: async (p) => { const rel = inside(p); return isDir(rel) ? { exists: true, kind: "dir", name: rel.split("/").pop() || "shop" } : { exists: false }; },
    list: async (p) => {
      const rel = inside(p), start = rel ? `${rel}/` : "";
      if (!isDir(rel)) throw Object.assign(new Error("gone"), { code: "not_found" });
      const names = new Map(Object.keys(files).filter((f) => f.startsWith(start)).map((f) => { const rest = f.slice(start.length); return [rest.split("/")[0] ?? "", rest.includes("/") ? "dir" : "file"]; }));
      return [...names].map(([name, kind]) => ({ name, kind, size: files[start + name]?.length ?? 0 }));
    },
    read: async (p) => { const text = files[inside(p)]; if (text === undefined) throw new Error("gone"); return text; },
  };
  return { io, asked };
}
const pkg = (scripts: Record<string, string>, more: object = {}) => JSON.stringify({ scripts, ...more });
const list = (s: Scripts) => { if (s.at !== "list") throw new Error(s.at); return s; };
const rows = async (files: Record<string, string>, cwd: string) => list(await readScripts(disk(files).io, cwd)).rows.map((r) => [r.dir, r.command, r.here]);

describe("which scripts a session is offered", () => {
  it("those of its own folder, to run right there", async () => {
    expect(await rows({ "package.json": pkg({ test: "x", pretest: "y" }), Makefile: "build:\n" }, "/home/pat/shop")).toEqual([["", "npm run test", true], ["", "make build", true]]);
  });

  it("in a folder further down, the nearest ones and the workspace folder's; only a tool that looks upwards runs from there", async () => {
    const files = {
      "package.json": pkg({ all: "x" }), "pnpm-lock.yaml": "", Makefile: "up:\n", "packages/README.md": "",
      "packages/web/package.json": pkg({ dev: "vite" }), "packages/web/Makefile": "img:\n", "packages/web/src/deep/a.ts": "",
    };
    expect(await rows(files, "/home/pat/shop/packages/web/src/deep")).toEqual([
      ["packages/web", "pnpm run dev", true], ["packages/web", "make img", false], ["", "pnpm run all", false], ["", "make up", false],
    ]);
    expect(await rows(files, "/home/pat/shop/packages")).toEqual([["", "pnpm run all", true], ["", "make up", false]]);
  });

  it("passes over a folder whose file has nothing to run, but knows a command would stop there", async () => {
    expect(await rows({ "package.json": pkg({ all: "x" }), "lib/package.json": "{}", "lib/src/a.ts": "" }, "/home/pat/shop/lib/src")).toEqual([["", "npm run all", false]]);
  });

  it("knows a Rust program from a library, and the project's own cargo commands", async () => {
    const files = { "Cargo.toml": '[package]\nname="x"\n', "src/lib.rs": "", ".cargo/config.toml": '[alias]\nxtask = "run -p xtask"\n' };
    expect((await rows(files, "/home/pat/shop/src")).map((r) => r[1])).toEqual(["cargo test", "cargo build", "cargo clippy", "cargo xtask"]);
    expect((await rows({ ...files, "src/main.rs": "" }, "/home/pat/shop"))[0]).toEqual(["", "cargo run", true]);
  });

  it("in a folder that holds several projects, each one's by its name, to run in its own folder with its own package manager", async () => {
    const files = { "notes.md": "", "shop-api/package.json": pkg({ test: "x" }), "shop-api/package-lock.json": "", "shop-web/package.json": pkg({ test: "y" }), "shop-web/pnpm-lock.yaml": "" };
    const found = list(await readScripts(disk(files).io, "/home/pat/shop"));
    expect(found.rows.map((r) => [scriptName(r), r.command, r.dir, r.here])).toEqual([["shop-api: test", "npm run test", "shop-api", false], ["shop-web: test", "pnpm run test", "shop-web", false]]);
    expect(searchScripts(found.rows, "web test").map(scriptName)).toEqual(["shop-web: test"]);
    // In one of them, only its own.
    expect(await rows(files, "/home/pat/shop/shop-web")).toEqual([["shop-web", "pnpm run test", true]]);
  });

  it("at the top of a monorepo its own first, then its packages'; the lock file at the top counts for them", async () => {
    const files = { "package.json": pkg({ lint: "x" }), "pnpm-workspace.yaml": "packages:\n  - packages/*\n", "pnpm-lock.yaml": "", "packages/cart/package.json": pkg({ test: "y" }), "packages/cart/src/a.ts": "", "examples/z/package.json": pkg({ no: "z" }) };
    expect(await rows(files, "/home/pat/shop")).toEqual([["", "pnpm run lint", true], ["packages/cart", "pnpm run test", false]]);
    expect(await rows(files, "/home/pat/shop/packages/cart/src")).toEqual([["packages/cart", "pnpm run test", true], ["", "pnpm run lint", false]]);
  });

  it("outside the workspace folder, that folder's, and it says so", async () => {
    const d = disk({ "package.json": pkg({ test: "x" }) });
    const found = list(await readScripts(d.io, "/etc/nginx"));
    expect(found).toMatchObject({ cwd: null, root: null, rows: [{ command: "npm run test", here: false }] });
    expect(list(await readScripts(d.io, "")).cwd).toBeNull();
  });

  it("reads only files that hold scripts, and none that is too long", async () => {
    const d = disk({ "package.json": pkg({ a: "x" }), ".env": "KEY=1", "big/Makefile": "a:\n".repeat(200_000) });
    const found = await readScripts(d.io, "/home/pat/shop/big");
    expect(list(found).rows.map((r) => r.command)).toEqual(["npm run a"]);
    expect(d.asked.filter((p) => /\.env|big\/Makefile/.test(p))).toEqual([]);
  });

  it("says why there is no list", async () => {
    const why = async (code: string, message?: string) => (await readScripts(disk({}, { code, message }).io, "/x")).at;
    expect(await why("capability_not_granted")).toBe("blocked");
    expect(await why("forbidden", "no folder is available for this app (the workspace has no folder)")).toBe("nofolder");
    expect(await why("network_error")).toBe("failed");
  });
});

it("remembers how each one ended, by folder, the latest counts", async () => {
  const found = list(await readScripts(disk({ "package.json": pkg({ test: "x" }), "src/a.ts": "" }).io, "/home/pat/shop/src"));
  const row = found.rows[0] as ScriptRow, log = new RunLog();
  const ran = (at: number, exit: number): Ran => ({ at, state: "ended", exit });
  expect(log.of(row, found)).toBeUndefined();
  log.note("/home/pat/other", "npm run test", ran(9, 1));
  log.note("/home/pat/shop", "npm run test", ran(1, 0));
  expect(log.of(row, found)).toEqual(ran(1, 0));
  log.note("/home/pat/shop/src", "npm run test", ran(2, 1));
  expect(log.of(row, found)).toEqual(ran(2, 1));
  for (let n = 0; n < 300; n++) log.note("/x", `c${n}`, ran(n, 0));
  expect(log.of(row, found)).toBeUndefined();
});
