// @vitest-environment happy-dom
// Customs (labs): the shell tells the Agent which Room its window is in, in `init.room` and with `room` messages
// (CONTRACT § 5). `mini.room` is null until it says, `mini.on("room")` hears each change once, and anything malformed is
// no Room.
import { describe, expect, it } from "vitest";
import { createMini } from "../src/index";
import { fakeRoot, makeFetch, makeShell, tick } from "./harness";

function start(init: Record<string, unknown> = {}) {
  const shell = makeShell({ init });
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot(), document });
  return { shell, mini };
}

describe("mini.room", () => {
  it("is null when the shell says nothing (every app but the Agent, or the lab off)", async () => {
    const { mini } = start();
    await mini.ready();
    expect(mini.room).toBeNull();
  });

  it("takes the Room from init and follows room messages, raising each change once", async () => {
    const { shell, mini } = start({ room: { id: "rm_atlas001", name: "Client Atlas" } });
    await mini.ready();
    expect(mini.room).toEqual({ id: "rm_atlas001", name: "Client Atlas" });
    await tick(); // init's own announcement goes out one task later, like `sidebar` and `audience`
    const heard: unknown[] = [];
    mini.on("room", (r) => heard.push(r));
    shell.send({ type: "room", room: { id: "rm_birch001", name: "Client Birch" } });
    shell.send({ type: "room", room: { id: "rm_birch001", name: "Client Birch" } });
    shell.send({ type: "room", room: { id: 7 } });
    await tick();
    await tick();
    expect(heard).toEqual([{ id: "rm_birch001", name: "Client Birch" }, null]);
    expect(mini.room).toBeNull();
  });

  it("takes the hallway (the lab on, no Room) as an empty id marked hallway, and tells each step in and out once", async () => {
    const { shell, mini } = start({ room: { hallway: true } });
    await mini.ready();
    expect(mini.room).toEqual({ id: "", name: "", hallway: true });
    await tick();
    const heard: unknown[] = [];
    mini.on("room", (r) => heard.push(r));
    shell.send({ type: "room", room: { id: "rm_atlas001", name: "Client Atlas" } });
    shell.send({ type: "room", room: { id: "", name: "", hallway: true } });
    shell.send({ type: "room", room: { id: "", name: "", hallway: true } });
    shell.send({ type: "room", room: { hallway: "yes" } });
    await tick();
    await tick();
    expect(heard).toEqual([{ id: "rm_atlas001", name: "Client Atlas" }, { id: "", name: "", hallway: true }, null]);
  });

  it("carries what each Room holds (Customs walls on panes), by app and entry id, and drops what is malformed", async () => {
    const panes = [{ id: "rm_atlas001", name: "Client Atlas", items: [{ app: "dev.mini.browser", id: "t_portal" }, { app: "dev.mini.notes", id: 7 }, { app: "", id: "x" }] }, { id: 3, items: [] }, { id: "rm_empty", name: "Empty", items: [] }];
    const { shell, mini } = start({ room: { id: "rm_birch001", name: "Client Birch", panes } });
    await mini.ready();
    expect(mini.room).toEqual({ id: "rm_birch001", name: "Client Birch", panes: [{ id: "rm_atlas001", name: "Client Atlas", items: [{ app: "dev.mini.browser", id: "t_portal" }] }] });
    await tick();
    const heard: unknown[] = [];
    mini.on("room", (r) => heard.push(r));
    // The same Room with the same panes is no change; a tab moved out of Atlas is one.
    shell.send({ type: "room", room: { id: "rm_birch001", name: "Client Birch", panes } });
    shell.send({ type: "room", room: { id: "rm_birch001", name: "Client Birch" } });
    await tick();
    await tick();
    expect(heard).toEqual([{ id: "rm_birch001", name: "Client Birch" }]);
  });

  it("keeps an Editor row whose id is a path with spaces or letters outside ASCII, and drops control characters and padding", async () => {
    const items = [{ app: "dev.mini.editor", id: "briefs/Atlas pricing.md" }, { app: "dev.mini.editor", id: "Résumé.md" }, { app: "dev.mini.editor", id: "a\nb.md" }, { app: "dev.mini.editor", id: " pad.md" }, { app: "dev.mini edit", id: "x.md" }];
    const { mini } = start({ room: { id: "rm_birch001", name: "Client Birch", panes: [{ id: "rm_atlas001", name: "Client Atlas", items }] } });
    await mini.ready();
    expect(mini.room?.panes?.[0].items).toEqual([{ app: "dev.mini.editor", id: "briefs/Atlas pricing.md" }, { app: "dev.mini.editor", id: "Résumé.md" }]);
  });
});
