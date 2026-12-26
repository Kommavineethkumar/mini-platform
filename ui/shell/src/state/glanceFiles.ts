// What a message from the menu bar's box can carry besides words: text or a picture the person copied, and files they added. Of a
// document (a PDF, a Word file) only its words travel, as text (`@mini/filetext`). The bytes travel inside the ask
// itself (`GlanceAct` ask, `files`), once, from the menu bar window to the main shell and on to `agent.ask.v1` as its `attachments`;
// nothing about them but a name stays in the conversation. Pure: reading the clipboard and making a picture small enough is
// pages/menubar/attach.ts.

/** One file as `agent.ask.v1` takes it (apps/agent/src/core/ask-files.ts): bytes as padded base64, never a path or an address. */
export interface GlanceFile { name: string; mimeType: string; data: string }
/** What the conversation keeps of a file: enough to say it was there. */
export interface GlanceFileMark { name: string; kind: "image" | "text" }

/** What copied text is called: the name tells it from a file with a name of its own. */
export const COPIED_TEXT = "Copied text";
/** Files with one message. `MOST` in crates/mini-desktop/src/menubar_files.rs is the same. */
export const GLANCE_FILES_MAX = 3;
/**
 * All files of one message together, as base64. The desktop takes a `glance.act` up to 2 MB (`MAX_ASK_BODY` in
 * crates/mini-desktop/src/ipc.rs) and refuses a longer one unread, so this leaves room for the words and the envelope.
 */
export const GLANCE_FILES_B64 = 1_900_000;
/** One picture, decoded: three of them fit one message. */
export const GLANCE_IMAGE_BYTES = 450_000;
/** Characters of copied text sent: what the Agent's model reads of one file (`MAX_ATTACHMENT_TEXT`). */
export const GLANCE_TEXT_FILE_MAX = 40_000;
/** Text pasted into the box that is longer than this becomes a file beside the words, so the box stays a box. */
export const GLANCE_PASTE_LONG = 1200;
export const GLANCE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export const GLANCE_NAME_MAX = 60;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

export const isGlanceImage = (type: string): boolean => (GLANCE_IMAGE_TYPES as readonly string[]).includes(type);
export const markOf = (f: GlanceFile): GlanceFileMark => ({ name: f.name, kind: isGlanceImage(f.mimeType) ? "image" : "text" });
/** Whether these can go in one message. */
export const glanceFilesFit = (files: readonly GlanceFile[]): boolean => files.length <= GLANCE_FILES_MAX && files.reduce((n, f) => n + f.data.length, 0) <= GLANCE_FILES_B64;

/** The files of an ask as they arrive in the main shell, or null when any of them is not one this box makes. */
export function parseGlanceFiles(raw: unknown): GlanceFile[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > GLANCE_FILES_MAX) return null;
  const out: GlanceFile[] = [];
  for (const x of raw as unknown[]) {
    if (!x || typeof x !== "object") return null;
    const { name, mimeType, data } = x as Record<string, unknown>;
    if (typeof name !== "string" || !name.trim() || name.length > GLANCE_NAME_MAX) return null;
    if (typeof mimeType !== "string" || !(isGlanceImage(mimeType) || mimeType === "text/plain")) return null;
    if (typeof data !== "string" || data.length > GLANCE_FILES_B64 || data.length % 4 !== 0 || !B64.test(data)) return null;
    out.push({ name: name.trim(), mimeType, data });
  }
  return glanceFilesFit(out) ? out : null;
}

export function base64Of(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Copied text as a file, cut to what the Agent reads. Null when there is nothing in it. */
export function textFile(text: string, name = COPIED_TEXT): (GlanceFile & { chars: number; cut?: true }) | null {
  if (!text.trim()) return null;
  // Cut between whole characters, so half an emoji is never sent.
  const cut = text.length > GLANCE_TEXT_FILE_MAX;
  const kept = cut ? [...text.slice(0, GLANCE_TEXT_FILE_MAX)].slice(0, -1).join("") : text;
  // A NUL would make the Agent refuse the file as not being text.
  return { name, mimeType: "text/plain", data: base64Of(new TextEncoder().encode(kept.replaceAll("\0", ""))), chars: kept.length, ...(cut ? { cut: true as const } : {}) };
}
