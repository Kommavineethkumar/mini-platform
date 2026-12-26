// The way back to where something was pressed: the line that offers it ("Undo", "See it", "Back to the summary") stands for a while, and
// the person may be on another sheet or in another file by then. What it does belongs to the sheet it came from and to no other.
import type { Desk, OpenFile } from "../desk";

/** Brings the sheet to the front again. False when its file was closed or it does not open: then nothing is to be done. */
export async function comeTo(desk: Desk, file: OpenFile, sheet: number): Promise<boolean> {
  if (!desk.files.includes(file)) return false;
  if (desk.front !== file) desk.show(file);
  if (file.sheet !== sheet) await desk.setSheet(sheet, file);
  return desk.front === file && file.sheet === sheet && !!desk.view(file);
}
