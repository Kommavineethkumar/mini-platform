// Saves an exported note through this frame's own downloads, on the person's press (the app frame allows downloads). Nothing is
// written to the disk any other way, and nothing is sent anywhere. Files coming in are read in bring/.
import { saveFile } from "@mini/bring/save";
import type { ExportedFile } from "./portable";

/** Hand the person a file to save. False when this frame cannot. */
export const saveTextFile = (file: ExportedFile): boolean => saveFile(file.fileName, file.text, file.mime);
