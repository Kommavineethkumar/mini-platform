// The task, event, app, PDF or file open beside the chat (besideChips.ts), put on the message when the person presses its row, as its
// "@" pick would be. Until then only its name was known: its app is asked now, by a read-only action and under the person's rules.
import type { BesideView } from "@mini/sdk";
import { attachOpen } from "./appMentions";
import { pdfSource, tabText } from "./composerAdd";
import type { Controller } from "./controller";

export type BesideItemView = Extract<BesideView, { kind: "item" }>;

export async function attachBesideItem(c: Controller, { item, title }: BesideItemView): Promise<void> {
  if (item.kind === "task" || item.kind === "event" || item.kind === "app") return attachOpen(c, { ...item, title });
  if (item.kind !== "file" && item.kind !== "document") return;
  const pdf = item.kind === "document" ? pdfSource(c.state.actions) : undefined;
  // Where no app reads files, the Reader still reads its own PDF: `attach` gives it a .pdf path whatever the source is.
  const src = c.attachSources().find((s) => s.needsPath) ?? (pdf ? { kind: "file" as const, label: "File", icon: "file", action: pdf, needsPath: true, hint: "" } : undefined);
  if (!src) { c.set({ error: `Could not read “${tabText(title, 60)}”: no app here can read files.` }); return; }
  return c.attach(src, item.path);
}
