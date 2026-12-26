import type { Extension } from "@codemirror/state";
import { loadEditorCore } from "./editorCoreLazy";
import type { Lang } from "./paths";

/** The colours of a language. Each is a small chunk of its own, fetched with the first file that needs it (langs/load.ts). */
export const loadLang = async (lang: Lang): Promise<Extension | null> => (lang ? (await loadEditorCore()).loadColours(lang) : null);
