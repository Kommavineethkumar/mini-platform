// What was just taken away, with Undo, in one toast over the message box (`UiState.undoNote`): a saved prompt, a kept answer.
import { ToastStack } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { toast, toastError } from "./common";
import type { Controller, UiState } from "./controller";
import { messageBox } from "./keyFocus";

const SHOWN_MS = 8000;
const GAP = 8;

/** Keeps a toast clear of the message box, which grows and shrinks under it. */
function OverTheBox({ children }: { children: ComponentChildren }) {
  const [bottom, setBottom] = useState<number>();
  useLayoutEffect(() => {
    const box = document.querySelector<HTMLElement>(".composer-inner");
    if (!box) return;
    const place = () => setBottom(Math.max(GAP, window.innerHeight - box.getBoundingClientRect().top + GAP));
    place();
    const seen = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(place);
    seen?.observe(box);
    window.addEventListener("resize", place);
    return () => { seen?.disconnect(); window.removeEventListener("resize", place); };
  }, []);
  return <div style={bottom === undefined ? undefined : { "--toast-bottom": `${bottom}px` }}>{children}</div>;
}

export function UndoNote({ c, s }: { c: Controller; s: UiState }) {
  const note = s.undoNote;
  const wrap = useRef<HTMLDivElement>(null);
  const id = note?.id;
  // The button that was pressed may have gone with its row: then the keyboard goes to Undo, not to the page.
  useEffect(() => {
    if (id !== undefined && (!document.activeElement || document.activeElement === document.body)) wrap.current?.querySelector<HTMLButtonElement>(".mini-toast .btn")?.focus();
  }, [id]);
  const done = () => { if (c.state.undoNote?.id === id) c.set({ undoNote: undefined }); };
  const undo = async () => {
    if (!note) return;
    done();
    messageBox()?.focus({ preventScroll: true });
    try {
      await note.undo();
      toast(c, "Put back");
    } catch (e) {
      toastError(c, e instanceof Error ? e.message : String(e));
    }
  };
  if (!note) return null;
  return (
    <div ref={wrap}>
      <OverTheBox>
        <ToastStack label="Undo" center pauseOnHover onDismiss={done}
          items={[{ id: `undo-${note.id}`, text: note.text, duration: SHOWN_MS, actions: [{ label: "Undo", run: undo }] }]} />
      </OverTheBox>
    </div>
  );
}
