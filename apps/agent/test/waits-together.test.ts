// Requests a run holds on the person at the same time (core/loop.ts).
import { describe, expect, it, vi } from "vitest";
import { runTurn } from "../src/core/loop";
import type { WaitResult } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

describe("two looks that each ask the person at the same time", () => {
  it("the run still waits for the person once one of them is answered", async () => {
    const p = new FakePlatform({
      actions: [action("mail.read.v1"), action("files.read.v1")],
      script: [[tool("a", "mail__read__v1", {}), tool("b", "files__read__v1", {}), done("tool_use")], [text("Both read."), done()]],
    });
    const settle = new Map<string, (w: WaitResult) => void>();
    const allowed = new Set<string>();
    p.invokeImpl = async (id) => (allowed.has(id) ? { status: "ok", output: {} } : { status: "pending", invocation: "i", request: `req_${id}`, expiresAt: 9e12 });
    p.waitImpl = (request) => new Promise((resolve) => settle.set(request, (w) => { allowed.add(request.slice(4)); resolve(w); }));
    const last = () => p.events.flatMap((e) => (e.type === "run" ? [e.run] : [])).at(-1)!;
    const said = () => p.events.flatMap((e) => (e.type === "island" ? [e.state] : [])).at(-1);
    const turn = runTurn(p, { text: "Read both", options: opts() });
    await vi.waitFor(() => expect(settle.size).toBe(2));
    expect(last().status).toBe("waiting");

    settle.get("req_mail.read.v1")!({ status: "allowed", execution: "not_run" });
    await vi.waitFor(() => expect(last().steps.find((s) => s.action === "mail.read.v1")?.status).toBe("ok"));
    expect(last().steps.find((s) => s.action === "files.read.v1")?.status).toBe("waiting");
    expect(last().status).toBe("waiting");
    expect(said()).toBe("needs");

    settle.get("req_files.read.v1")!({ status: "denied" });
    const { run } = await turn;
    expect(run.status).toBe("done");
    const after = p.events.flatMap((e) => (e.type === "run" ? [e.run.status] : []));
    expect(after.lastIndexOf("running")).toBeGreaterThan(after.lastIndexOf("waiting"));
  });
});
