// The pretend host of the task score against the real one: both answer the calls of crates/mini-host/testdata/agent-calls.json
// (the host's side is crates/mini-host/src/agent_calls_tests.rs).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ActionInfo, Mode } from "../../../src/core/types";
import { World } from "./world";

interface Call { name: string; mode: Mode; asked?: Mode; action: string; input: Record<string, unknown>; answer: string; message?: string }
const file = JSON.parse(readFileSync(join(__dirname, "../../../../../crates/mini-host/testdata/agent-calls.json"), "utf8")) as { actions: ActionInfo[]; calls: Call[] };

class Shop extends World {
  constructor(mode: Mode) { super({}, () => "allow", mode); this.actions = file.actions.map((a) => ({ ...a, appId: "dev.test.shop", appName: "Shop" })); }
  protected override async app() { return { ok: true }; }
}

describe("the pretend host answers as Mini's host does", () => {
  for (const c of file.calls) it(c.name, async () => {
    const got = await new Shop(c.mode).invoke(c.action, c.input, "run", c.asked).then(
      (r) => (r.status === "denied" ? { answer: r.error.code, message: r.error.message } : { answer: r.status }),
      (e: { code: string; message: string }) => ({ answer: e.code, message: e.message }),
    );
    expect(got).toMatchObject({ answer: c.answer, ...(c.message ? { message: c.message } : {}) });
  });
});
