// Bot settings and a new bot hold words that are not saved until the person says so. The ways out that come by accident (Escape, a
// press beside the sheet, another bot in the list) ask before those words are lost, as every dialog with a form does.
import { Button, Dialog } from "@mini/kit";
import { useRef, useState } from "preact/hooks";

export interface AskFirst {
  /** Said by the form: whether it holds something that would be lost. */
  hold: (unsaved: boolean) => void;
  /** Do `then` at once when nothing would be lost, else ask first. A sheet keeps the first way out it is given, so this never changes. */
  leave: (then: () => void) => void;
}

export function useAskFirst(sub: string): AskFirst & { question: preact.ComponentChildren } {
  const [then, setThen] = useState<{ go: () => void } | null>(null);
  const unsaved = useRef(false);
  const ways = useRef<AskFirst>({ hold: (on) => { unsaved.current = on; }, leave: (go) => { if (unsaved.current) setThen({ go }); else go(); } }).current;
  const stay = () => setThen(null);
  return {
    ...ways,
    question: then && (
      <Dialog title="Leave without saving?" sub={sub} width={380} onClose={stay}
        // One dialog after the other, so that the keyboard goes back to where it was.
        footer={<><Button onClick={stay}>Keep editing</Button><Button kind="danger" onClick={() => { stay(); requestAnimationFrame(then.go); }}>Discard</Button></>} />
    ),
  };
}
