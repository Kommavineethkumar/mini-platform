import { describe, expect, it } from "vitest";
import {
  agentRefusedLine, FOLDER_CAP, FolderHeld, folderBack, folderLost, heldLine, isFolderHeld, libraryTarget, refusedAccess, takenBanner,
  type Taken,
} from "../src/accessTaken";
import { FolderGate, plainRefusals } from "../src/folderGate";
import type { DirEntry, Workspace } from "../src/services";
import { hostGlobals, listFiles } from "../src/workspace";

const refusal = () => Object.assign(new Error("Moldable has not been allowed to use host.fs."), { code: "capability_not_granted" });
const at = (h: number, m: number) => new Date(2026, 11, 13, h, m).getTime();

/** A workspace over a few files that counts every call reaching the host; `answer` can refuse or fail a call. */
function hostWorkspace(files: Record<string, string> = { "README.md": "# Title\n", "src/a.ts": "export const a = 1;\n" }) {
  const calls: string[] = [];
  let answer: (op: string, path: string) => unknown = () => undefined;
  const ws: Workspace = {
    available: true,
    list: async (dir) => {
      calls.push(`list:${dir}`);
      const e = answer("list", dir);
      if (e) throw e;
      const seen = new Map<string, DirEntry>();
      for (const [path, text] of Object.entries(files)) {
        if (dir && !path.startsWith(`${dir}/`)) continue;
        const [head, ...tail] = (dir ? path.slice(dir.length + 1) : path).split("/");
        if (head) seen.set(head, tail.length ? { name: head, kind: "dir", size: 0 } : { name: head, kind: "file", size: text.length });
      }
      return [...seen.values()];
    },
    read: async (path) => {
      calls.push(`read:${path}`);
      const e = answer("read", path);
      if (e) throw e;
      const text = files[path];
      if (text === undefined) throw new Error(`no such file: ${path}`);
      return text;
    },
    git: async () => { calls.push("git"); return { code: 0, stdout: "", stderr: "" }; },
  };
  return { ws, calls, set answer(fn: (op: string, path: string) => unknown) { answer = fn; } };
}

function gated(now = () => at(15, 32)) {
  const where = { workspace: "local:one" };
  const gate = new FolderGate<unknown>({ context: () => where.workspace, same: (a, b) => a === b, now });
  const host = hostWorkspace();
  return { gate, host, ws: gate.guard(host.ws), where };
}

describe("what Moldable follows", () => {
  it("only its workspace folder, and an id on both sides says nothing", () => {
    expect(folderLost({ lost: [FOLDER_CAP], back: [] })).toBe(true);
    expect(folderBack({ lost: [], back: [FOLDER_CAP] })).toBe(true);
    expect(folderLost({ lost: ["storage.kv", "host.process"], back: [] })).toBe(false);
    expect(folderLost({ lost: [FOLDER_CAP], back: [FOLDER_CAP] })).toBe(false);
    expect(folderBack({ lost: [FOLDER_CAP], back: [FOLDER_CAP] })).toBe(false);
  });

  it("reads only a missing grant as taken", () => {
    expect(refusedAccess(refusal())).toBe(true);
    expect(refusedAccess(Object.assign(new Error("x"), { code: "capability_not_declared" }))).toBe(false);
    expect(refusedAccess(new Error("no such file"))).toBe(false);
    expect(refusedAccess(null)).toBe(false);
  });
});

describe("the words", () => {
  const word: Taken = { by: "word", at: at(15, 32), context: "local:one" };

  it("say what stopped, what stays and where to allow it again, with no ids", () => {
    const b = takenBanner(word, at(15, 40));
    expect(b.title).toBe("Moldable can no longer read your workspace folder");
    expect(b.body).toBe("You took it back today at 15:32, so it stopped reading it. Your notebook, your views and what is on screen stay here; scripts that read files and the Code view's files wait until access comes back. You can allow it again on Moldable's page in the Library.");
    expect(`${b.title} ${b.body}`).not.toMatch(/host\.fs|capability|dev\.mini/);
  });

  it("say yesterday, a refusal with no word, and a look that was still refused", () => {
    expect(takenBanner(word, at(15, 32) + 86_400_000).body).toContain("You took it back yesterday at 15:32");
    const refused = takenBanner({ by: "refusal", at: at(15, 32), context: null, lookedAt: at(15, 41) }, at(15, 42));
    expect(refused.title).toBe("Moldable is not allowed to read your workspace folder");
    expect(refused.body).toContain("Mini did not allow it, so it stopped reading it.");
    expect(refused.body).toContain("It looked again at 15:41 and it is still not allowed.");
    expect(refused.body).toContain("You can allow it on Moldable's page in the Library.");
  });

  it("say why a read or a listing did nothing", () => {
    expect(heldLine({ op: "read", path: "src/a.ts" }, "word")).toBe("src/a.ts was not read: Moldable can no longer read your workspace folder. It can be read once access comes back.");
    expect(heldLine({ op: "list", path: "" }, "word")).toBe("The workspace folder was not listed: Moldable can no longer read your workspace folder. It can be listed once access comes back.");
    expect(heldLine({ op: "list", path: "src" }, "refusal")).toBe("The folder src was not listed: Moldable is not allowed to read your workspace folder.");
    expect(agentRefusedLine({ op: "read", path: "a.ts" })).toBe("Moldable is not allowed to read the workspace folder, so a.ts was not read. The person can allow it on Moldable's page in the Library.");
  });

  it("Open in Library goes to Moldable's own page there, a new opening each press", () => {
    expect(libraryTarget(5)).toEqual({ app: "core", view: "library", params: { appId: "dev.mini.moldable", section: "granted", n: 5 } });
  });
});

describe("the gate", () => {
  it("stops asking at once on the word, says why in plain words, and reads again once put back", async () => {
    const { gate, host, ws } = gated();
    let told = 0;
    gate.subscribe(() => { told++; });
    expect(await ws.read("README.md")).toBe("# Title\n");
    expect(gate.access({ lost: [FOLDER_CAP], back: [] })).toBe(true);
    expect(told).toBe(1);
    host.calls.length = 0;
    await expect(ws.read("README.md")).rejects.toThrow("README.md was not read: Moldable can no longer read your workspace folder.");
    await expect(ws.list("")).rejects.toBeInstanceOf(FolderHeld);
    await expect(ws.list("src")).rejects.toThrow("The folder src was not listed");
    expect(host.calls).toEqual([]);
    expect(gate.taken?.by).toBe("word");
    const opened = gate.opened;
    gate.access({ lost: [], back: [FOLDER_CAP] });
    expect(gate.taken).toBeNull();
    expect(gate.opened).toBe(opened + 1);
    expect(await ws.read("README.md")).toBe("# Title\n");
    expect(host.calls).toEqual(["read:README.md"]);
  });

  it("ignores a word about another area", async () => {
    const { gate, host, ws } = gated();
    expect(gate.access({ lost: ["storage.kv", "host.process"], back: [] })).toBe(false);
    expect(gate.taken).toBeNull();
    expect(await ws.list("")).toHaveLength(2);
    expect(host.calls).toEqual(["list:"]);
  });

  it("closes on a refusal for want of a grant, asked once, in place of the host's raw words", async () => {
    const { gate, host, ws } = gated();
    host.answer = () => refusal();
    const e = await ws.read("src/a.ts").catch((x: unknown) => x);
    expect(isFolderHeld(e)).toBe(true);
    expect((e as Error).message).toBe("src/a.ts was not read: Moldable is not allowed to read your workspace folder.");
    expect(gate.taken?.by).toBe("refusal");
    await expect(ws.read("src/a.ts")).rejects.toBeInstanceOf(FolderHeld);
    expect(host.calls).toEqual(["read:src/a.ts"]);
  });

  it("leaves other failures as they were", async () => {
    const { gate, ws } = gated();
    await expect(ws.read("missing.txt")).rejects.toThrow("no such file: missing.txt");
    expect(gate.taken).toBeNull();
  });

  it("does not let an answer to a read sent before the word undo it", async () => {
    const { gate, host, ws } = gated();
    let release: () => void = () => {};
    host.answer = () => undefined;
    const slow = new Promise<void>((r) => { release = r; });
    const inner = host.ws.read;
    host.ws.read = async (p) => { await slow; return inner(p); };
    const pending = ws.read("README.md");
    gate.access({ lost: [FOLDER_CAP], back: [] });
    release();
    expect(await pending).toBe("# Title\n");
    expect(gate.taken?.by).toBe("word");
  });

  it("asks a refusal that crossed a put-back once more", async () => {
    const { gate, host, ws } = gated();
    gate.access({ lost: [FOLDER_CAP], back: [] });
    gate.access({ lost: [], back: [FOLDER_CAP] });
    let first = true;
    let release: () => void = () => {};
    const slow = new Promise<void>((r) => { release = r; });
    host.answer = () => (first ? refusal() : undefined);
    const inner = host.ws.read;
    host.ws.read = async (p) => {
      if (first) { await slow; }
      try { return await inner(p); } finally { first = false; }
    };
    const pending = ws.read("README.md");
    gate.access({ lost: [FOLDER_CAP], back: [] });
    gate.access({ lost: [], back: [FOLDER_CAP] });
    release();
    expect(await pending).toBe("# Title\n");
    expect(gate.taken).toBeNull();
  });

  it("holds a word only in the workspace it was heard in", async () => {
    const { gate, ws, where } = gated();
    gate.access({ lost: [FOLDER_CAP], back: [] });
    where.workspace = "local:two";
    gate.contextChanged();
    expect(gate.taken).toBeNull();
    expect(await ws.read("README.md")).toBe("# Title\n");
    where.workspace = "local:one";
    expect(gate.taken?.by).toBe("word");
  });

  it("looks again only while taken: still refused says when, allowed opens", async () => {
    let clock = at(15, 32);
    const { gate, host } = gated(() => clock);
    expect(await gate.lookAgain(() => host.ws.list(""))).toBe("none");
    expect(host.calls).toEqual([]);
    gate.access({ lost: [FOLDER_CAP], back: [] });
    host.answer = () => refusal();
    clock = at(15, 40);
    expect(await gate.lookAgain(() => host.ws.list(""))).toBe("still");
    expect(gate.taken?.lookedAt).toBe(at(15, 40));
    host.answer = () => undefined;
    const opened = gate.opened;
    expect(await gate.lookAgain(() => host.ws.list(""))).toBe("open");
    expect(gate.taken).toBeNull();
    expect(gate.opened).toBe(opened + 1);
    expect(host.calls).toEqual(["list:", "list:"]);
  });

  it("passes git through: it asks the host nothing of the folder", async () => {
    const { gate, host, ws } = gated();
    gate.access({ lost: [FOLDER_CAP], back: [] });
    expect((await ws.git(["log"])).code).toBe(0);
    expect(host.calls).toEqual(["git"]);
  });

  it("keeps whether there is a folder at all on the workspace underneath", () => {
    const { host, ws } = gated();
    ws.available = false;
    expect(host.ws.available).toBe(false);
  });
});

describe("what reads the folder", () => {
  it("a listing of the whole folder ends with the gate's words, asking nothing more", async () => {
    const { gate, host, ws } = gated();
    expect((await listFiles(ws)).files.map((f) => f.path)).toEqual(["README.md", "src/a.ts"]);
    gate.access({ lost: [FOLDER_CAP], back: [] });
    host.calls.length = 0;
    await expect(listFiles(ws)).rejects.toThrow("The workspace folder was not listed");
    expect(host.calls).toEqual([]);
  });

  it("a folder that cannot be listed for another reason is still skipped", async () => {
    const { host, ws } = gated();
    host.answer = (op, path) => (op === "list" && path === "src" ? new Error("busy") : undefined);
    expect((await listFiles(ws)).files.map((f) => f.path)).toEqual(["README.md"]);
  });

  it("a script's fs says why in plain words", async () => {
    const { gate, ws } = gated();
    const fs = hostGlobals(ws).fs as { read(p: string): Promise<string>; files(): Promise<unknown> };
    gate.access({ lost: [FOLDER_CAP], back: [] });
    await expect(fs.read("README.md")).rejects.toThrow("README.md was not read");
    await expect(fs.files()).rejects.toThrow("The workspace folder was not listed");
  });

  it("an agent's action, which is not told the word, hears a refusal in plain words", async () => {
    const host = hostWorkspace();
    const ws = plainRefusals(host.ws);
    host.answer = () => refusal();
    await expect(ws.read("a.ts")).rejects.toThrow("Moldable is not allowed to read the workspace folder, so a.ts was not read.");
    await expect(listFiles(ws)).rejects.toThrow("so the folder was not listed");
    expect(host.calls).toEqual(["read:a.ts", "list:"]);
    host.answer = () => undefined;
    expect(await ws.read("README.md")).toBe("# Title\n");
    host.answer = () => new Error("busy");
    await expect(ws.read("README.md")).rejects.toThrow("busy");
  });
});
