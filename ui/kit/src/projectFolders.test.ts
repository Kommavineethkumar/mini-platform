import { describe, expect, it } from "vitest";
import { matches, memberPatterns, projectFolders, projectName } from "./projectFolders";

const find = (files: Record<string, string>) => projectFolders({
  list: async (dir) => {
    const start = dir ? `${dir}/` : "", under = Object.keys(files).filter((f) => f.startsWith(start)).map((f) => f.slice(start.length));
    return [...new Map(under.map((f) => [f.split("/")[0] ?? "", f.includes("/") ? "dir" : "file"]))].map(([name, kind]) => ({ name, kind }));
  },
  read: async (p) => files[p] ?? "",
});

describe("the projects a folder holds", () => {
  it("none for a folder with one project of its own, whatever is further down", async () => {
    expect(await find({ "package.json": "{}", "test/fixture/package.json": "{}", "docs/Makefile": "" })).toEqual([]);
  });
  it("those of a plain folder, not what is inside them", async () => {
    expect(await find({ "notes.md": "", "web/package.json": "{}", "web/test/fixture/package.json": "{}", "api/Cargo.toml": "", "group/tool/go.mod": "", "node_modules/x/package.json": "{}", ".cache/y/package.json": "{}" })).toEqual(["api", "group/tool", "web"]);
  });
  it("the packages a monorepo names, and no others", async () => {
    const pk = { "packages/cart/package.json": "{}", "packages/old/package.json": "{}", "packages/readme/README.md": "", "tools/cli/package.json": "{}", "examples/a/package.json": "{}" };
    expect(await find({ ...pk, "package.json": "{}", "pnpm-workspace.yaml": "packages:\n  - 'packages/*'\n  # ours\n  - tools/cli # one\n  - \"!packages/old\"\ncatalog:\n  - x\n" })).toEqual(["packages/cart", "tools/cli"]);
    expect(await find({ ...pk, "package.json": '{"workspaces":{"packages":["./packages/*/"]}}' })).toEqual(["packages/cart", "packages/old"]);
    expect(await find({ "Cargo.toml": '[workspace]\nmembers = [\n  "crates/*", # all\n]\nexclude = ["crates/old"]\n\n[workspace.package]\nversion = "1"\n', "crates/a/Cargo.toml": "", "crates/old/Cargo.toml": "" })).toEqual(["crates/a"]);
    expect(await find({ "go.work": "go 1.22\n\nuse (\n\t./api\n\t./lib/x\n)\n", "api/go.mod": "", "lib/x/go.mod": "", "lib/y/go.mod": "" })).toEqual(["api", "lib/x"]);
    expect(await find({ "package.json": '{"workspaces":["apps/**"]}', "apps/a/package.json": "{}", "apps/b/c/package.json": "{}", "lib/package.json": "{}" })).toEqual(["apps/a", "apps/b/c"]);
  });
  it("never follows a pattern out of the folder", () => {
    expect(memberPatterns({ "package.json": '{"workspaces":["../other","/etc","."]}' })).toBeNull();
    expect([matches("packages/*", "packages/a"), matches("packages/*", "packages/a/b"), matches("packages/**", "packages/a/b"), matches("a.b", "axb")]).toEqual([true, false, true, false]);
  });
  it("is called by its folder, or all of the way when two share the name", () => {
    expect([projectName("a/web", ["a/web", "api"]), projectName("a/web", ["a/web", "b/web"])]).toEqual(["web", "a/web"]);
  });
});
