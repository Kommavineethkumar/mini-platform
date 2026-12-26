// Under the message box after dictating: what the person's own words changed in it, and the way back.
import { Button } from "@mini/kit";
import type { DictationWords } from "./dictationWords";
import type { FixedDictation } from "./Shades";

/** Shown while the box still has exactly what dictation left there: once the person edits it, it is theirs. */
export function DictationFixed({ fixed, text, words, onUndo }: { fixed: FixedDictation | undefined; text: string; words: DictationWords | undefined; onUndo: () => void }) {
  if (!fixed || !words || text !== fixed.text) return null;
  const pairs = fixed.made.changes.filter((c) => c.kind !== "style").map((c) => `${c.from} → ${c.to.replace(/\s+/g, " ")}`).join("\n");
  return (
    <div class="ag-dict-fixed">
      <span class="muted" role="status" title={pairs || undefined}>Your dictation changed {words.line(fixed.made)}.</span>
      <Button size="sm" kind="ghost" icon="undo" onClick={onUndo}>Undo</Button>
      <Button size="sm" kind="ghost" onClick={() => words.open()}>Words and snippets</Button>
    </div>
  );
}
