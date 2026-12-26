// What the writing tools in the text ask of the Editor around them. Types and the facet that carries it: useWriting.tsx fills it in.
import { type EditorState, Facet, type TransactionSpec } from "@codemirror/state";
import type { Look } from "./commands";

export interface SavedPicture { /** From the workspace folder. */ path: string; /** As the text links to it. */ link: string }
export interface WritingHost {
  /** The file the text is of, from the workspace folder; "" for one that was never saved. */
  path(): string;
  /** Every file of the workspace folder, once it has been listed. */
  files(): Promise<readonly string[]>;
  read(path: string): Promise<string>;
  /** Keep a picture beside the file at `path`, whose text is `text`. Fails with words for a person. */
  keepPicture(file: File, path: string, text: string): Promise<SavedPicture>;
  /** The text of an open file now, in front or not, and a change to it. */
  state(path: string): EditorState | undefined;
  change(path: string, spec: TransactionSpec): void;
  say(text: string, wrong?: boolean): void;
  look(look: Look & { contents: "none" | "right" | "old" }): void;
  /** Go to the formatting bar. False when it is not there. */
  toBar(): boolean;
}
export const writingHost = Facet.define<WritingHost, WritingHost | null>({ combine: (v) => v[0] ?? null });
