// @vitest-environment happy-dom
// The command list is not on the first frame (frame/commandsLoader.ts): a command asked for before it has loaded still
// runs, once, in order; and no module the first frame imports statically reaches it again.
import { describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const ran = vi.hoisted(() => [] as string[]);
vi.mock("./commands", () => ({ runCommand: (name: string) => { ran.push(name); return name !== "nope"; }, reviewFromApp: vi.fn(), answerFromApp: vi.fn() }));

describe("a command before the list has loaded", () => {
  it("is taken at once and runs when the list arrives, in order; later ones run at once", async () => {
    const { loadCommands, runCommandSoon } = await import("./commandsLoader");
    expect(runCommandSoon("closeView")).toBe(true);
    expect(runCommandSoon("focusMode")).toBe(true);
    expect(ran).toEqual([]);
    await loadCommands();
    await Promise.resolve();
    expect(ran).toEqual(["closeView", "focusMode"]);
    expect(runCommandSoon("nope")).toBe(false);
    expect(ran).toEqual(["closeView", "focusMode", "nope"]);
  });
});

describe("the first frame's static imports", () => {
  // Value imports only (`import type` is erased); dynamic `import()` is a separate chunk.
  const IMPORT = /^import\s+(?!type\s)(?:[^"';]*?\sfrom\s+)?["'](\.[^"']+)["']/gm;
  const fileOf = (spec: string, from: string) => {
    const base = resolve(dirname(from), spec);
    return [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find((p) => existsSync(p) && /\.tsx?$/.test(p));
  };
  it("do not reach frame/commands.ts from the window's code", () => {
    const start = join(__dirname, "WindowApp.tsx");
    const commands = join(__dirname, "commands.ts");
    const seen = new Set<string>();
    const todo = [start];
    while (todo.length) {
      const f = todo.pop() as string;
      if (seen.has(f)) continue;
      seen.add(f);
      for (const m of readFileSync(f, "utf8").matchAll(IMPORT)) { const next = fileOf(m[1], f); if (next) todo.push(next); }
    }
    expect(seen.size).toBeGreaterThan(50);
    expect(seen.has(commands)).toBe(false);
  });
});
