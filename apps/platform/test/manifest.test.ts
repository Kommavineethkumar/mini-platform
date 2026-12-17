import { describe, expect, it } from "vitest";
import { checkManifest } from "@mini/sdk/vite";
import { CAPABILITY_GUIDE, PLATFORM_APP_ID, PLATFORM_GUIDE_ACTION } from "@mini/types";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { COMMANDS, MAX_TIMEOUT_MS, REMINDER_ACTION } from "../src/core";

const ids = manifest.actions.map((a) => a.id);
const sideEffect = (id: string) => manifest.actions.find((a) => a.id === id)?.sideEffect;

describe("manifest", () => {
  it("is valid and is the app the guide names", () => {
    expect(checkManifest(manifest)).toEqual([]);
    expect(manifest.id).toBe(PLATFORM_APP_ID);
    expect(manifest.name).toBe("Platform tools");
    expect(ids).toContain(PLATFORM_GUIDE_ACTION);
  });
  it("declares exactly the worker's actions, all under platform. and run by the worker", () => {
    expect([...ids].sort()).toEqual(Object.keys(worker).sort());
    for (const a of manifest.actions) {
      expect(a.id, a.id).toMatch(/^platform\.[a-z.]+\.v1$/);
      expect(a.handler, a.id).toBe("worker");
      expect(a.title.length, a.id).toBeGreaterThan(3);
      expect(a.description.length, a.id).toBeGreaterThan(20);
    }
  });
  it("has every platform tool the capability guide names", () => {
    const named = Object.values(CAPABILITY_GUIDE).flatMap((g) => g.tools).filter((t) => t.startsWith("platform."));
    expect(named.length).toBeGreaterThan(10);
    for (const t of named) expect(ids, t).toContain(t);
  });
  it("classes side effects so the person is asked where it matters", () => {
    expect(sideEffect("platform.command.run.v1")).toBe("destructive");
    expect(sideEffect("platform.web.fetch.v1")).toBe("external");
    expect(sideEffect("platform.model.ask.v1")).toBe("external");
    expect(sideEffect("platform.text.shorten.v1")).toBe("external");
    for (const id of ["platform.git.commit.v1", "platform.notify.v1", "platform.store.set.v1", "platform.store.delete.v1", "platform.reminder.set.v1", "platform.reminder.remove.v1", REMINDER_ACTION]) expect(sideEffect(id), id).toBe("local");
    for (const id of ["platform.guide.v1", "platform.git.status.v1", "platform.git.diff.v1", "platform.git.log.v1", "platform.store.get.v1", "platform.store.list.v1", "platform.model.list.v1", "platform.activity.recent.v1", "platform.reminder.list.v1"]) expect(sideEffect(id), id).toBe("none");
  });
  it("runs only the listed programs, never a shell, inside the workspace", () => {
    const proc = manifest.capabilities.find((c) => c.id === "host.process");
    expect(proc?.commands).toEqual([...COMMANDS]);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: manifest placeholder
    expect(proc?.roots).toEqual(["${workspace}"]);
    // No shell, no package runner (npx downloads and runs any package) and no find (-exec runs any program).
    for (const never of ["sh", "bash", "zsh", "cmd", "powershell", "npx", "find"]) expect(proc?.commands).not.toContain(never);
    const input: { properties?: { command?: { enum?: string[] } } } | undefined = manifest.actions.find((a) => a.id === "platform.command.run.v1")?.input;
    expect(input?.properties?.command?.enum).toEqual([...COMMANDS]);
  });
  it("gives slow tools longer than the 30 second default, so the program's own timeout is the one that ends a run", () => {
    const timeout = (id: string) => manifest.actions.find((a) => a.id === id)?.timeoutMs;
    expect(timeout("platform.command.run.v1")).toBe(MAX_TIMEOUT_MS);
    for (const id of ["platform.model.ask.v1", "platform.text.shorten.v1", "platform.web.fetch.v1"]) expect(timeout(id), id).toBeGreaterThan(30_000);
  });
  it("asks for the capabilities it wraps, each with a reason", () => {
    expect(manifest.capabilities.map((c) => c.id).sort()).toEqual(["activity.read", "condense", "host.git", "host.process", "model", "net.fetch", "notify", "schedule", "storage.kv"]);
    for (const c of manifest.capabilities) expect(c.reason.length, c.id).toBeGreaterThan(10);
  });
});
