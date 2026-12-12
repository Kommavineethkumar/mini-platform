// Labs, Ask from where it asked, round seventy (core/askSystem.ts): which kinds macOS has already asked Mini about, so the card's
// note ("macOS may also ask once …") shows only until a yes for that kind was given on this Mac. Kind names only (camera,
// microphone, location, screen): never a site, never from a private tab. Read and written only while the switch is on; it is a
// fact about this Mac, not an answer, so it decides nothing and is never consulted for one.
import { effect, signal } from "@preact/signals";
import { detectPlatform } from "@mini/sdk/shortcut";
import type { PermissionPrompt } from "./core/prompts";
import { noteSystemAsked, readSystemAsked, systemNote, type SystemKind } from "./core/askSystem";
import { KV } from "./core/types";
import { askWhereOn } from "./askWhere";
import { mini } from "./mini";

/** The kinds a yes was given for on this Mac, as last read or noted. */
export const systemAsked = signal<readonly SystemKind[]>([]);

let loaded = false;
/** Read what was kept (once, when the switch is first on). Exported for tests. */
export async function loadSystemAsked(): Promise<void> {
  loaded = true;
  try {
    const kept = readSystemAsked(await mini.kv.get<unknown>(KV.askSystem));
    // Anything noted while the read was out stays.
    const merged = [...kept, ...systemAsked.peek().filter((k) => !kept.includes(k))];
    if (merged.length !== systemAsked.peek().length) systemAsked.value = merged;
  } catch { /* none kept */ }
}
effect(() => {
  if (askWhereOn.value && !loaded) void loadSystemAsked();
});

/** True when Mini runs on a Mac. */
export const onMac = (): boolean => detectPlatform() === "mac";

/** The card's note for this request, with the switch on, or null. */
export const systemNoteFor = (p: Pick<PermissionPrompt, "permission" | "includes">): string | null =>
  askWhereOn.value ? systemNote(p, onMac(), systemAsked.value) : null;

/** The person allowed this request on the card: macOS has now asked about its kinds. Only on a Mac, with the switch on, never private. */
export function noteSystemYes(p: Pick<PermissionPrompt, "permission" | "includes">, privateTab: boolean): void {
  if (!askWhereOn.peek() || privateTab || !onMac()) return;
  const next = noteSystemAsked(systemAsked.peek(), p);
  if (next === systemAsked.peek()) return;
  systemAsked.value = next;
  void mini.kv.set(KV.askSystem, next).catch(() => {});
}
