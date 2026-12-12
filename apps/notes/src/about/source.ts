// Whose chat the "Kept about this" panel is about, and the link a note jotted there keeps to it. A chat is named by
// ids, and who it belongs to comes from Mini, never from the data (Kin, CONTRACT § 3.4).
import { KIN_SOURCE_FIELD, kinSourceOf } from "@mini/types";
import { APP_ID, type NoteSource } from "../core";
import { aboutSubject, type AboutSubject } from "./match";

/**
 * The subject the panel's view params name. A page (`url`) or a document (`path`) is read from the params as untrusted
 * text. A chat is read only from `kinFrom` as Mini's shell stamped it (`{ id, appId }`, the app that opened the panel
 * and its own sidebar entry: `stampKinSource`), so an app can only ask about, and have a note cite, a chat of its
 * own. A bare `chatId` in the params names nothing here.
 */
export function viewSubject(params: unknown): AboutSubject | null {
  const link = kinSourceOf(params && typeof params === "object" ? { [KIN_SOURCE_FIELD]: (params as Record<string, unknown>)[KIN_SOURCE_FIELD] } : null);
  return aboutSubject(params, link?.appId ? { id: link.id, appId: link.appId } : null);
}

/**
 * The chat a note jotted in the panel cites, kept as the note's `source` (Kin `cites`), so the panel finds the note
 * again under "Notes that cite it" and, once pinned, the chat's row reads "Cited in" it. Only when Notes itself made
 * the call (its own panel, on the person's press of Save; `actor` is the app the host stamped, as for a copy's
 * `forkOf`) and `aboutChat` holds ids the host's rule takes. A person at the CLI, an agent or another app names none
 * (the manifest does not declare the key), a chat of Notes' own is none, and bad ids are dropped, so a create never
 * fails over it.
 */
export function aboutSource(aboutChat: unknown, actor: unknown): NoteSource | undefined {
  const a = actor as { kind?: unknown; appId?: unknown } | null | undefined;
  if (a?.kind !== "app" || a.appId !== APP_ID) return undefined;
  const link = kinSourceOf({ [KIN_SOURCE_FIELD]: aboutChat });
  return link?.appId && link.appId !== APP_ID ? { appId: link.appId, id: link.id } : undefined;
}
