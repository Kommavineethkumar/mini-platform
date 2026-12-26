// What the library, the editor and the form of a prompt share: the picture of a prompt, and its words with the blanks shown.
import { Icon, KindTile, toneOf } from "@mini/kit";
import { type LibraryPrompt, piecesOf } from "../../core/promptLibrary";
import type { PromptBlank, PromptBlankKind } from "../../core/types";

export const KIND_WORDS: Record<PromptBlankKind, { label: string; icon: string }> = {
  text: { label: "Short text", icon: "text" }, long: { label: "Long text", icon: "doc" }, choice: { label: "One of a few", icon: "list" }, date: { label: "A day", icon: "cal" },
  note: { label: "One of your notes", icon: "note" }, task: { label: "A task on your board", icon: "kanban" }, event: { label: "An event", icon: "clock" }, app: { label: "An app in Builder", icon: "box" },
};
/** A folder's picture, from everyday words in its name. */
const PICTURES: [RegExp, string][] = [
  [/writ|mail|letter|post|blog|copy/i, "edit"], [/work|job|client|office|meeting/i, "bag"], [/plan|week|day|goal/i, "cal"], [/home|family|house|food|cook/i, "sun"],
  [/learn|study|school|read|research/i, "book"], [/code|dev|bug|tech/i, "code"], [/money|sales|report|data/i, "chart"], [/idea|design|art/i, "wand"],
];
export const folderIcon = (folder: string): string => PICTURES.find(([re]) => re.test(folder))?.[1] ?? (folder ? "folder" : "chat");

export const PromptTile = ({ p }: { p: Pick<LibraryPrompt, "folder" | "title"> }) => <KindTile icon={folderIcon(p.folder)} tone={toneOf(p.folder || p.title)} />;

/** The words of a prompt with each blank as a small mark, or with what fills it. `at`: the blank being filled in now. */
export function PromptWords({ words, blanks, values, at }: { words: string; blanks: readonly PromptBlank[]; values?: Readonly<Record<string, string>>; at?: string }) {
  return <>{piecesOf(words, blanks, values).map((p, i) => (p.blank
    // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text are told apart by where they stand
    ? <span key={i} class="pl-blank" data-filled={p.filled ? "" : undefined} data-now={at && p.blank.toLowerCase() === at ? "" : undefined}>{p.text}</span> : p.text))}</>;
}

/** A small button on a card. The cards are one Tab stop, so it is one only while its card has the keyboard. */
export function CardButton({ icon, label, title, pressed, menu, expanded, tabIndex, onClick }: { icon: string; label: string; title: string; pressed?: boolean; menu?: boolean; expanded?: boolean; tabIndex: number; onClick: (e: MouseEvent) => void }) {
  return (
    <button type="button" class="ib mini-ib" aria-label={label} title={title} aria-pressed={pressed} aria-haspopup={menu ? "menu" : undefined} aria-expanded={menu ? !!expanded : undefined} tabIndex={tabIndex} onClick={onClick}>
      <Icon name={icon} size={15} />
    </button>
  );
}
