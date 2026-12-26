// "Keyboard shortcuts" in More: the Editor's keys, as this computer writes them, and the one choice about them: what Tab does.
import { useState } from "preact/hooks";
import { Dialog } from "@mini/kit/src/components";
import { KeyList, type KeyListGroup } from "@mini/kit/src/keyList";
import { formatShortcut, isApplePlatform } from "@mini/kit/src/platform";
import { openCodingSet } from "../coding/set";
import { labSwitchOn } from "../labSwitch";
import { CODING_KEYS, MORE_WORDS } from "./coding";
import { EDIT_KEYS, type KeyRow, MARKDOWN_KEYS } from "./list";
import "./keys.css";

export function ShortcutsDialog({ tabLeaves, onTab, onClose }: { /** Tab moves on to the next control now, instead of indenting. Not there: no text to type in is in front. */ tabLeaves: boolean | undefined; onTab: () => void; onClose: () => void }) {
  const [leaves, setLeaves] = useState(!!tabLeaves);
  const apple = isApplePlatform();
  const keysOf = (r: KeyRow) => ((apple && r.mac) || r.keys).split(" ").map((k) => formatShortcut(k));
  const [lines, places, around, file] = EDIT_KEYS.map(([name, rows]): KeyListGroup => [name, rows.map((r) => ({ does: r.does, keys: keysOf(r), words: MORE_WORDS[r.does] }))]);
  const coding: KeyListGroup = ["Coding", CODING_KEYS.map((r) => ({ does: r.does, keys: keysOf(r), words: r.words, ...(r.labs && !r.labs.some((l) => labSwitchOn(l)) ? { off: r.lab } : {}) }))];
  const markdown: KeyListGroup = ["In a Markdown file", MARKDOWN_KEYS.map((r) => ({ does: r.does, keys: keysOf(r), words: MORE_WORDS[r.does] }))];
  return (
    <Dialog title="Keyboard shortcuts" width={480} onClose={onClose}>
      {tabLeaves !== undefined && <label class="ed-keys-tab"><input type="checkbox" checked={leaves} onChange={() => { onTab(); setLeaves(!leaves); }} />Tab leaves the code instead of indenting</label>}
      <KeyList groups={[around, coding, lines, places, markdown, file].filter((g) => !!g)} onLabs={() => { onClose(); openCodingSet(); }} />
    </Dialog>
  );
}
