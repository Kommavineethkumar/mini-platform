// The empty library: a new note, three concrete ones to begin with, and the rest of the templates. Drawn once, in the editor's
// place, or in the list's when a narrow pane shows only that.
import { Button, EmptyPanel, Icon, Kbd, formatShortcut } from "@mini/kit";
import type { ComponentProps } from "preact";
import type { NoteKind } from "../core";
import { StartFromMenu } from "./EditorMenus";
import { FIRST_STARTERS } from "./starters";

export interface FirstNoteProps {
  /** Whose notes these will be, in a sentence. */
  where: string;
  startNew: () => Promise<unknown>;
  startFrom: (text: string, caret?: number) => Promise<unknown>;
  startKind?: (kind: NoteKind, text: string) => Promise<void>;
  onImport?: () => void;
  /** The person's own templates (labs), for the menu beside New note. */
  templates?: ComponentProps<typeof StartFromMenu>["templates"];
}

export function FirstNote({ where, startNew, startFrom, startKind, onImport, templates }: FirstNoteProps) {
  return (
    <div class="first-note">
      <EmptyPanel icon="note" level={2} title="Write your first note" body={where} actions={<>
        <Button kind="primary" icon="plus" onClick={() => void startNew()}>New note<Kbd>{formatShortcut("Mod+N")}</Kbd></Button>
        <StartFromMenu startFrom={startFrom} startKind={startKind} templates={templates} firstShown />
        {onImport && <Button kind="ghost" icon="upload" onClick={onImport}>Import notes…</Button>}
      </>} />
      <h3 id="first-note-with">Or begin with one of these</h3>
      <ul aria-labelledby="first-note-with">
        {FIRST_STARTERS.map((s) => (
          <li key={s.id}><button type="button" onClick={() => { const n = s.make(new Date()); void startFrom(n.text, n.caret); }}>
            <Icon name={s.icon} size={16} /><span class="fn-label">{s.label}</span><span class="fn-about">{s.about}</span>
          </button></li>
        ))}
      </ul>
    </div>
  );
}
