// Other apps' sections in the "Kept about this" panel: the `kept.items` providers asked about the panel's subject. One
// `AboutSource` of kind "apps" (about/sources.ts `ABOUT_SOURCES`), which shows each provider's sections as it answers.
import type { KeptProvider, KeptSection, KeptSource, KeptSubject } from "@mini/sdk/kept";
import type { AboutSubject } from "../about/match";
import type { KeptClient } from "./client";

/** Rows a provider's section shows in the panel: a glance, like Notes' own "From this site". */
export const KEPT_PANEL_ROWS = 5;

/** One provider's answer, as the panel draws it. `provider` is the app Notes ASKED, never a name found in the answer. */
export interface KeptGroup {
  provider: KeptProvider;
  sections: KeptSection[];
  /** The provider's sources by id (labels, which are private), when its list answered; empty when it did not. */
  sources: ReadonlyMap<string, KeptSource>;
}

/** A settled check can be incomplete, without saying which app or why it failed. */
export type KeptCheck = "complete" | "waiting" | "unavailable";

/** Called as checks finish: every group so far, whether all settled, and whether every check succeeded. */
export type ShowKept = (groups: KeptGroup[], settled: boolean, check: KeptCheck) => void;

/** The panel's subject as the spec's `subject`: the same fields Notes' own lookup takes. */
export function keptSubject(s: AboutSubject): KeptSubject {
  if (s.kind === "page") return { kind: "page", url: s.url, title: s.title };
  if (s.kind === "chat") return { kind: "chat", chatId: s.chatId, title: s.title };
  return { kind: "document", path: s.path, title: s.title };
}

/**
 * Whether `provider` is asked about `s`. It needs an about action. A chat is asked of the app whose chat it is (the
 * app Mini's shell vouched for, about/source.ts) and of no other, so one app never learns which of another app's chats
 * the person has open. A page or a document is asked of every provider: that is what the panel is for.
 */
export function asksAbout(provider: KeptProvider, s: AboutSubject): boolean {
  return !!provider.about && (s.kind !== "chat" || s.appId === provider.appId);
}

/** Whether every row of `section` comes from a source its provider marks private. */
export function sectionPrivate(section: KeptSection, sources: ReadonlyMap<string, KeptSource>): boolean {
  return section.items.length > 0 && section.items.every((i) => sources.get(i.source)?.private === true);
}

/**
 * Ask every provider about `subject` at once, and `show` the groups as they answer (a provider with nothing to say,
 * or that is slow, refuses or answers nonsense, adds no group). Resolves when all have answered or timed out. Never
 * rejects: whatever another app does, Notes' own sections are not touched.
 */
export async function lookupKept(client: KeptClient, subject: AboutSubject, show: ShowKept): Promise<void> {
  const discovery = await client.discoverProviders().catch(() => null);
  if (!discovery?.ok) { show([], true, "unavailable"); return; }
  const providers = discovery.value.filter((p) => asksAbout(p, subject));
  if (!providers.length) { show([], true, "complete"); return; }
  const ks = keptSubject(subject);
  const answered = new Map<string, KeptGroup>();
  let left = providers.length;
  let waiting = false, unavailable = false;
  const emit = () => {
    try {
      show(providers.flatMap((p) => answered.get(p.appId) ?? []), left === 0, unavailable ? "unavailable" : waiting ? "waiting" : "complete");
    } catch { /* the panel's own trouble, not a provider's */ }
  };
  await Promise.all(providers.map(async (p) => {
    try {
      const [about, sources] = await Promise.all([client.about(p, ks, KEPT_PANEL_ROWS), client.sources(p)]);
      if (about.ok && about.value.sections.length) {
        answered.set(p.appId, { provider: p, sections: about.value.sections, sources: new Map((sources ?? []).map((s) => [s.id, s])) });
      } else if (!about.ok) {
        if (about.reason === "held") waiting = true;
        else unavailable = true;
      }
    } catch { unavailable = true; }
    left--;
    emit();
  }));
}
