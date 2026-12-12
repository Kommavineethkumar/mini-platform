// @vitest-environment happy-dom
// Customs (labs), the crossing: `mini.ui.askInRoom(room, text)` sends `room.ask {id, room, text}` and resolves with the
// shell's `room.ask.result` (CONTRACT § 5). The shell decides and the person presses; the SDK only carries the ask and reads
// the answer, so anything it does not know reads as refused.
import { describe, expect, it } from "vitest";
import { createMini } from "../src/index";
import { fakeRoot, makeFetch, makeShell, tick } from "./harness";

async function start() {
  const shell = makeShell({ init: { room: { id: "rm_atlas001", name: "Client Atlas" } } });
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot(), document });
  await mini.ready();
  return { shell, mini };
}

async function asked(shell: ReturnType<typeof makeShell>, n = 1) {
  for (let i = 0; i < 5 && shell.fromApp.filter((m) => m.type === "room.ask").length < n; i++) await tick();
  return shell.fromApp.filter((m) => m.type === "room.ask");
}

describe("mini.ui.askInRoom", () => {
  it("carries only the Room and the question, and resolves ok on the shell's yes", async () => {
    const { shell, mini } = await start();
    const p = mini.ui.askInRoom("rm_birch001", "What was Birch's last quote?");
    const [msg] = await asked(shell);
    expect(msg).toEqual({ mini: 1, type: "room.ask", id: expect.any(String), room: "rm_birch001", text: "What was Birch's last quote?" });
    shell.send({ type: "room.ask.result", re: msg.id, ok: true });
    await expect(p).resolves.toEqual({ ok: true });
  });

  it("passes on the shell's reason, and reads an unknown one as refused", async () => {
    const { shell, mini } = await start();
    const declined = mini.ui.askInRoom("rm_birch001", "q1");
    const [first] = await asked(shell);
    shell.send({ type: "room.ask.result", re: first.id, ok: false, reason: "declined" });
    await expect(declined).resolves.toEqual({ ok: false, reason: "declined" });
    const odd = mini.ui.askInRoom("rm_birch001", "q2");
    const second = (await asked(shell, 2))[1];
    shell.send({ type: "room.ask.result", re: second.id, ok: false, reason: "go-anyway" });
    await expect(odd).resolves.toEqual({ ok: false, reason: "refused" });
  });

  it("a fresh start carries fresh: true and no words; without it, no fresh field is sent", async () => {
    const { shell, mini } = await start();
    const p = mini.ui.askInRoom("rm_birch001", "", { fresh: true });
    const [msg] = await asked(shell);
    expect(msg).toEqual({ mini: 1, type: "room.ask", id: expect.any(String), room: "rm_birch001", text: "", fresh: true });
    shell.send({ type: "room.ask.result", re: msg.id, ok: true });
    await expect(p).resolves.toEqual({ ok: true });
    void mini.ui.askInRoom("rm_birch001", "q", { fresh: false });
    const second = (await asked(shell, 2))[1];
    expect(second).not.toHaveProperty("fresh");
  });

  it("never reads anything but ok: true as a yes", async () => {
    const { shell, mini } = await start();
    const p = mini.ui.askInRoom("rm_birch001", "q");
    const [msg] = await asked(shell);
    shell.send({ type: "room.ask.result", re: msg.id, ok: "true" });
    await expect(p).resolves.toEqual({ ok: false, reason: "refused" });
  });
});
