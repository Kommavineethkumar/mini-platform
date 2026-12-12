// @vitest-environment happy-dom
// Customs (labs), a paste from another Room's pane: `mini.ui.pasteRoom(text)` sends `room.paste {id, text}` and resolves
// with the shell's `room.paste.result`, read strictly (CONTRACT § 5). Only a Room's id and name, or `here`, ever come back;
// anything else, and an empty paste, read as nothing.
import { describe, expect, it } from "vitest";
import { createMini } from "../src/index";
import { readRoomPaste } from "../src/ui";
import { fakeRoot, makeFetch, makeShell, tick } from "./harness";

async function start() {
  const shell = makeShell({ init: { room: { id: "rm_birch001", name: "Client Birch" } } });
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot(), document });
  await mini.ready();
  return { shell, mini };
}

async function asked(shell: ReturnType<typeof makeShell>, n = 1) {
  for (let i = 0; i < 5 && shell.fromApp.filter((m) => m.type === "room.paste").length < n; i++) await tick();
  return shell.fromApp.filter((m) => m.type === "room.paste");
}

describe("mini.ui.pasteRoom", () => {
  it("carries only the paste, and resolves with the Room the shell names", async () => {
    const { shell, mini } = await start();
    const p = mini.ui.pasteRoom("400 seats at 12% off, renewal on 1 June");
    const [msg] = await asked(shell);
    expect(msg).toEqual({ mini: 1, type: "room.paste", id: expect.any(String), text: "400 seats at 12% off, renewal on 1 June" });
    shell.send({ type: "room.paste.result", re: msg.id, room: { id: "rm_atlas001", name: "Client Atlas" } });
    await expect(p).resolves.toEqual({ room: { id: "rm_atlas001", name: "Client Atlas" } });
  });

  it("passes on here, and reads an empty or odd answer as nothing", async () => {
    const { shell, mini } = await start();
    const here = mini.ui.pasteRoom("words one two three four");
    const [first] = await asked(shell);
    shell.send({ type: "room.paste.result", re: first.id, here: true });
    await expect(here).resolves.toEqual({ here: true });
    const odd = mini.ui.pasteRoom("words five six seven eight");
    const second = (await asked(shell, 2))[1];
    shell.send({ type: "room.paste.result", re: second.id, room: { id: "rm_atlas001" }, here: "yes" });
    await expect(odd).resolves.toEqual({});
  });

  it("sends nothing for an empty paste", async () => {
    const { shell, mini } = await start();
    await expect(mini.ui.pasteRoom("   ")).resolves.toEqual({});
    expect(shell.fromApp.filter((m) => m.type === "room.paste")).toEqual([]);
  });

  it("reads the answer strictly", () => {
    expect(readRoomPaste(null)).toEqual({});
    expect(readRoomPaste({ here: 1 })).toEqual({});
    expect(readRoomPaste({ room: { id: "", name: "X" } })).toEqual({});
    expect(readRoomPaste({ room: { id: "rm_a", name: "A", text: "secret" }, words: "secret" })).toEqual({ room: { id: "rm_a", name: "A" } });
  });
});
