// "Rename tab…" in the Browser's own tab strip menu: the same small prompt as the shell's sidebar (same words), with the tab's
// title filled in and selected so typing replaces it. Each answer from the caller is `null` (done) or a plain sentence to show.
// An untouched Save is a Cancel, so a page's own title is never frozen as a custom name. It holds only what the person types.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Dialog, ErrorNote, Field } from "@mini/kit";
import { MAX_TAB_NAME, tabName } from "../core/tabs";
import { useOcclusion } from "../tabActions";
import { renameSuggestions } from "./renameSuggestions";
import "./RenameTabDialog.css";

/** The count shows only once a name nears its limit; before that it is a number nobody asked for. */
const COUNT_FROM = MAX_TAB_NAME - 15;

export function RenameTabDialog(props: {
  /** The title shown on the tab now. */
  current: string;
  /** The page the tab shows: its site is offered as a name too. */
  url?: string;
  /** Whether the person has already named this tab (offers Reset name). */
  hasName: boolean;
  onSave: (name: string) => Promise<string | null>;
  onReset: () => Promise<string | null>;
  onClose: () => void;
  onDismissWithFocus?: () => void;
  /** Whether the tab it was asked from is still the same one, so the keyboard may go back to it. */
  mayRestore?: () => boolean;
}) {
  useOcclusion(true, "rename-tab");
  const [name, setName] = useState(props.current);
  const draft = useRef(props.current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const composing = useRef(false);
  const retired = useRef(false);
  const nameBox = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const el = nameBox.current?.querySelector("input"); if (el) { el.focus(); el.select(); } }, []);
  useLayoutEffect(() => () => { retired.current = true; }, []);
  const retryFocus = useRef<HTMLElement>();
  useLayoutEffect(() => {
    const from = retryFocus.current;
    if (!from) return;
    const doc = from.ownerDocument;
    const clear = () => { retryFocus.current = undefined; };
    if (!busy) {
      clear();
      if (error && from.isConnected && doc.hasFocus() && doc.activeElement === doc.body) from.focus({ preventScroll: true });
      return;
    }
    // Temporarily disabling a control can leave focus on the body. Do not bring it back if the person moved on.
    const moved = (e: FocusEvent) => { if (e.target !== from && e.target !== doc.body) clear(); };
    doc.addEventListener("focusin", moved);
    doc.defaultView?.addEventListener("blur", clear);
    return () => {
      doc.removeEventListener("focusin", moved);
      doc.defaultView?.removeEventListener("blur", clear);
    };
  }, [busy, error]);

  const updateName = (next: string) => { draft.current = next; setName(next); setError(""); };
  const typed = Array.from(name.replace(/\s+/gu, " ").trim()).length;
  const over = typed > MAX_TAB_NAME;
  const [suggestions] = useState(() => renameSuggestions(props.current, props.url));
  const pick = (next: string) => {
    if (busy) return;
    updateName(next);
    const el = nameBox.current?.querySelector("input");
    if (el) { el.value = next; el.focus(); el.setSelectionRange(next.length, next.length); }
  };
  const close = (returnFocus = false) => {
    if (retired.current || sending.current || composing.current) return;
    retired.current = true;
    const field = nameBox.current;
    const ownsFocus = field?.closest('[role="dialog"]')?.contains(field.ownerDocument.activeElement);
    if (returnFocus && ownsFocus && props.onDismissWithFocus) props.onDismissWithFocus();
    else props.onClose();
  };
  const dismiss = () => close(true);
  const send = async (ask: () => Promise<string | null>) => {
    const dialog = nameBox.current?.closest('[role="dialog"]');
    const doc = dialog?.ownerDocument;
    const from = doc?.activeElement;
    retryFocus.current = doc?.hasFocus() && from instanceof HTMLElement && dialog?.contains(from) ? from : undefined;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const problem = await ask();
      if (retired.current) return;
      if (problem) setError(problem);
      else { retired.current = true; props.onClose(); }
    } finally {
      sending.current = false;
      if (!retired.current) setBusy(false);
    }
  };
  const save = () => {
    if (retired.current || sending.current || composing.current) return;
    const clean = tabName(draft.current);
    if (clean === tabName(props.current)) { close(); return; }
    if (!clean) { setError(props.hasName ? "Give the tab a name, or use Reset name." : "Give the tab a name."); return; }
    void send(() => props.onSave(clean));
  };
  const reset = () => {
    if (retired.current || sending.current || composing.current) return;
    void send(props.onReset);
  };
  return (
    <Dialog title="Rename tab" sub="Only you see this name." width={420} onClose={dismiss} mayRestore={props.mayRestore}
      footer={<>
        {props.hasName && <Button kind="ghost" onClick={reset} disabled={busy}>Reset name</Button>}
        <span style={{ flex: 1 }} />
        <Button onClick={dismiss} disabled={busy}>Cancel</Button>
        <Button kind="primary" onClick={save} disabled={busy}>Save</Button>
      </>}>
      <div ref={nameBox}>
        <Field label="Name" value={name} onInput={updateName} onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(next) => { updateName(next); composing.current = false; }} onEnter={save} disabled={busy} />
      </div>
      <div class="rtd-count" data-over={over || undefined}>
        <span aria-live="polite">{over ? `Only the first ${MAX_TAB_NAME} characters are kept.` : ""}</span>
        {typed > COUNT_FROM && <span class="rtd-count-num">{Math.min(typed, MAX_TAB_NAME)} / {MAX_TAB_NAME}</span>}
      </div>
      {suggestions.length > 0 && <div class="rtd-suggest">
        <span class="rtd-suggest-label" aria-hidden="true">Suggestions</span>
        <ChipGroup label="Suggestions">
          {suggestions.map((s) => <Chip key={s} size="sm" pressed={tabName(name) === s} disabled={busy} onClick={() => pick(s)}>{s}</Chip>)}
        </ChipGroup>
      </div>}
      <ErrorNote error={error} />
    </Dialog>
  );
}
