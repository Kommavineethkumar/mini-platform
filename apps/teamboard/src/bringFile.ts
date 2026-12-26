// The words in a file a person chose or dropped, read in this window. A ZIP (Google Takeout gives one) is opened for the one
// file in it that has tasks.
import { readTableText, tableText } from "@mini/bring/sheet";
import { FileRefusal, readBytes } from "@mini/bring/text";
import { isZip, openZip } from "@mini/bring/unzip";
import { TEXT_MAX } from "./bringBasket";

export interface FileText { name: string; text: string }
const refuse = (why: string): FileRefusal => new FileRefusal(why, "not-text");

export async function fileText(file: File): Promise<FileText> {
  const bytes = await readBytes(file, TEXT_MAX);
  if (!isZip(bytes)) return { name: file.name, text: await tableText(bytes) };
  const { entries } = openZip(bytes, { each: TEXT_MAX, total: TEXT_MAX });
  if (entries.some((e) => e.path === "xl/workbook.xml")) return { name: file.name.replace(/\.xls[xm]$/i, ".csv"), text: await readTableText(file, TEXT_MAX) };
  const lists = entries.filter((e) => /\.(json|csv|tsv)$/i.test(e.name));
  const one = lists.find((e) => /^tasks\.json$/i.test(e.name)) ?? (lists.length === 1 ? lists[0] : undefined);
  if (!one) throw refuse(lists.length ? "This ZIP file holds several files. Unpack it, then choose the one with the tasks." : "This ZIP file holds no task list that Board can read.");
  return { name: one.name, text: await one.text() };
}
