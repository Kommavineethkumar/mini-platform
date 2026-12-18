// A group the Browser named from its tabs follows them through the Browser's own state: the name of the group changes when the
// tabs of another site take over, and stays when the person has named it.
import { afterEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { ready as init } from "../mini";
import { boot, dispatch, tabs } from "../state";

const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));
afterEach(() => { document.body.innerHTML = ""; });

const open = (id: string, url: string, group?: string) => dispatch({ type: "open", id, url, title: id, group, now: Date.now(), activate: false });
const groupName = (id: string) => tabs.value.groups.find((g) => g.id === id)?.name;

it("an auto-named group is renamed through the real state as tabs come, and a renamed one is left alone", async () => {
  await init(); await boot({ wipePrivate: false });
  const root = document.createElement("div"); document.body.appendChild(root);
  try {
    await act(async () => { render(h(Main, {}), root); await wait(); });
    await act(async () => {
      await open("t_gn_a", "https://github.com/a");
      await dispatch({ type: "createGroup", id: "g_gn_1", name: "Github", tabId: "t_gn_a", autoNamed: true });
      await dispatch({ type: "createGroup", id: "g_gn_2", name: "Github", tabId: undefined });
      await wait();
    });
    expect(groupName("g_gn_1")).toBe("Github");
    await act(async () => {
      for (const n of ["b", "c"]) await open(`t_gn_${n}`, `https://rust-lang.org/${n}`, "g_gn_1");
      await wait(150);
    });
    expect(groupName("g_gn_1")).toBe("Rust-lang");
    expect(groupName("g_gn_2")).toBe("Github");
  } finally { render(null, root); root.remove(); }
});
