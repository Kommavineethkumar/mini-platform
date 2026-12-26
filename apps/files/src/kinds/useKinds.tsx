// See Word, Excel, sound and video (Labs, `labsKinds`): what the preview shows for a file that is not text. With the switch off
// nothing is read and nothing is drawn, and the preview says what it always did.
import { useState } from "preact/hooks";
import type { JSX } from "preact";
import type { Preview } from "../core";
import type { FindParts } from "../find/useFindInFile";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import { pathSafety } from "../policy";
import { kindOf } from "./kind";

const KindView = lazyPanel(() => import("./KindView").then((m) => m.KindView));

export interface Kinds {
  /** The open file, drawn, or nothing for a file this has no part in. `opening` changes with every opening. */
  view: (path: string | null, preview: Preview | null, opening: number, inSight: boolean, copy: (text: string) => Promise<boolean>) => JSX.Element | null;
  /** The words of a document are on the page, for Find in this file. */
  words: boolean;
  /** The sheets of a workbook, which Find goes through one after the other. */
  parts?: FindParts;
}

export function useKinds(): Kinds {
  const on = useLabSwitch("labsKinds");
  const [words, setWords] = useState(false), [parts, setParts] = useState<FindParts>();
  return {
    words: on && words, parts: on && words ? parts : undefined,
    view: (path, preview, opening, inSight, copy) => {
      // Text stays text, whatever the name says (a web page saved as .doc), and so does an empty file.
      if (!on || !path || !preview || (preview.kind !== "binary" && preview.kind !== "oversize") || pathSafety(path).blocked) return null;
      const kind = kindOf(path);
      return kind ? <KindView key={opening} path={path} size={preview.size} kind={kind} inSight={inSight} copy={copy} onWords={setWords} onParts={setParts} /> : null;
    },
  };
}
