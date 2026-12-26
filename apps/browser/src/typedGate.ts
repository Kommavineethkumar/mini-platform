// Keep what you type (Labs, the Browser's own switch `labsTyped`, off by default; docs/design/typed.md): the small part the Browser
// always has. Everything else (typed.ts, core/typed*.ts, ui/Typed*.tsx) loads once the switch is on.
import { computed, effect, signal } from "@preact/signals";
import type { Offer } from "./core/typed";
import { KV, type Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { mini } from "./mini";
import { settings } from "./state";

export const typedOn = computed(() => settings.value.labsTyped === true);

/** Words typed on the page in front before, whose box is empty now. */
export const typedOffer = signal<{ tabId: string; url: string; host: string; offers: Offer[] } | null>(null);
/** The offer is open, for this tab. */
export const typedPanel = signal<{ tabId: string; x: number; y: number } | null>(null);
/** The list of everything kept is open. */
export const typedList = signal(false);

/** Only a web page of the person's own: a private tab keeps nothing, and what is typed in an Agent's tab may be the Agent's. */
export const mayKeepTyped = <T extends Pick<Tab, "url" | "private" | "agent">>(t: T | null | undefined): t is T => !!t && !t.private && !t.agent && isWebUrl(t.url);

export const TYPED_ROW = "Things you typed…";
export const TYPED_LABEL = "Bring back what you typed";
export function openTypedList(): void { if (typedOn.peek()) typedList.value = true; }

/** Which kept words a clearing takes: from these pages, these sites (and anything under them), this profile, or typed since then. None named: all. */
export interface Forget { pages?: readonly string[]; origins?: readonly string[]; profile?: string; since?: number }
/** History, site data or a profile is cleared: what was typed there goes with it. With the switch off there is nothing kept. */
export async function forgetTyped(which: Forget = {}): Promise<void> {
  if (typedOn.peek()) await (await import("./typed")).forget(which);
}

const LEFT_MS = 10_000;
/** The switch may have been turned off while no Browser was open: then what was kept goes now. */
async function clearLeft(): Promise<void> {
  if (typedOn.peek() || !(await mini.kv.list(KV.typedPrefix)).length || typedOn.peek()) return;
  await (await import("./typed")).removeAll();
}

export function watchTypedLab(): () => void {
  let was = false;
  const left = setTimeout(() => { void clearLeft().catch(() => {}); }, LEFT_MS);
  const end = effect(() => {
    const on = typedOn.value;
    if (on === was) return;
    was = on;
    if (!on) { typedOffer.value = null; typedPanel.value = null; typedList.value = false; }
    void import("./typed").then((m) => { if (typedOn.peek() !== on) return; if (on) m.startTyped(); else void m.stopTyped(); }).catch(() => {});
  });
  return () => { clearTimeout(left); end(); };
}
