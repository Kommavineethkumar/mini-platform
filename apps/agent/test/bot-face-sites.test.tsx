// @vitest-environment happy-dom
// Every place the Agent app names a bot beyond its own chat draws that bot's avatar, in its state: the command
// palette, the @ mention menu, Mail, Work, the card of a hand-off and the Inspector's Bot tab. A chat that is not a
// bot keeps its icon.
import { botLook } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Step } from "../src/core/types";
import { CommandPalette, paletteCommands } from "../src/ui/CommandPalette";
import { MentionMenu, mentionItems } from "../src/ui/Composer";
import { Controller } from "../src/ui/controller";
import { Inspector } from "../src/ui/Inspector";
import { MailView } from "../src/ui/MailView";
import { SubagentCard } from "../src/ui/parts";
import { WorkView } from "../src/ui/WorkView";
import { Chat } from "../src/ui/Chat";
import { CrewCard } from "../src/ui/CrewCard";
import { PanelSwitcher } from "../src/ui/Panel";
import { AgentFaceStack } from "../src/ui/agents/AgentFace";
import { BotFaceOf } from "../src/ui/BotFace";

type Listener = (v: unknown) => void;
type CasArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

function stub() {
  const kv = new Map<string, unknown>();
  const listeners = new Map<string, Set<Listener>>();
  const mini = {
    context: { workspace: "local:w" },
    settings: {},
    on(ev: string, cb: Listener) {
      const set = listeners.get(ev) ?? new Set<Listener>();
      listeners.set(ev, set);
      set.add(cb);
      return () => set.delete(cb);
    },
    kv: {
      get: async (k: string) => kv.get(k),
      set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
      delete: async (k: string) => void kv.delete(k),
    },
    model: { models: async () => [{ id: "m1", provider: "p", default: true }] },
    cap: async (c: string, op: string, arg: CasArg) => {
      if (c === "storage.kv" && op === "compareExchange") {
        const old = kv.get(arg.key);
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(old) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) kv.set(arg.key, structuredClone(arg.replacement.value)); else kv.delete(arg.key);
        return { swapped: true };
      }
      return c === "actions.invoke" && op === "list" ? { actions: [] } : {};
    },
    capStream: async function* () {
      yield { type: "text", text: "Sure." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, kv };
}

const INIT = { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never;

async function controller(s = stub()) {
  const c = new Controller(s.mini as never, INIT);
  await c.load({ openLast: false });
  return { c, s };
}


let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

/** A workspace with the bot Scout, a plain chat, and a new chat open (so neither is the one being looked at). */
async function workspace() {
  const { c } = await controller();
  await c.createBot("Scout", "Reviewer", "Review code.");
  const scout = c.state.conv?.id ?? "";
  c.newChat();
  return { c, scout };
}

const hue = (id: string) => String(botLook(id).hue);
const drawnHue = (el: Element | null | undefined) => el?.querySelector<HTMLElement>(".mini-bot")?.style.getPropertyValue("--bot-h");

describe("a bot's avatar where the app names it", () => {
  it("is in the command palette's row for the bot, and a command keeps its icon", async () => {
    const { c, scout } = await workspace();
    const cmds = paletteCommands(c, c.state);
    expect(cmds.find((x) => x.id === `open.${scout}`)?.botId).toBe(scout);
    expect(cmds.find((x) => x.id === "chat.new")?.botId).toBeUndefined();
    await act(() => c.togglePalette(true));
    await act(() => render(<CommandPalette c={c} s={c.state} />, root));
    const rows = [...root.querySelectorAll(".ag-palette-item")];
    const row = rows.find((r) => r.textContent?.includes("Scout"));
    expect(drawnHue(row)).toBe(hue(scout));
    expect(row?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("idle");
    expect(rows.find((r) => r.textContent?.includes("New chat"))?.querySelector(".mini-bot")).toBeNull();
  });

  it("is in the @ mention menu beside the bot, and a skill keeps its icon", async () => {
    const { c, scout } = await workspace();
    const s = { ...c.state, skills: [{ id: "profile:bug-hunt", name: "bug-hunt", description: "Find a bug", source: "profile" }] };
    const items = mentionItems(s, "@", { kind: "bot", query: "", start: 0, end: 1 } as never);
    expect(items.map((x) => x.kind)).toContain("bot");
    await act(() => render(<MentionMenu s={s} items={items} active={0} onPick={() => undefined} />, root));
    const rows = [...root.querySelectorAll(".mrow")];
    expect(drawnHue(rows.find((r) => r.textContent?.includes("Scout")))).toBe(hue(scout));
    const others = rows.filter((x) => !x.textContent?.includes("Scout"));
    expect(others.length).toBeGreaterThan(0);
    for (const r of others) expect(r.querySelector(".mini-bot")).toBeNull();
  });

  it("heads the bot's mail", async () => {
    const { c, scout } = await workspace();
    const s = { ...c.state, mail: { loading: false, bots: [{ id: scout, title: "Scout", records: [], unread: 0 }] } };
    await act(() => render(<MailView c={c} s={s} />, root));
    expect(drawnHue(root.querySelector(".ag-mail-bot header"))).toBe(hue(scout));
  });

  it("heads the bot's work", async () => {
    const { c, scout } = await workspace();
    const s = { ...c.state, work: { loading: false, team: true, bots: [{ id: scout, title: "Scout", tasks: [] }] } };
    await act(() => render(<WorkView c={c} s={s} />, root));
    // The page opens with its "Scheduled runs waiting for you" section (shown whenever there are bots), so look in the bot's own.
    expect(drawnHue(root.querySelector('.ag-mail-bot[aria-label="Scout: work"] header'))).toBe(hue(scout));
  });

  it("is on the card of a hand-off to the bot, and a sub-task gets a role tile rather than a bot's round face", async () => {
    const { c, scout } = await workspace();
    const step = { id: "st", kind: "tool", title: "Hand off", status: "ok", startedAt: 1, virtual: "handoff", subBotId: scout, subBotTitle: "Scout" } as unknown as Step;
    await act(() => render(<SubagentCard step={step} c={c} />, root));
    expect(drawnHue(root.querySelector(".sub-card"))).toBe(hue(scout));
    await act(() => render(<SubagentCard step={{ ...step, virtual: "delegate", subBotId: undefined, subBotTitle: undefined } as unknown as Step} c={c} />, root));
    // A sub-agent that is no bot is drawn as a tile (AgentFace): the kit's avatar inside `.ag-face`, never a bare bot face.
    expect(root.querySelector(".sub-card .ag-face")).not.toBeNull();
    expect([...root.querySelectorAll(".sub-card .mini-bot")].every((el) => el.closest(".ag-face"))).toBe(true);
  });

  it("heads the Inspector's Bot tab, beside the bot's name", async () => {
    const { c, scout } = await workspace();
    await act(async () => { await c.open(scout); c.toggleInspector(true, "bot"); });
    await act(() => render(<Inspector c={c} s={c.state} />, root));
    const body = root.querySelector(".ag-inspector-body");
    expect(body?.textContent).toContain("Scout");
    expect(drawnHue(body)).toBe(hue(scout));
    expect(body?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("idle");
  });

  // Mail and Work now list only the current roster, so an unknown bot never reaches their headers; the fallback lives
  // in BotFaceOf, which every site uses, so it is checked there.
  it("falls back to the icon for a bot this view does not know", async () => {
    const { c } = await workspace();
    await act(() => render(<h3><BotFaceOf s={c.state} id="gone" size="sm" otherwise={<svg data-fallback="" />} /> Gone</h3>, root));
    expect(root.querySelector(".mini-bot")).toBeNull();
    expect(root.querySelector("svg[data-fallback]")).not.toBeNull();
  });

  it("leaves a bot that is no longer on the roster out of Mail", async () => {
    const { c } = await workspace();
    const s = { ...c.state, mail: { loading: false, bots: [{ id: "gone", title: "Gone", records: [], unread: 0 }] } };
    await act(() => render(<MailView c={c} s={s} />, root));
    expect(root.querySelector('[aria-label="Gone: mail"]')).toBeNull();
  });
});

/** Every bot face in `el` is the bot's orb; a sub-agent's tile (`.ag-face[data-shape="tile"]`) is the only other avatar. */
function orbsIn(el: ParentNode | null | undefined): HTMLElement[] {
  const faces = [...(el?.querySelectorAll<HTMLElement>(".mini-bot") ?? [])];
  for (const f of faces) {
    if (f.closest('.ag-face[data-shape="tile"]')) expect(f.classList.contains("ag-orb")).toBe(false);
    else expect(f.className).toBe("mini-bot ag-orb");
    expect(f.style.getPropertyValue("--ag-bot-letter")).toBe("");
  }
  return faces.filter((f) => f.classList.contains("ag-orb"));
}

describe("a bot is its orb on every surface", () => {
  it("in the chat list, beside the bot's name", async () => {
    const { c, scout } = await workspace();
    await act(() => render(<Chat c={c} />, root));
    const orbs = orbsIn(root);
    expect(orbs.some((f) => f.style.getPropertyValue("--bot-h") === hue(scout))).toBe(true);
  });

  it("in the side panel's switcher, on its button and in its menu", async () => {
    const { c, scout } = await workspace();
    await act(async () => { await c.open(scout); });
    await act(() => render(<PanelSwitcher c={c} s={c.state} />, root));
    const button = root.querySelector(".ag-switch-btn");
    expect(orbsIn(button).map((f) => f.style.getPropertyValue("--bot-h"))).toEqual([hue(scout)]);
    await act(() => (button as HTMLButtonElement).click());
    const item = [...root.querySelectorAll('[role="menuitemradio"]')].find((r) => r.textContent?.includes("Scout"));
    expect(orbsIn(item).map((f) => f.style.getPropertyValue("--bot-h"))).toEqual([hue(scout)]);
  });

  it("on a delegate's card and a hand-off's, round, where a role is a square tile", async () => {
    const { c, scout } = await workspace();
    for (const virtual of ["delegate", "handoff"]) {
      const step = { id: `st_${virtual}`, kind: "tool", title: "Ask Scout", status: "ok", startedAt: 1, virtual, subBotId: scout, subBotTitle: "Scout", subRole: `bot:${scout}` } as unknown as Step;
      await act(() => render(<SubagentCard step={step} c={c} />, root));
      expect(orbsIn(root.querySelector(".sub-card")).map((f) => f.style.getPropertyValue("--bot-h"))).toEqual([hue(scout)]);
    }
  });

  it("in a crew card's member row", async () => {
    const { c, scout } = await workspace();
    const step = { id: "crew", kind: "tool", title: "Crew", status: "running", startedAt: 1, virtualKind: "fanout", children: [
      { id: "k1", task: "Ask Scout", role: `bot:${scout}`, status: "running", startedAt: 1 },
      { id: "k2", task: "Look around", role: "explore", status: "done", startedAt: 1, endedAt: 2 },
    ] } as unknown as Step;
    await act(() => render(<CrewCard step={step} c={c} />, root));
    const [bot, role] = [...root.querySelectorAll(".crew-mhead")];
    expect(orbsIn(bot).map((f) => f.style.getPropertyValue("--bot-h"))).toEqual([hue(scout)]);
    expect(orbsIn(role)).toEqual([]);
    expect(role?.querySelector('.ag-face[data-shape="tile"]')).not.toBeNull();
  });

  it("in a stack of faces (the agents strip and the panel's results), a bot round among the tiles", async () => {
    const { c, scout } = await workspace();
    await act(() => render(<AgentFaceStack s={c.state} agents={[{ id: "a", role: "explore", state: "running" }, { id: "b", role: `bot:${scout}`, state: "done" }]} />, root));
    expect(orbsIn(root).map((f) => f.style.getPropertyValue("--bot-h"))).toEqual([hue(scout)]);
    expect(root.querySelectorAll('.ag-face[data-shape="tile"]')).toHaveLength(1);
  });
});
