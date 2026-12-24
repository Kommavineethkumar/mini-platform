// What a file with comments is called for the team (src/comments/sharedFile.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ stat: vi.fn(), toast: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: { fs: mocks, ui: { toast: mocks.toast } } }));
import { fileHere, notHere, openPlainly, sharedFileOf } from "../src/comments/sharedFile";

const fail = (code: string) => { throw Object.assign(new Error(code), { code }); };
beforeEach(() => { mocks.stat.mockReset(); mocks.toast.mockReset(); });

describe("the name of a file for the team", () => {
  it("is its path in the folder, and only while it has comments", () => {
    expect(sharedFileOf("src/cart.js", 2)).toEqual({ key: "src/cart.js", title: "cart.js" });
    expect(sharedFileOf("src/cart.js", 0)).toBeNull();
    expect(sharedFileOf(null, 3)).toBeNull();
  });
  it("is never given to a draft, a file that holds keys, one outside the folder, or a path too long to open by", () => {
    for (const path of ["draft:1", ".env", "certs/site.pem", "../a.ts", "/etc/hosts", "~/a.ts", `${"long/".repeat(24)}a.ts`]) expect(sharedFileOf(path, 1)).toBeNull();
  });
  it("shows no letters that hide or turn words around", () => {
    expect(sharedFileOf("src/a\u202etxt.js", 1)?.title).not.toContain("\u202e");
    expect(notHere("src/a\u202etxt.js")).not.toContain("\u202e");
  });
});

describe("finding it in this copy", () => {
  it("says it is not here for a missing file and a folder", async () => {
    mocks.stat.mockImplementation(async () => fail("not_found"));
    expect(await fileHere("a.ts")).toBeNull();
    mocks.stat.mockResolvedValue({ exists: false });
    expect(await fileHere("a.ts")).toBeNull();
    mocks.stat.mockResolvedValue({ kind: "dir" });
    expect(await fileHere("a.ts")).toBeNull();
  });
  it("does not say so when nobody can tell", async () => {
    for (const code of ["network_error", "capability_not_granted"]) { mocks.stat.mockImplementation(async () => fail(code)); expect(await fileHere("a.ts")).toBe("a.ts"); }
  });
  it("opens nothing once the person has gone to another workspace", async () => {
    const open = vi.fn(async () => {});
    mocks.stat.mockResolvedValue({ kind: "file" });
    await openPlainly("a.ts", open, () => false);
    expect(open).not.toHaveBeenCalled();
    await openPlainly("a.ts", open, () => true);
    expect(open).toHaveBeenCalledExactlyOnceWith("a.ts");
  });
});
