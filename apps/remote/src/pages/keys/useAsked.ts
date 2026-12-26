// A button picked in Mini's command bar: which one Remote was opened to show, and what comes of it. The param that names it proves
// nothing about who picked it: any app that may open views sends params the same way, and the shell does not say from whom they came. So it
// only ever brings up the look at what the button does, whatever its steps are, and the person's press on Run there starts it.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { RemoteCtl } from "../../ui/state";
import type { ButtonPage, PageButton } from "../model";
import { focusFree } from "../../ui/bits";
import { answerWords } from "../RunCard";
import type { Pages } from "../usePages";
import { askedButton, findButton } from "./own";

export interface AskHost {
  view?: { params?: unknown };
  on?(event: "params", fn: (p: unknown) => void): () => void;
  ui?: { openView(o: { view: string; slot?: "full-page"; params?: unknown; ifOpen?: boolean }): void };
}
export interface Asked {
  /** One for each time a button was asked for, so that one asked for over another starts afresh. */
  n: number;
  id: string;
  /** The pages were read again since: what is shown is what is kept now. */
  ready: boolean;
}

export function useAsked({ ctl, pages, mini, on, seen }: { ctl: RemoteCtl; pages: Pages; mini?: AskHost; on: boolean; /** Its run shows on the page itself. */ seen: boolean }) {
  const [asked, setAsked] = useState<Asked | null>(null);
  const reload = useRef(pages.reload);
  reload.current = pages.reload;
  const take = useCallback((params: unknown) => {
    const id = askedButton(params);
    if (id === null) return;
    setAsked((a) => ({ n: (a?.n ?? 0) + 1, id, ready: false }));
    // Taken: opening Mini again later, or coming back to this pane, does not bring it up once more.
    try { mini?.ui?.openView({ view: "main", params: {}, ifOpen: true }); } catch { /* an older Mini */ }
    void reload.current().then(() => setAsked((a) => (a && a.id === id ? { ...a, ready: true } : a)));
  }, [mini]);
  useEffect(() => {
    if (!on || !mini) return;
    take(mini.view?.params);
    return mini.on?.("params", take);
  }, [on, mini, take]);

  // Where no list of runs is on screen, how it went is a notice. A run that fails says so itself.
  const watched = useRef<string | null>(null);
  const run = watched.current ? pages.runs.of(watched.current) : undefined;
  useEffect(() => {
    if (run?.state !== "done" || watched.current !== run.button.id) return;
    watched.current = null;
    ctl.say(answerWords(run) || `${run.button.label}: done.`, "ok");
  }, [run?.id, run?.state]);

  const found = asked?.id ? findButton(pages.doc, asked.id) : null;
  return {
    asked, found,
    close: () => setAsked(null),
    run: ({ page, button }: { page: ButtonPage; button: PageButton }) => {
      setAsked(null);
      if (seen) { pages.setEditing(false); pages.pick(page.id); } else watched.current = button.id;
      pages.runs.press(button, { aloud: !seen });
      // The look has gone, and nothing on this page led to it: the keyboard goes on from the button.
      if (seen) setTimeout(() => { if (focusFree()) document.querySelector<HTMLElement>(`[data-flip-key="${button.id}"] [data-grid-focus]`)?.focus({ preventScroll: true }); }, 60);
    },
    /** From the low bar to the whole Remote, where every step has room. */
    more: () => { const id = asked?.id; setAsked(null); if (id) mini?.ui?.openView({ view: "main", slot: "full-page", params: { button: id } }); },
  };
}
export type AskedApi = ReturnType<typeof useAsked>;
