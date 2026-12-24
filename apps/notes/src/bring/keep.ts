// A Google Keep note as Takeout writes it: one JSON file for each, in `Takeout/Keep/`, with a web page and any pictures beside it.
// The field names are written from memory of Takeout's files; a file with other names in it is simply not a Keep note.
export interface KeepNote { title: string; text: string; tags: string[]; createdAt?: number; updatedAt?: number; pinned: boolean; archived: boolean; trashed: boolean; files: { pictures: number; others: number }; /** Its pictures' files, beside it in the export. */ pictures: string[] }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObject) : []);
/** Takeout counts in millionths of a second, some versions as text. */
const micros = (v: unknown): number | undefined => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n / 1000) : undefined;
};
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

export function readKeep(json: string): KeepNote | null {
  let v: unknown;
  try { v = JSON.parse(json); } catch { return null; }
  if (!isObject(v) || typeof v.isTrashed !== "boolean" || !("textContent" in v || "listContent" in v || "attachments" in v || "title" in v)) return null;
  const items = list(v.listContent).map((i) => `- [${i.isChecked === true ? "x" : " "}] ${oneLine(str(i.text))}`);
  const links = list(v.annotations).flatMap((a) => (/^https?:\/\//i.test(str(a.url)) && !str(v.textContent).includes(str(a.url)) ? [str(a.url)] : []));
  const attached = list(v.attachments), pictures = attached.filter((a) => str(a.mimetype).startsWith("image/"));
  const createdAt = micros(v.createdTimestampUsec), updatedAt = micros(v.userEditedTimestampUsec);
  return {
    title: oneLine(str(v.title)),
    text: [str(v.textContent).replace(/\r\n?/g, "\n").trim(), items.join("\n"), [...new Set(links)].join("\n")].filter(Boolean).join("\n\n"),
    tags: list(v.labels).map((l) => str(l.name).trim()).filter(Boolean),
    ...(createdAt === undefined ? {} : { createdAt }), ...(updatedAt === undefined ? {} : { updatedAt }),
    pinned: v.isPinned === true, archived: v.isArchived === true, trashed: v.isTrashed,
    files: { pictures: pictures.length, others: attached.length - pictures.length },
    pictures: pictures.map((a) => str(a.filePath)).filter(Boolean),
  };
}
