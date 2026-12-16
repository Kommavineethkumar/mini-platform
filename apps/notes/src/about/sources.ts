// Where the "Kept about this" panel gets its sections, in the order they are shown:
//  1. Notes itself (`notes.about.v1`), kind "own": its answer is the panel's, and its failure is the panel's error;
//  2. other apps that keep things (`kept.items` v1, @mini/sdk/kept, kept/about.ts), kind "apps": each provider found in
//     the action catalogue is asked through `actions.invoke`, time-boxed, its answer checked at the boundary, and its
//     sections shown as they come in under the provider's name. Whatever another app does, Notes' own sections stand.
// Provider rows exist only in the panel's memory: Notes' worker never asks a provider, so `notes.about.v1`,
// `notes.list.v1` and `notes.search.v1` never return another app's things, and nothing of theirs is stored here.
import { mini } from "@mini/sdk";
import type { NotesActions } from "../core";
import { lookupKept, type KeptCheck, type ShowKept } from "../kept/about";
import { keptClient } from "../kept/host";
import type { AboutSection, AboutSubject } from "./match";

/** One place kept things live. */
export type AboutSource =
  /** Notes' own: `lookup` answers only the sections that hold something, in the order they are shown. */
  | { id: string; kind: "own"; lookup(subject: AboutSubject): Promise<AboutSection[]> }
  /** Other apps': `lookup` shows each app's sections as it answers, and never rejects. */
  | { id: string; kind: "apps"; lookup(subject: AboutSubject, show: ShowKept): Promise<void> };

/** The action's input for a subject the panel already checked. */
export function lookupInput(s: AboutSubject): NonNullable<NotesActions["notes.about.v1"]["input"]> {
  if (s.kind === "page") return { url: s.url, title: s.title };
  if (s.kind === "chat") return { chatId: s.chatId, title: s.title };
  return { path: s.path, title: s.title, ...(s.page ? { page: s.page } : {}) };
}

/** Notes itself: the same action an agent or another app calls. */
export const notesSource: AboutSource = {
  id: "notes",
  kind: "own",
  lookup: async (subject) => (await mini.typed<NotesActions>().call("notes.about.v1", lookupInput(subject))).sections,
};

/** The apps that answer `kept.items`, asked from this view. */
export const keptSource: AboutSource = {
  id: "kept",
  kind: "apps",
  lookup: (subject, show) => lookupKept(keptClient(), subject, show),
};

/** Every source, in the order their sections are shown. */
export const ABOUT_SOURCES: readonly AboutSource[] = [notesSource, keptSource];

/**
 * Notes' own sections, one source after the other; a source that fails fails the lookup and the panel says so. With
 * `onKept`, the other apps' sources are asked at the same time and show their sections through it as they answer
 * (`settled` once every one has answered or timed out); they never fail the lookup and are not waited for.
 */
export async function lookupAbout(subject: AboutSubject, onKept?: ShowKept, sources: readonly AboutSource[] = ABOUT_SOURCES): Promise<AboutSection[]> {
  const apps = sources.filter((s) => s.kind === "apps");
  if (onKept) {
    // Each source's latest groups, joined in source order; settled when every source is.
    const groups = apps.map(() => [] as Parameters<ShowKept>[0]);
    const done = apps.map(() => false);
    const checks = apps.map<KeptCheck>(() => "complete");
    const show = () => onKept(groups.flat(), done.every(Boolean), checks.includes("unavailable") ? "unavailable" : checks.includes("waiting") ? "waiting" : "complete");
    if (!apps.length) show();
    apps.forEach((s, i) => {
      const mine: ShowKept = (g, settled, check) => { groups[i] = g; done[i] = settled; checks[i] = check; show(); };
      void s.lookup(subject, mine).catch(() => mine(groups[i] ?? [], true, "unavailable"));
    });
  }
  const all = await Promise.all(sources.map((s) => (s.kind === "own" ? s.lookup(subject) : [])));
  return all.flat();
}

/** Save a note jotted about the subject (match.ts `jotInput`), through the same `notes.create.v1` as everything else. */
export function createJot(input: Record<string, unknown>, expectedWorkspace: string | undefined): Promise<unknown> {
  return mini.call("notes.create.v1", { ...input, ...(expectedWorkspace ? { expectedWorkspace } : {}) });
}
