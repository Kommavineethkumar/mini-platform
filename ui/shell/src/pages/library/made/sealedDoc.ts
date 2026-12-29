// The page of a listed app as Builder's own preview draws it: no network, no way to Mini or to anyone's records, and what is typed in it is
// gone when it closes. Its own chunk: only an app that is about to be tried asks for it.
import { buildAppDoc } from "../../../../../../apps/builder/src/core/preview";
import { parseInstalledSource } from "../../../state/customiseApp";

/** The document for the frame, or null when what came is not an app that Builder made. */
export function sealedDoc(raw: unknown, theme: "light" | "dark", channel: string): string | null {
  const source = parseInstalledSource(raw);
  return source && buildAppDoc(source.html, { theme }, channel);
}
/** What the frame is told when Mini's theme changes, so that nothing typed in it is lost. */
export const themeWord = (theme: "light" | "dark", channel: string) => ({ mini_preview_cmd: 1, channel, type: "theme", theme });
