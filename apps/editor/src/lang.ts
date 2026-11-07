import type { Extension } from "@codemirror/state";
import type { Lang } from "./paths";

/** Language packs load on demand (each becomes its own small chunk). */
export async function loadLang(lang: Lang): Promise<Extension | null> {
  switch (lang) {
    case "javascript": return (await import("@codemirror/lang-javascript")).javascript();
    case "jsx": return (await import("@codemirror/lang-javascript")).javascript({ jsx: true });
    case "typescript": return (await import("@codemirror/lang-javascript")).javascript({ typescript: true });
    case "tsx": return (await import("@codemirror/lang-javascript")).javascript({ typescript: true, jsx: true });
    case "rust": return (await import("@codemirror/lang-rust")).rust();
    case "markdown": return (await import("@codemirror/lang-markdown")).markdown();
    case "json": return (await import("@codemirror/lang-json")).json();
    case "css": return (await import("@codemirror/lang-css")).css();
    case "html": return (await import("@codemirror/lang-html")).html();
    default: return null;
  }
}
