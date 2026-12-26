// Collections (Labs): a list of what is in one, as a page to read or a table to work with. Pure.
import { formatBytes } from "../core";
import { placeOf, type Collection, type Row } from "./model";

export type ListKind = "page" | "table";
const day = (at: number): string => { const d = new Date(at), two = (n: number) => String(n).padStart(2, "0"); return at > 0 ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` : ""; };
const missing = (r: Row): string => r.state === "gone" ? "No longer there" : r.state === "trash" ? "In Trash" : "";
/** Letters that mean something in Markdown are taken as they stand. */
const plain = (text: string): string => text.replace(/[\\`*_[\]<>#|~]/g, "\\$&");
/** A cell never begins as a formula: a table app would run it. */
const cell = (value: string): string => { const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value; return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
/** A path as an address in the page: from the workspace, with what an address cannot hold written out. */
const address = (path: string): string => path.split("/").map((part) => encodeURIComponent(part).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)).join("/");

export function listOf(c: Collection, rows: readonly Row[], kind: ListKind, up = ""): string {
  if (kind === "table") return `${[["Name", "Folder", "Kind", "Size in bytes", "Changed", "Note", "Missing"], ...rows.map((r) => [r.name, placeOf(r), r.kind === "dir" ? "Folder" : "File", r.kind === "dir" || !r.size ? "" : String(r.size), day(r.mtime), r.note ?? "", missing(r)])].map((line) => line.map(cell).join(",")).join("\r\n")}\r\n`;
  const line = (r: Row): string => {
    const facts = [placeOf(r) === "Workspace" ? "" : plain(placeOf(r)), r.kind === "dir" ? "folder" : r.size ? formatBytes(r.size) : "", missing(r).toLowerCase()].filter(Boolean).join(", ");
    return `- ${r.state === "here" || r.state === "unknown" ? `[${plain(r.name)}](${up}${address(r.path)})` : plain(r.name)}${facts ? ` (${facts})` : ""}${r.note ? `: ${plain(r.note)}` : ""}`;
  };
  return `${[`# ${plain(c.name)}`, ...(c.words ? [plain(c.words)] : []), rows.map(line).join("\n")].join("\n\n")}\n`;
}
/** What a file or folder named after a collection may be called on every computer. */
export function fileName(name: string, ending = ""): string {
  const safe = [...name].filter((c) => c >= " " && c !== "\u007f").join("").replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+|[. ]+$/g, "");
  return `${/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(safe) ? `${safe} files` : safe || "Collection"}${ending}`;
}
