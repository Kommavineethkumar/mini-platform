// Commands in the text and on a Markdown page, put at a prompt of a new terminal in the document's folder. Nothing here runs one.
import type { EditorView } from "@codemirror/view";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";
import { ToolbarButton } from "@mini/kit";
import { ShellBlockTools, isShellBlock } from "@mini/kit/src/shellBlock";
import { copyText } from "@mini/kit/src/copyText";
import { openTerminalIn, putCommandIn, type Neighbours } from "../handOff";
import { dirname, isMarkdownPath } from "../paths";
import { selectedCommand, type SelectedCommand } from "./selected";

interface Doc { path: string; name: string; lang: string | null; draft?: boolean }
const folderOf = (tab: Doc): string => (tab.draft ? "" : dirname(tab.path));
export const putSelected = (tab: Doc, s: SelectedCommand): void => void openTerminalIn(folderOf(tab), undefined, s.command);

/** The command that is selected in `tab` now. */
export const commandIn = (view: EditorView | null, tab: Doc | undefined): SelectedCommand | null =>
  (view && tab ? selectedCommand(view.state, tab.lang === "shell" ? "shell" : isMarkdownPath(tab.name) ? "markdown" : "other") : null);

/** What stands beside a shell block of the page in front (`markdown.ts` `block`). Which apps are there is asked once a page is shown. */
export function usePageCommands(tab: Doc | undefined, page: boolean, to: Neighbours & { look(): void }): (code: string, lang: string) => ComponentChildren {
  const { look, terminal } = to, dir = tab ? folderOf(tab) : "";
  useEffect(() => { if (page) look(); }, [page, look]);
  return useCallback((code: string, lang: string) => (isShellBlock(code, lang)
    ? <ShellBlockTools code={code} lang={lang} copy={copyText} put={terminal ? (command, steps) => putCommandIn(dir, command, steps) : undefined} /> : null), [dir, terminal]);
}

/** Beside what can be asked about the selection: only while it is one command, where commands are written. */
export function SelectionToTerminal({ view, tab, to, follow }: { view: { current: EditorView | null }; tab: Doc; to: Neighbours & { look(): void }; follow: { subscribe(fn: () => void): () => void } }) {
  const now = () => { const s = commandIn(view.current, tab); return s?.sure ? s.command : ""; };
  const [command, setCommand] = useState(now);
  useEffect(() => { const read = () => setCommand(now()); read(); return follow.subscribe(read); }, [tab.path, tab.lang, follow]);
  useEffect(() => { if (command) to.look(); }, [!!command, to.look]);
  if (!command || !to.terminal) return null;
  return <ToolbarButton size="sm" kind="ghost" title="Put this command in Terminal. It waits at the prompt; nothing runs until you press Enter there."
    onClick={() => putSelected(tab, { command, sure: true })}>Put in Terminal</ToolbarButton>;
}
