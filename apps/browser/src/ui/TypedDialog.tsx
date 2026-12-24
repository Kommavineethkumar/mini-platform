// Things you typed (Labs, Keep what you type, `labsTyped`; docs/design/typed.md): everything kept, newest first, with search, Copy,
// Open the page and Delete. The words are read when it opens and let go of when it closes.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, EmptyPanel, ago } from "@mini/kit";
import { boxName, endWords, findKept, pieceOf, type KeptText } from "../core/typed";
import { displayUrl, hostOf } from "../core/url";
import { activeTab } from "../state";
import { openTab, useOcclusion } from "../tabActions";
import { readTyped, removeAll, typedKept } from "../typed";
import { typedList } from "../typedGate";
import { ListFilterField } from "./ListFilterField";
import { clock, copyTyped, deleteTyped } from "./TypedPanel";
import { focusFell } from "./focusFell";
import "./Typed.css";

export function TypedDialog() {
  return typedList.value ? <Inside /> : null;
}

const PIECE = 240, MANY = 5;
function Inside() {
  useOcclusion(true, "things-you-typed");
  const [all, setAll] = useState<KeptText[] | null>(null), [failed, setFailed] = useState(false), [query, setQuery] = useState("");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set()), [sure, setSure] = useState(false), [busy, setBusy] = useState(false);
  const list = useRef<HTMLUListElement>(null), acts = useRef<HTMLDivElement>(null);
  const kept = typedKept.value;
  useEffect(() => { let live = true; void readTyped().then((k) => { if (live) { setAll(k); setFailed(!k); } }); return () => { live = false; }; }, [kept]);
  const found = useMemo(() => findKept(all ?? [], query), [all, query]);
  // A row that goes takes its button with it.
  useLayoutEffect(() => { if (focusFell()) (list.current?.querySelector<HTMLElement>("button") ?? acts.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true }); }, [all]);
  useLayoutEffect(() => { if (sure) acts.current?.querySelector<HTMLElement>("button")?.focus(); }, [sure]);
  const close = () => { typedList.value = false; };
  const toPage = (k: KeptText) => { close(); const at = activeTab.peek(); void openTab(k.url, { ...(at ? { after: at.id } : {}), group: null, profile: k.profile ?? null }); };
  const clear = async () => { setBusy(true); const ok = await removeAll(); setBusy(false); setSure(false); setFailed(!ok); };
  const n = all?.length ?? 0;
  return (
    <Dialog title="Things you typed" width={560} onClose={close} class="ty-dialog" sub="Kept on this device for 14 days, then deleted. No agent or other app can read them here."
      footer={<div class="ty-foot" ref={acts}>
        {sure ? <>
          <span class="ty-ask" role="alert">{`Delete ${n === 1 ? "what you typed" : `all ${n}`}? This can't be undone.`}</span>
          <Button disabled={busy} onClick={() => setSure(false)}>Cancel</Button>
          <Button kind="danger" busy={busy} disabled={busy} onClick={() => void clear()}>Delete all</Button>
        </> : <>
          {n > 0 && <Button kind="ghost" onClick={() => setSure(true)}>Delete all…</Button>}
          <span class="ty-gap" />
          <Button onClick={close}>Done</Button>
        </>}
      </div>}>
      {failed ? <EmptyPanel size="compact" kind="empty" icon={null} announce title="Mini couldn't do that just now" body="Close this and try again in a moment." />
        : !all ? <EmptyPanel size="compact" kind="loading" title="Opening what you typed…" />
          : !n ? <EmptyPanel size="compact" kind="empty" icon="edit" title="Nothing here yet" body="When you type a longer text on a page, it's kept here in case the page loses it." />
            : <>
                {(n > MANY || query) && <ListFilterField value={query} onInput={setQuery} label="Search what you typed" placeholder="Search words or sites" count={query ? `${found.length} of ${n}` : undefined} />}
                {!found.length && <p class="ty-none" role="status">Nothing you typed has those words.</p>}
                <ul class="ty-list" ref={list} aria-label="Things you typed">
                  {found.map((k) => {
                    const name = boxName(k.box), whole = open.has(k.id), cut = k.text.length > PIECE, about = `${name}, ${hostOf(k.url)}`;
                    return (
                      <li key={k.id}>
                        <div class="ty-words" dir="auto">{whole || !cut ? k.text : pieceOf(k.text, query, PIECE)}</div>
                        <div class="ty-from" title={displayUrl(k.url)}><span dir="auto">{name}</span> · {hostOf(k.url)} · {ago(k.at)}</div>
                        {k.long && whole && <p class="ty-note">Only the first {k.text.length.toLocaleString()} characters are kept.</p>}
                        {k.end && <p class="ty-note">{endWords(k, clock)}</p>}
                        <div class="ty-tools">
                          <Button size="sm" label={`Copy ${about}`} onClick={() => void copyTyped(k)}>Copy</Button>
                          <Button size="sm" kind="ghost" label={`Open the page of ${about}`} onClick={() => toPage(k)}>Open the page</Button>
                          {cut && <Button size="sm" kind="ghost" expanded={whole} label={`${whole ? "Show less" : "Show all"} of ${about}`} onClick={() => { const next = new Set(open); if (whole) next.delete(k.id); else next.add(k.id); setOpen(next); }}>{whole ? "Show less" : "Show all"}</Button>}
                          <span class="ty-gap" />
                          <Button size="sm" kind="ghost" label={`Delete ${about}`} onClick={() => void deleteTyped(k)}>Delete</Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>}
    </Dialog>
  );
}
