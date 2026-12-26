// `editor.code.map.v1` (src/codemap/now.ts): who may ask how a map stands now, and what it answers.
import type { WorkerCtx } from "@mini/sdk/worker";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const FILES: Record<string, string> = { "src/a.ts": `import { b } from "./b";\nexport const a = b;\n`, "src/b.ts": `import { a } from "./a";\nexport const b = 1;\n`, "src/.env.ts": "export const KEY = 1;\n", "node_modules/x/index.ts": "", "main.ts": `import "./src/a";\n` };
const USER = { kind: "user" }, bare = (p: unknown) => String(p).replace(/^\$\{workspace\}\/?/, "");
function ctxOf(actor: unknown = USER, task = false): WorkerCtx {
  const cap = async (_: string, op: string, { path }: { path: string }) => {
    const at = bare(path);
    if (op === "read") { if (!(at in FILES)) throw Object.assign(new Error("no"), { code: "not_found" }); return { content: FILES[at] }; }
    const names = new Map<string, string>();
    for (const f of Object.keys(FILES)) if (!at || f.startsWith(`${at}/`)) { const [first = "", ...more] = (at ? f.slice(at.length + 1) : f).split("/"); names.set(first, more.length ? "dir" : "file"); }
    return { entries: [...names].map(([name, kind]) => ({ name, kind })) };
  };
  return { actor, cap, ...(task ? { task: { id: "t" } } : {}) } as unknown as WorkerCtx;
}
const ask = async (input: unknown, ctx = ctxOf()) => worker["editor.code.map.v1"](input as never, ctx);

describe("editor.code.map.v1", () => {
  it("says what the files of the map hold and use, which are gone, and how many circles", async () => {
    expect(await ask({ kind: "folder", path: "src", known: ["src/a.ts", "src/old.ts"] })).toEqual({ files: [{ path: "src/a.ts", names: "a", uses: ["src/b.ts"] }, { path: "src/b.ts", names: "b", uses: ["src/a.ts"] }], gone: ["src/old.ts"], circles: 1, whole: true });
    expect((await ask({ kind: "file", path: "src/a.ts", known: [] }) as { files: { path: string }[] }).files.map((f) => f.path)).toEqual(["main.ts", "src/a.ts", "src/b.ts"]);
  });
  it("answers the person and Mini's own apps, and nobody else", async () => {
    const q = { kind: "folder", path: "src", known: [] };
    await expect(ask(q, ctxOf({ kind: "app", appId: "dev.mini.canvas" }))).resolves.toBeTruthy();
    for (const ctx of [ctxOf({ kind: "agent" }), ctxOf({ kind: "app", appId: "com.other" }), ctxOf({ kind: "app", appId: "dev.mini.agent" }, true), ctxOf({ kind: "guest" })]) await expect(ask(q, ctx)).rejects.toMatchObject({ code: "forbidden" });
  });
  it("refuses a path that leads out, and what is no question", async () => {
    for (const q of [{ kind: "folder", path: "../x", known: [] }, { kind: "disk", path: "", known: [] }, { kind: "file", path: "", known: [] }, { kind: "folder", path: "/etc", known: [] }, { kind: "folder", path: "", known: ["../a"] }, null]) await expect(ask(q)).rejects.toMatchObject({ code: "invalid_input" });
  });
  it("is declared as reading only", () => { expect(manifest.actions.find((a) => a.id === "editor.code.map.v1")).toMatchObject({ sideEffect: "none", handler: "worker" }); });
});
