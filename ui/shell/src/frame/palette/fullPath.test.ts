import { describe, expect, it } from "vitest";
import { insideFolder } from "./fullPath";

const MAC = "/Users/pat/project";

describe("a pasted full path", () => {
  it("is the path inside the workspace, however it was copied", () => {
    for (const t of ["/Users/pat/project/src/a.ts", "~/project/src/a.ts", "file:///Users/pat/project/src/a.ts", "file://localhost/Users/pat/project/src/a.ts", "'/Users/pat/project/src/a.ts'", "/Users/pat/project/src/a.ts:12", "/Users/pat/project/src/a.ts:12:5", "/users/pat/Project/src/a.ts", " /Users/pat/project/src/a.ts\n"]) expect(insideFolder(t, MAC), t).toBe("/src/a.ts");
    expect(insideFolder("file:///Users/pat/project/My%20plans/a.md#L4", `${MAC}/`)).toBe("/My plans/a.md");
    expect(insideFolder("/Users/pat/project/My\\ plans/a.md", MAC)).toBe("/My plans/a.md");
    expect(insideFolder("C:\\Users\\pat\\project\\src\\a.ts:3", "c:\\Users\\pat\\project")).toBe("/src/a.ts");
    expect(insideFolder("file:///C:/Users/pat/project/src", "C:\\Users\\pat\\project")).toBe("/src");
    expect(insideFolder("/home/pat/work/a", "~/work")).toBe("/a");
    expect(insideFolder(`${MAC}/`, MAC)).toBe("/");
  });
  it("is nothing when it leads anywhere else", () => {
    for (const t of ["/Users/pat/project2/a.ts", "/Users/pat/a.ts", "/Users/pat/project/../secret", "file:///Users/pat/project/%2e%2e/secret", "~/other/a.ts", "~", "file://server/Users/pat/project/a", "file:///Users/%zz", "src/a.ts", "/src/a.ts", "plans", ""]) expect(insideFolder(t, MAC), t).toBeNull();
    expect(insideFolder("/home/pat/Work/a", "/home/pat/work")).toBeNull();
  });
  it("is nothing while the workspace's folder is not known, or is the whole computer", () => {
    expect(insideFolder("/Users/pat/a", undefined)).toBeNull();
    expect(insideFolder("/Users/pat/a", "/")).toBeNull();
  });
});
