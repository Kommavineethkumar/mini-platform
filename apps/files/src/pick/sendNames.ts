// "Send to…" for the picked rows: their names as a list, for an app the person picks, with the way back to the folder they were picked in.
// Only names travel: never what is in a file, or where the workspace is on this computer. Pure.
import { type SendBack, sendTextRequest, sendTitle } from "@mini/sdk/sendTo";

const leaf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** `folder` is the open one, "" for the workspace folder, and `back` opens it. A row further in (the tree, a search) says where, from there. */
export function namesRequest(rows: readonly { path: string; kind: string }[], folder: string, back: SendBack | null = { view: "main", params: { folder } }) {
  if (!rows.length) return null;
  const inside = folder ? `${folder}/` : "";
  const lines = rows.map((r) => `- ${r.path.startsWith(inside) ? r.path.slice(inside.length) : r.path}${r.kind === "dir" ? " (folder)" : ""}`);
  const what = rows.every((r) => r.kind !== "dir") ? "files" : rows.every((r) => r.kind === "dir") ? "folders" : "items";
  const only = rows.length === 1 ? rows[0] : undefined;
  return sendTextRequest({ text: lines.join("\n"), title: sendTitle(only ? leaf(only.path) : `${rows.length} ${what}${folder ? ` in ${leaf(folder)}` : ""}`), back });
}
