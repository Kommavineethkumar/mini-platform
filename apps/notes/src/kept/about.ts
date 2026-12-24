// Other apps' sections in the "Kept about this" panel: the `kept.items` providers asked about the panel's subject. One
// `AboutSource` of kind "apps" (about/sources.ts `ABOUT_SOURCES`), which shows each provider's sections as it answers.
import { keptSourceOf, type KeptProvider, type KeptSection, type KeptSource, type KeptSubject } from "@mini/sdk/kept";
import type { AboutSubject } from "../about/match";
import type { KeptClient, KeptReason } from "./client";

/** Rows a provider's section shows in the panel: a glance, like Notes' own "From this site". */
export const KEPT_PANEL_ROWS = 5;

/** One provider's answer, as the panel draws it. `provider` is the app Notes ASKED, never a name found in the answer. */
export interface KeptGroup {
  provider: KeptProvider;
  sections: KeptSection[];
  /** The provider's sources by id (labels, which are private), when its list answered; empty when it did not. */
  sources: ReadonlyMap<string, KeptSource>;
}

/** An app whose boards or chats are not all in the list, and why. `partial`: it did not look through everything. */
export interface KeptMiss { appId: string; app: string; reason: KeptReason | "partial" }

/** Called each time a provider answers: every group so far, in provider order, whether all have answered, and then what is missing. */
export type ShowKept = (groups: KeptGroup[], settled: boolean, missing?: KeptMiss[]) => void;

/** Mini's own apps that make things from a page or a PDF: when one of them did not answer, the panel says what is not listed. */
export const MADE_IN: readonly { appId: string; app: string }[] = [{ appId: "dev.mini.canvas", app: "Canvas" }, { appId: "dev.mini.agent", app: "Agent" }];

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
  let providers: KeptProvider[] = [];
  try {
    providers = (await client.providers()).filter((p) => asksAbout(p, subject));
  } catch {
    providers = [];
  }
  const ks = keptSubject(subject), source = keptSourceOf(ks) ?? undefined;
  const missed = new Map<string, KeptMiss["reason"]>();
  // With no app at all in the list, the list itself may not have come: that says nothing of any one app.
  const missing = (): KeptMiss[] => (source && providers.length ? MADE_IN : []).flatMap((m) => {
    const reason = providers.some((p) => p.appId === m.appId) ? missed.get(m.appId) : "absent";
    return reason ? [{ ...m, reason }] : [];
  });
  if (!providers.length) { show([], true, missing()); return; }
  const answered = new Map<string, KeptGroup>();
  let left = providers.length;
  const emit = () => {
    try {
      show(providers.flatMap((p) => answered.get(p.appId) ?? []), left === 0, left === 0 ? missing() : []);
    } catch { /* the panel's own trouble, not a provider's */ }
  };
  await Promise.all(providers.map(async (p) => {
    try {
      const [about, sources] = await Promise.all([client.about(p, ks, KEPT_PANEL_ROWS, source), client.sources(p)]);
      if (about.ok && about.value.sections.length) {
        answered.set(p.appId, { provider: p, sections: about.value.sections, sources: new Map((sources ?? []).map((s) => [s.id, s])) });
      }
      if (!about.ok) missed.set(p.appId, about.reason);
      else if (about.value.partial) missed.set(p.appId, "partial");
    } catch { missed.set(p.appId, "error"); }
    left--;
    emit();
  }));
}
