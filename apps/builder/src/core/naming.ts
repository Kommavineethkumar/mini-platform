// An app's name and icon, changed together (docs/design/builder-app-icons.md). The app's id is made once and never follows its
// name, so what the app keeps, what it may use, its schedules, its shared records and the links other apps hold all stay. What does
// change is the package Mini has, so an app that is already in Mini is sent there again: the version Mini has now, with only the
// new name and icon, never the changes the person has not published yet. Pure apart from `commit`, which hashes. No DOM, no Preact.
import { faceOf, type FaceSource, glyphName, hashOf, type IconChoice } from "./appIcon";
import { commit, withApp } from "./app/history";
import { MAX_NAME } from "./draftCreate";
import type { AppDraft, Draft, Turn } from "./types";

/** What a person can set for an app. An icon that is left out follows the app. */
export interface Naming { name: string; icon?: IconChoice }
export const namingOf = (d: Pick<Draft, "name" | "icon">): Naming => ({ name: d.name, ...(d.icon ? { icon: d.icon } : {}) });

/** The draft under this name and icon. */
export function withNaming(d: Draft, to: Naming): Draft {
  const { icon: _old, ...rest } = d;
  return { ...rest, name: to.name, ...(to.icon && Object.keys(to.icon).length > 0 ? { icon: to.icon } : {}) };
}

/** The app's name and how its icon looks, as one line to compare: what a sent package was called and drawn as. */
export function lookOf(d: FaceSource): string {
  const face = faceOf(d);
  return JSON.stringify([d.name.trim() || d.app?.header.name || "", face.glyph || face.letters, face.colour, ...(face.drawn ? [hashOf(JSON.stringify(face.drawn))] : [])]);
}

const decoded = (text: string): string => text
  .replace(/&(?:amp|#38);/g, "&").replace(/&(?:lt|#60);/g, "<").replace(/&(?:gt|#62);/g, ">").replace(/&(?:quot|#34);/g, '"').replace(/&(?:apos|#39);/g, "'")
  .replace(/\s+/g, " ").trim();
const encoded = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The page with its own name changed: the document's title, and the first `<h1>` that says exactly one of the names it had. Anything
 * else that happens to hold the name (a tab, a record, a line of script) is left for the person to change by asking.
 */
export function renameInPage(html: string, had: readonly string[], to: string): string {
  const names = new Set(had.map(decoded).filter(Boolean));
  if (names.size === 0) return html;
  // Script and style text is stepped over, so a heading written inside the app's code is never touched.
  const parts = html.split(/(<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script\s*>|<style\b[\s\S]*?<\/style\s*>)/i);
  const seen = { title: false, h1: false };
  return parts.map((part, i) => (i % 2 ? part : part.replace(/(<(title|h1)\b[^>]*>)([^<]*)(<\/\2\s*>)/gi, (all, open: string, tag: string, text: string, close: string) => {
    const kind = tag.toLowerCase() as "title" | "h1";
    if (seen[kind] || !names.has(decoded(text))) return all;
    seen[kind] = true;
    return `${open}${encoded(to)}${close}`;
  }))).join("");
}

/** The names an app's page may go by: the one the person sees, and the one it was made with. */
const pageNames = (d: Pick<Draft, "name" | "app">): string[] => [d.name, d.app?.header.name ?? ""];

/** What the step says in the chat, as the person would have asked for it. */
export function namingAsk(from: Draft, to: Draft): string {
  const renamed = from.name !== to.name ? `Rename it to “${to.name}”` : "";
  const [was, now] = [faceOf(from), faceOf(to)];
  const drawn = now.drawn && !was.drawn ? "use the icon Mini drew" : was.glyph !== now.glyph || (was.drawn && !now.drawn) ? `use ${now.glyph ? `the ${glyphName(now.glyph).toLowerCase()} icon` : "its initials as the icon"}` : was.colour !== now.colour ? "change the colour of its icon" : "";
  const said = [renamed, drawn].filter(Boolean).join(" and ");
  return said ? said.charAt(0).toUpperCase() + said.slice(1) : "Change its icon";
}
/** What Builder says under it, so it is clear that no model ran and what stayed. */
export const NAMING_SAY = "Done. What it keeps and what it may use stay the same.";

/**
 * The draft with a new name and icon. For an app it is a step of its own, so the chat shows it and Undo takes it back. The same
 * draft when nothing changed. An empty name keeps the one there is.
 */
export async function named(d: Draft, to: Naming): Promise<Draft> {
  const name = to.name.trim().slice(0, MAX_NAME) || d.name;
  const next = withNaming(d, { name, ...(to.icon ? { icon: to.icon } : {}) });
  if (next.name === d.name && lookOf(next) === lookOf(d)) return d;
  if (!d.app) return next;
  const html = name !== d.name ? renameInPage(d.app.html, pageNames(d), name) : d.app.html;
  const app = await commit(d.app, { html, header: { ...d.app.header, name }, ask: namingAsk(d, next), say: NAMING_SAY, status: "done", naming: { from: namingOf(d), to: namingOf(next) }, mine: true });
  return withApp(next, app);
}

/**
 * The draft moved to another version of its app (Undo, Redo, Go back to this version): a name or icon changed on the way is taken
 * back or put again, in order. Any other step leaves both alone.
 */
export function movedTo(d: Draft, app: AppDraft): Draft {
  const from = d.app?.head ?? app.head;
  let next = withApp(d, app);
  const step = (t: Turn | undefined, to: "from" | "to") => { if (t?.naming) next = withNaming(next, t.naming[to]); };
  for (let i = from; i > app.head; i -= 1) step(app.turns[i], "from");
  for (let i = from + 1; i <= app.head; i += 1) step(app.turns[i], "to");
  return next;
}

/** The turn an installed version was made from: its place in the app's history, or -1 when that is not known. */
export function sentTurn(d: Pick<Draft, "app" | "sent">, version: string): number {
  const from = d.sent?.find((x) => x.version === version);
  return d.app && from ? d.app.turns.findIndex((t) => t.id === from.turn) : -1;
}

/**
 * What to send to Mini after a new name or icon: the version Mini has, under the new ones, and the turn that is. Null when that
 * version is no longer kept (or is not known), so sending anything would publish changes the person has not published.
 */
export function installedCopy(before: Draft, after: Draft, version: string): { draft: Draft; turn: string } | null {
  if (!before.app || !after.app) return null;
  const known = sentTurn(before, version);
  // An app with one version, and nothing kept about how it was sent: that one is what Mini has.
  const at = known < 0 && before.app.turns.length === 1 && !before.sent?.length ? 0 : known;
  const turn = before.app.turns[at];
  if (!turn) return null;
  if (at === before.app.head) return { draft: after, turn: after.app.turns[after.app.head]?.id ?? turn.id };
  const page = before.app.snapshots[turn.sha];
  if (page === undefined) return null;
  const header = turn.header ?? before.app.header;
  const html = renameInPage(page, [...pageNames(before), header.name], after.name);
  return { draft: { ...after, app: { ...before.app, html, header: { ...header, name: after.name }, head: at } }, turn: turn.id };
}
