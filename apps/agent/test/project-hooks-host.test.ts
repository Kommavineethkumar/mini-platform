// P169: run with MINI_P169_HOST_BIN set to a provider-discovery-disabled mini serve fixture.
// A scripted local Agent turn uses the real view adapter, request queue, and installed Editor.
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { runTurn } from "../src/core/loop";
import { createUiPlatform } from "../src/platform/ui";
import { action, done, FakePlatform, opts, tool } from "./fake";

const binary = process.env.MINI_P169_HOST_BIN;
const agent = "dev.mini.agent";
const hookFile = ".mini/hooks.json";

it.skipIf(!binary).each(["approve", "deny"] as const)(
  "P169: the disposable Host settles a real hooks request (%s) before Agent handles a proposed write",
  async decision => {
    const home = mkdtempSync(join(tmpdir(), "mini-hooks-approval-"));
    const profile = join(home, "profile"), folder = join(home, "workspace");
    mkdirSync(profile); mkdirSync(join(folder, ".mini"), { recursive: true });
    writeFileSync(join(folder, hookFile), JSON.stringify({ version: 1, events: {
      PreToolUse: [{ id: "project-no-writes", actionPattern: "editor.write.v1", handler: { kind: "builtin", name: "deny" } }],
    } }));
    const host = spawn(resolve(binary!), ["serve", "--dev", "--port", "0", "--profile", profile], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: "/usr/bin:/bin", HOME: home, TMPDIR: tmpdir(), MINI_HOME: home, MINI_KEYSTORE: "keyfile",
        MINI_SHELL_ENV: "0", MINI_LOG_DIR: join(home, "logs") },
    });
    let serverLog = "";
    host.stdout.on("data", chunk => { serverLog += chunk; });
    host.stderr.on("data", () => {});
    const ended = new Promise(resolveExit => { host.once("exit", resolveExit); host.once("error", resolveExit); });
    const abort = new AbortController();
    try {
      const url = await vi.waitFor(() => {
        const match = /Mini host running at (http:\/\/127\.0\.0\.1:\d+)/.exec(serverLog);
        expect(match?.[1], "provider-disabled fixture listening on loopback").toBeTruthy();
        return match![1]!;
      }, { timeout: 8_000, interval: 30 });
      const shellReply = await fetch(url + "/api/v1/dev/shell-token");
      expect(shellReply.ok).toBe(true);
      const { token: shell } = await shellReply.json() as { token: string };
      const request = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
        const response = await fetch(url + path, {
          method, headers: { Authorization: `Bearer ${shell}`, "Content-Type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        expect(response.ok, `${method} ${path}: ${response.status}`).toBe(true);
        return response.json() as Promise<T>;
      };
      const { id: workspace } = await request<{ id: string }>("POST", "/api/v1/local/workspaces", { name: "P169 fixture", folder });
      await request("PUT", "/api/v1/contexts/active", { workspace });
      for (const id of [agent, "dev.mini.editor"]) {
        const result = await request<{ status: string; review?: { id: string; capabilities: { id: string; autoGranted: boolean }[] } }>(
          "POST", "/api/v1/apps/install", { source: { kind: "file", path: resolve("../../packages", `${id}.minipkg`) } });
        if (result.review) await request("POST", "/api/v1/apps/install/confirm", {
          reviewId: result.review.id, grants: result.review.capabilities.filter(c => !c.autoGranted).map(c => c.id),
        });
      }
      const { token } = await request<{ token: string }>("POST", `/api/v1/apps/${agent}/token`, {});
      await request("POST", "/api/v1/rules", { actorKind: "any", actionPattern: "editor.read.v1", where: hookFile, decision: "ask" });

      const ui = createUiPlatform({ mini: { context: { workspace }, on: () => () => {} } as unknown as Mini, hostUrl: url, token,
        onEvent: () => {}, onBudget: async () => "stop" });
      const p = new FakePlatform({
        actions: [action("editor.read.v1"), action("editor.write.v1", "local")],
        script: [[tool("edit", "editor__write__v1", { path: "never-written.txt", content: "fixture" }), done("tool_use")], [done()]],
      });
      const reads: string[] = [], offered: string[] = [];
      p.invoke = async (...args) => {
        const result = await ui.invoke(...args);
        if (args[0] === "editor.read.v1" && (args[1] as { path?: string }).path === hookFile) {
          reads.push(result.status);
          if (result.status === "pending") offered.push(result.request);
        }
        return result;
      };
      p.waitRequest = ui.waitRequest.bind(ui);
      Object.assign(p, { watchHookContext: ui.watchHookContext });
      p.now = () => Date.now();
      const turn = runTurn(p, { text: "Make a test edit", options: opts({ mode: "full", context: { workspace } }), signal: abort.signal });
      void turn.catch(() => {});
      await vi.waitFor(() => expect(offered).toHaveLength(1), { timeout: 5_000, interval: 25 });
      expect(p.requests).toHaveLength(0);
      const approvedId = offered[0]!;
      const waiting = await request<{ status: string; action: string; detail: { input: { path: string }; context: { workspace: string } } }>(
        "GET", `/api/v1/requests/${approvedId}`);
      expect(waiting).toMatchObject({ status: "pending", action: "editor.read.v1",
        detail: { input: { path: hookFile }, context: { workspace } } });
      await request("POST", `/api/v1/requests/${approvedId}/decide`, { decision: decision === "approve" ? "allow_once" : "deny" });
      const result = await turn;
      const step = result.run.steps.find(s => s.action === "editor.write.v1");
      expect(step?.status).toBe("denied");
      expect(step?.error).toMatch(decision === "approve" ? /deny builtin/ : /project hooks was denied/);
      expect(reads).toEqual(decision === "approve" ? ["pending", "ok"] : ["pending"]);
      expect(offered).toEqual([approvedId]);
      expect(existsSync(join(folder, "never-written.txt"))).toBe(false);
    } finally {
      abort.abort();
      host.kill("SIGTERM");
      await ended;
      rmSync(home, { recursive: true, force: true });
    }
  },
  20_000,
);
