import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import type { WorkerCtx } from "@mini/sdk/worker";
import { redactWidgetOutput } from "@mini/types/redaction";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { portableShortcut, recentWidget, voiceWidget } from "../src/widgets";

type Invoke = (action: string, input?: unknown) => Promise<unknown>;
const ctx = (settings: Record<string, unknown>, kv: Record<string, unknown>, calls: { capability: string; op: string; args: unknown }[] = [], invoke: Invoke = async () => { throw new Error("unused"); }) => ({
  actor: { kind: "app", appId: "dev.mini.voice" }, context: {}, settings, log: () => {}, invoke,
  async cap(capability: string, op: string, args: any) { calls.push({ capability, op, args }); if (capability !== "storage.kv") throw new Error(`not declared: ${capability}`); return { value: kv[args.key] ?? null } as never; },
}) as unknown as WorkerCtx;

describe("voice widget", () => {
  it("the manifest is valid, the widget needs only storage.kv and the island actions are untouched", () => {
    expect(checkManifest(manifest)).toEqual([]);
    const w = manifest.widgets[0];
    expect([w.id, w.privacy, w.needs, w.sizes, w.placements]).toEqual(["status", "public", ["storage.kv"], ["s", "m"], ["sidebar", "dashboard"]]);
    for (const n of w.needs) expect(manifest.capabilities.map((c) => c.id)).toContain(n);
    expect(manifest.actions.find((a) => a.id === w.action)).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(manifest.actions.map((a) => a.id)).toEqual(expect.arrayContaining(["voice.speak.v1", "voice.stop.v1", "voiceisland.say.v1", "voiceisland.stop.v1"]));
    expect(checkWidgetData(w.preview)).toBeNull();
    expect(JSON.stringify(w.preview).length).toBeLessThanOrEqual(8192);
    expect(manifest.entry.worker).toBe("worker.js");
    expect(Object.keys(worker)).toEqual(["voice.widget.status.v1", "voice.widget.recent.v1", "voice.message.v1", "voice.widget.messages.v1", "voice.message.send.v1", "voice.message.heard.v1"]);
  });

  it("reads the real settings and the chosen bot (only whether one is set, never its id)", async () => {
    const calls: { capability: string; op: string; args: unknown }[] = [];
    const d = await worker["voice.widget.status.v1"]({}, ctx({ shortcut: "Ctrl+Alt+KeyV", language: "de_DE", autoSend: false, speakReplies: false }, { "voice.target": "conv_secret_42" }, calls));
    expect(checkWidgetData(d)).toBeNull();
    expect(calls).toEqual([{ capability: "storage.kv", op: "get", args: { key: "voice.target" } }]);
    expect(d.items[0]?.title).toBe("Ctrl+Alt+V"); // all the small size shows of the rows
    expect(d.items.map((i) => [i.id, i.subtitle])).toEqual([["shortcut", "Talk shortcut"], ["target", "A bot you chose"], ["language", "Deutsch"], ["send", "Answers are silent"]]);
    expect(d.items[1]?.title).toBe("Talk to");
    expect(d.items[3]?.title).toBe("Waits for you to press Send");
    expect(JSON.stringify(d)).not.toContain("conv_secret_42");
  });

  it("falls back to the defaults for missing or wrong settings", async () => {
    const d = await worker["voice.widget.status.v1"]({}, ctx({}, {}));
    expect(checkWidgetData(d)).toBeNull();
    expect(d.items.map((i) => i.subtitle)).toEqual(["Talk shortcut", "Your main agent", "Automatic", "Answers are read aloud"]);
    expect(d.items[0]?.title).toBe("⌘/Ctrl+Shift+Space");
    expect(d.items[3]?.title).toBe("Sends when you stop talking");
    const bad = voiceWidget({ settings: { shortcut: 7, language: "<script>", autoSend: "yes", speakReplies: null }, target: 5 });
    expect(checkWidgetData(bad)).toBeNull();
    expect(bad.items.map((i) => i.title)[0]).toBe("⌘/Ctrl+Shift+Space");
    expect(bad.items.map((i) => i.subtitle)).toEqual(["Talk shortcut", "Your main agent", "Automatic", "Answers are read aloud"]);
    expect(checkWidgetData(voiceWidget({ settings: null }))).toBeNull();
    // A language the picker does not name shows its code; the preview says what the live widget says.
    expect(voiceWidget({ settings: { language: "nl-NL" } }).items[2]?.subtitle).toBe("nl-NL");
    expect(manifest.widgets[0]?.preview.items?.[1]?.title).toBe("Talk to");
  });

  it("formats a shortcut without needing to know the platform, and keeps the glance short", () => {
    expect(portableShortcut("Mod+Shift+Space")).toBe("⌘/Ctrl+Shift+Space");
    expect(portableShortcut("Cmd+KeyM")).toBe("⌘+M");
    expect(portableShortcut("")).toBe("⌘/Ctrl+Shift+Space");
    expect(portableShortcut(undefined)).toBe("⌘/Ctrl+Shift+Space");
    const d = voiceWidget({ settings: { shortcut: "Ctrl+Alt+Shift+Super+Backquote+Backquote+Backquote" } });
    expect(d.glance.text.length).toBeLessThanOrEqual(24);
  });
});

// WG-VOICE1: the last 5 transcripts, only while "Keep my last 5 transcripts" is on.
describe("recent transcripts widget", () => {
  const NOW = 1_765_000_000_000;
  const kept = [
    { text: "What is on my calendar this afternoon?", at: NOW - 60_000, botId: "" },
    { text: "Draft a reply\nto the design thread", at: NOW - 120_000, botId: "bot_writer" },
    { text: "Rerun the failing shard", at: NOW - 180_000, botId: "bot_gone" },
  ];
  const bots = async (action: string) => {
    if (action !== "agent.bots.list.v1") throw new Error(`unexpected ${action}`);
    return { bots: [{ id: "bot_writer", title: "Writer" }, { id: "bot_other", title: "Other" }] };
  };

  it("is declared private, needs only what Voice declares, and its preview is valid and marks every row private", () => {
    const w = manifest.widgets.find((x) => x.id === "recent");
    if (!w) throw new Error("the recent widget is not declared");
    expect([w.privacy, w.needs, w.action]).toEqual(["private", ["storage.kv", "actions.invoke"], "voice.widget.recent.v1"]);
    for (const n of w.needs) expect(manifest.capabilities.map((c) => c.id)).toContain(n);
    expect(manifest.actions.find((a) => a.id === w.action)).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(checkWidgetData(w.preview)).toBeNull();
    expect(w.preview.items?.every((i) => (i as { private?: boolean }).private === true)).toBe(true);
    expect(JSON.stringify(w.preview).length).toBeLessThanOrEqual(8192);
  });

  it("shows what was said, newest first, with when and which bot by name, never a bot id", async () => {
    const calls: { capability: string; op: string; args: unknown }[] = [];
    const d = await worker["voice.widget.recent.v1"]({}, ctx({}, { "voice.recent": kept }, calls, bots));
    expect(checkWidgetData(d)).toBeNull();
    expect(calls).toEqual([{ capability: "storage.kv", op: "get", args: { key: "voice.recent" } }]);
    expect(d.kind).toBe("list");
    if (d.kind !== "list") return;
    expect(d.items.map((i) => [i.title, i.subtitle, i.time, i.private])).toEqual([
      ["What is on my calendar this afternoon?", "To your main agent", NOW - 60_000, true],
      ["Draft a reply to the design thread", "To Writer", NOW - 120_000, true],
      ["Rerun the failing shard", "To a bot you chose", NOW - 180_000, true],
    ]);
    expect(d.glance).toEqual({ text: "3 recent requests", icon: "mic" });
    const json = JSON.stringify(d);
    expect(json).not.toContain("bot_writer");
    expect(json).not.toContain("bot_gone");
  });

  it("shows at most 5 and the first 200 characters, whatever storage holds", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ text: `${i} ${"word ".repeat(80)}`, at: NOW - i * 1000, botId: "" }));
    const d = recentWidget({ settings: {}, recent: many }, NOW);
    expect(checkWidgetData(d)).toBeNull();
    if (d.kind !== "list") throw new Error("expected a list");
    expect(d.items).toHaveLength(5);
    expect(d.items[0]?.title.startsWith("0 word")).toBe(true);
    for (const i of d.items) expect(i.title.length).toBeLessThanOrEqual(200);
  });

  it("does not ask the Agent when no row went to a bot, and copes when the Agent cannot say", async () => {
    let asked = 0;
    const counting: Invoke = async () => { asked++; return { bots: [] }; };
    await worker["voice.widget.recent.v1"]({}, ctx({}, { "voice.recent": [kept[0]] }, [], counting));
    expect(asked).toBe(0);
    const d = await worker["voice.widget.recent.v1"]({}, ctx({}, { "voice.recent": kept }, [], async () => { throw new Error("not installed"); }));
    expect(checkWidgetData(d)).toBeNull();
    if (d.kind !== "list") throw new Error("expected a list");
    expect(d.items.map((i) => i.subtitle)).toEqual(["To your main agent", "To a bot you chose", "To a bot you chose"]);
  });

  it("says so in plain words when nothing is kept yet", async () => {
    for (const v of [undefined, null, [], "junk", [{ text: "" }]]) {
      const d = await worker["voice.widget.recent.v1"]({}, ctx({ keepRecent: true }, { "voice.recent": v }));
      expect(checkWidgetData(d)).toBeNull();
      expect(d.kind).toBe("empty");
      if (d.kind === "empty") expect(d.empty.text).toBe("Nothing said yet. Your last 5 requests to Voice show up here.");
    }
  });

  it("with keeping off reads nothing and says that Voice is not keeping what you say", async () => {
    const calls: { capability: string; op: string; args: unknown }[] = [];
    const d = await worker["voice.widget.recent.v1"]({}, ctx({ keepRecent: false }, { "voice.recent": kept }, calls, bots));
    expect(calls).toEqual([]);
    expect(checkWidgetData(d)).toBeNull();
    expect(d.kind).toBe("empty");
    if (d.kind === "empty") expect(d.empty.text).toMatch(/^Voice is not keeping what you say\. Turn on Keep my last 5 transcripts/);
    expect(JSON.stringify(d)).not.toContain("calendar");
  });

  it("shows none of the words to a locked or presented Mini, and the glance only counts", () => {
    const d = recentWidget({ settings: {}, recent: kept, botNames: { bot_writer: "Writer" } }, NOW);
    for (const audience of [{ presenting: true }, { locked: true }, { surface: "island" as const }]) {
      const r = redactWidgetOutput(d, "private", audience);
      const shown = JSON.stringify(r);
      for (const e of kept) expect(shown).not.toContain(e.text.slice(0, 12));
    }
  });
});
