// The two small pieces of "What you can type" (typeSheet.ts): what an example does, beside the list, and the one line shown
// when nothing was found for what was typed.
import { enterWord, textPx } from "@mini/kit";
import { LEAD_ID, type Example } from "./typeSheet";

export function ExampleDetail({ example }: { example: Example }) {
  return (
    <>
      <div style={{ fontSize: textPx(13) }}>{example.says}</div>
      {example.id !== LEAD_ID && <div class="muted" style={{ fontSize: textPx(12.5) }}>{enterWord()} puts it in the field. Change it as you like before you use it.</div>}
    </>
  );
}

/** `onPick`: put the example in the field. The keyboard way is "?", which the line names. */
export function TryHint({ example, onPick }: { example: Example; onPick: (e: Example) => void }) {
  return (
    <div class="pal-try muted" data-try={example.id}>
      Try “<button type="button" class="pal-try-it" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(example)}>{example.text}</button>”, or type ? to see more.
    </div>
  );
}
