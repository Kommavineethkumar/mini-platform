import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { portableShortcut, voiceWidget } from "../src/widgets";

const ctx = (settings: Record<string, unknown>, kv: Record<string, unknown>, calls: { capability: string; op: string; args: any }[] = []) => ({
  actor: { kind: "app", appId: "dev.mini.voice" }, context: {}, settings, log: () => {}, invoke: async () => { throw new Error("unused"); },
  async cap(capability: string, op: string, args: any) { calls.push({ capability, op, args }); if (capability !== "storage.kv") throw new Error(`not declared: ${capability}`); return { value: kv[args.key] ?? null } as never; },
}) as unknown as WorkerCtx;

describe("voice widget", () => {
  it("the manifest is valid, the widget needs only storage.kv and the island actions are untouched", () => {
    expect(checkManifest(manifest)).toEqual([]);
    const w = manifest.widgets[0]!;
    expect([w.id, w.privacy, w.needs, w.sizes, w.placements]).toEqual(["status", "public", ["storage.kv"], ["s", "m"], ["sidebar", "dashboard"]]);
    for (const n of w.needs) expect(manifest.capabilities.map((c) => c.id)).toContain(n);
    expect(manifest.actions.find((a) => a.id === w.action)).toMatchObject({ sideEffect: "none", handler: "worker" });
    expect(manifest.actions.map((a) => a.id)).toEqual(expect.arrayContaining(["voice.speak.v1", "voice.stop.v1", "voiceisland.say.v1", "voiceisland.stop.v1"]));
    expect(checkWidgetData(w.preview)).toBeNull();
    expect(JSON.stringify(w.preview).length).toBeLessThanOrEqual(8192);
    expect(manifest.entry.worker).toBe("worker.js");
    expect(Object.keys(worker)).toEqual(["voice.widget.status.v1"]);
  });

  it("reads the real settings and the chosen bot (only whether one is set, never its id)", async () => {
    const calls: { capability: string; op: string; args: any }[] = [];
    const d = await worker["voice.widget.status.v1"]({}, ctx({ shortcut: "Ctrl+Alt+KeyV", language: "de_DE", autoSend: false, speakReplies: false }, { "voice.target": "conv_secret_42" }, calls));
    expect(checkWidgetData(d)).toBeNull();
    expect(calls).toEqual([{ capability: "storage.kv", op: "get", args: { key: "voice.target" } }]);
    expect(d.items.map((i) => [i.id, i.subtitle])).toEqual([["shortcut", "Ctrl+Alt+V"], ["target", "A bot you chose"], ["language", "Deutsch"], ["send", "Answers are silent"]]);
    expect(d.items[1]?.title).toBe("Talk to");
    expect(d.items[3]?.title).toBe("Waits for you to press Done");
    expect(JSON.stringify(d)).not.toContain("conv_secret_42");
  });

  it("falls back to the defaults for missing or wrong settings", async () => {
    const d = await worker["voice.widget.status.v1"]({}, ctx({}, {}));
    expect(checkWidgetData(d)).toBeNull();
    expect(d.items.map((i) => i.subtitle)).toEqual(["⌘/Ctrl+Shift+Space", "Your main agent", "Automatic", "Answers are read aloud"]);
    expect(d.items[3]?.title).toBe("Sends when you stop talking");
    const bad = voiceWidget({ settings: { shortcut: 7, language: "<script>", autoSend: "yes", speakReplies: null }, target: 5 });
    expect(checkWidgetData(bad)).toBeNull();
    expect(bad.items.map((i) => i.subtitle)).toEqual(["⌘/Ctrl+Shift+Space", "Your main agent", "Automatic", "Answers are read aloud"]);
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
