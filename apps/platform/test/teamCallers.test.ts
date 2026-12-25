// Another app never reads the person's team or writes to it in their name through Platform tools.
import { expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { fakePortal } from "./fakePortal";

const run = worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<unknown>>;
const team = manifest.actions.map((a) => a.id).filter((id) => id.startsWith("platform.team."));
const app = (appId: string) => ({ actor: { kind: "app", appId } }) as unknown as Partial<WorkerCtx>;

it.each(team)("refuses another app: %s", async (id) => {
  const p = fakePortal({});
  await expect(run[id]({}, p.ctx(app("dev.acme.board")))).rejects.toMatchObject({ code: "forbidden", message: "Only you and your assistants can use what your team has here." });
  expect([p.read, p.sent]).toEqual([[], []]);
});

it("does not hand another app the person's direct messages, and sends nothing for it", async () => {
  const p = fakePortal({});
  const ben = Object.assign(p.channel("", ["u_asha", "u_ben"]), { kind: "dm" as const });
  p.say(ben, "u_ben", "Only for Asha");
  await expect(run["platform.team.messages.v1"]({ with: "Ben" }, p.ctx(app("dev.acme.board")))).rejects.toMatchObject({ code: "forbidden" });
  await expect(run["platform.team.message.send.v1"]({ to: "Ben", text: "Hi" }, p.ctx(app("dev.acme.board")))).rejects.toMatchObject({ code: "forbidden" });
  expect(p.sent).toEqual([]);
  for (const mine of [{ actor: { kind: "user" } } as Partial<WorkerCtx>, {}, app("dev.mini.agent"), app("dev.mini.recipes")])
    expect(JSON.stringify(await run["platform.team.messages.v1"]({ with: "Ben" }, p.ctx(mine)))).toContain("Only for Asha");
});
