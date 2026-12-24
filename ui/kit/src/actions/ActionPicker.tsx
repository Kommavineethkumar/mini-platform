/** biome-ignore-all lint/a11y/useSemanticElements: groups of options in a listbox; a fieldset is for a form */
/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the field keeps the focus, the rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the field, which has the focus */
/** biome-ignore-all lint/a11y/noStaticElementInteractions: a press beside the list puts it away; Escape does it from the keyboard */
// "Find any action": a field over the app that lists everything it can do now, by name, with its key, whether it is on, and why
// it can't be done when it can't. The Editor and Terminal open the same one, each with its own list (model.ts).
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { EmptyPanel } from "../parts/emptyState";
import { useExit } from "../exit";
import { Icon, Kbd, useFocusScope } from "../components";
import { formatShortcut } from "../platform";
import type { Action, ActionGroup, LabOffer } from "./model";
import { byGroup, type Hit, labsFor, type Mark, readUses, search, usedOnce, type Uses } from "./search";
import "./actions.css";

export interface ActionPickerProps {
  actions: readonly Action[];
  groups: readonly ActionGroup[];
  /** How often each was used, kept by the app. A list opened with its storage out of reach is still whole. */
  uses: { read(): Promise<unknown>; keep(uses: Uses): void };
  /** This app's Labs that are off. */
  labs?: readonly LabOffer[];
  onLab?: (lab: LabOffer) => void;
  onClose: () => void;
  /** Gives the keyboard back when what had it is gone. */
  home: () => void;
}

function Named({ text, marks }: { text: string; marks: readonly Mark[] }) {
  if (!marks.length) return <>{text}</>;
  const out: preact.ComponentChild[] = [];
  let at = 0;
  for (const m of marks) { out.push(text.slice(at, m.from), <b key={m.from}>{text.slice(m.from, m.to)}</b>); at = m.to; }
  return <>{out}{text.slice(at)}</>;
}

export function ActionPicker({ actions, groups, uses, labs = [], onLab, onClose, home }: ActionPickerProps) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [told, setTold] = useState("");
  const [used, setUsed] = useState<Uses | null>(null);
  const root = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const composing = useRef(false), done = useRef(false), moved = useRef(false);
  const opener = useRef(typeof document === "undefined" ? null : document.activeElement);
  const id = useId();
  useExit(root);
  useFocusScope(root, { trap: true, autofocus: false, restore: false });

  /** Close, with the keyboard back where it was, and then do `next`: many actions are about the place the keyboard is in. */
  const leave = (next?: () => void) => {
    if (done.current) return;
    done.current = true;
    const from = opener.current;
    if (from instanceof HTMLElement && from !== document.body && from.isConnected) from.focus({ preventScroll: true }); else home();
    onClose();
    if (next) requestAnimationFrame(next);
  };
  useEffect(() => {
    input.current?.focus();
    let here = true;
    // Until it is known what is used most the list waits a moment, so no row moves away under a hand.
    const go = (raw: unknown) => { if (here) setUsed((u) => u ?? readUses(raw)); };
    uses.read().then(go, () => go(null));
    const late = setTimeout(() => go(null), 150);
    return () => { here = false; clearTimeout(late); };
  }, []);

  const now = useMemo(() => Date.now(), []);
  const icons = useMemo(() => new Map(groups.map((g) => [g.id, g.icon])), [groups]);
  const typed = q.trim();
  const sections = useMemo(() => (!used ? [] : typed ? [{ id: "found", name: "", hits: search(actions, groups, typed, used, now) }] : byGroup(actions, groups, used, now)), [actions, groups, used, typed]);
  const offers = useMemo(() => (typed && onLab ? labsFor(labs, typed) : []), [labs, typed, onLab]);
  const rows: (Hit | LabOffer)[] = [...sections.flatMap((s) => s.hits), ...offers];
  const selected = Math.min(at, rows.length - 1);
  const isHit = (r: Hit | LabOffer | undefined): r is Hit => !!r && "action" in r;
  useEffect(() => { if (moved.current) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [selected]);
  useEffect(() => { if (list.current) list.current.scrollTop = 0; }, [typed]);

  const count = rows.length;
  const [found, setFound] = useState("");
  useEffect(() => {
    if (!typed || !used) { setFound(""); return; }
    const t = setTimeout(() => setFound(count === 0 ? "Nothing found" : count === 1 ? "1 action" : `${count} actions`), 500);
    return () => clearTimeout(t);
  }, [typed, count, used]);

  const pick = (r: Hit | LabOffer | undefined) => {
    // Typed faster than the list is drawn: the row on screen is not the answer to what the field says.
    if (!r || composing.current || input.current?.value !== q) return;
    if (!isHit(r)) { leave(() => onLab?.(r)); return; }
    const { action } = r;
    if (action.why) { setTold(`${action.name}: ${action.why}`); return; }
    uses.keep(usedOnce(used ?? {}, action.id, Date.now()));
    leave(action.run);
  };
  const go = (to: number) => { moved.current = true; setTold(""); setAt(Math.max(0, Math.min(rows.length - 1, to))); };
  const page = () => Math.max(1, Math.floor((list.current?.clientHeight ?? 0) / Math.max(1, list.current?.querySelector<HTMLElement>("[role=option]")?.offsetHeight ?? 28)) - 1);
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || composing.current || e.isComposing || e.keyCode === 229) return;
    const plainKey = !e.ctrlKey && !e.metaKey && !e.altKey;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); leave(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); go(selected + 1 >= rows.length ? 0 : selected + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); go(selected <= 0 ? rows.length - 1 : selected - 1); }
    else if (e.key === "PageDown" && plainKey) { e.preventDefault(); go(selected + page()); }
    else if (e.key === "PageUp" && plainKey) { e.preventDefault(); go(selected - page()); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) pick(rows[selected]); }
    // The key that opened it closes it again; the app behind must not hear it, or any other of its keys.
    else if (e.key === "F1") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) leave(); }
    else if (!plainKey && !/^[acvxz]$/i.test(e.key)) e.stopPropagation();
  };

  let n = -1;
  const option = (r: Hit | LabOffer) => {
    const i = ++n, hit = isHit(r) ? r.action : null, on = i === selected, icon = hit ? hit.icon ?? icons.get(hit.group) : "wand";
    return (
      <div key={hit?.id ?? (r as LabOffer).key} id={`${id}-${i}`} class="act-row" role="option" aria-selected={on} aria-disabled={hit?.why ? "true" : undefined}
        onMouseMove={() => { if (!on) { moved.current = false; setTold(""); setAt(i); } }} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(r)}>
        <span class="act-ic" data-agent={hit?.agent || undefined}>{hit?.on ? <Icon name="check" size={13} /> : icon && <Icon name={icon} size={14} />}</span>
        <span class="act-name">{hit ? <Named text={hit.name} marks={(r as Hit).marks} /> : <>Try in Labs: {(r as LabOffer).name}…</>}{hit?.on && <span class="sr-only">, on</span>}</span>
        {hit?.why ? <span class="act-why"><span class="sr-only">, not now: </span>{hit.why}</span> : hit?.sub && <span class="act-sub"><bdi>{hit.sub}</bdi></span>}
        {hit?.keys && <span class="act-keys">{hit.keys.split(" ").slice(0, 1).map((k) => <Kbd key={k}>{formatShortcut(k)}</Kbd>)}</span>}
      </div>
    );
  };

  return (
    <>
      <div class="act-scrim" onClick={() => leave()} />
      <div ref={root} class="act" role="dialog" aria-label="Find any action" onKeyDown={key} onClick={(e) => e.stopPropagation()}>
        <div class="act-in"><Icon name="search" size={14} />
          <input ref={input} role="combobox" aria-expanded="true" aria-controls={id} aria-autocomplete="list" aria-activedescendant={selected >= 0 ? `${id}-${selected}` : undefined} aria-label="Find any action" placeholder="What do you want to do?"
            value={q} spellcheck={false} autocomplete="off" autocapitalize="off" onCompositionStart={() => { composing.current = true; }} onCompositionEnd={(e) => { composing.current = false; setQ(e.currentTarget.value); setAt(0); }}
            onInput={(e) => { moved.current = false; setTold(""); setQ(e.currentTarget.value); setAt(0); }} />
        </div>
        <div class="sr-only" role="status">{told || found}</div>
        <div ref={list} class="act-list" id={id} role="listbox" aria-label="Actions">
          {sections.map((s) => s.name ? <div key={s.id} role="group" aria-label={s.name}><div class="act-head" aria-hidden="true">{s.name}</div>{s.hits.map(option)}</div> : s.hits.map(option))}
          {offers.length > 0 && <div role="group" aria-label="Off, in Labs" class={rows.length > offers.length ? "act-labs" : undefined}>{offers.map(option)}</div>}
          {used && !rows.length && <EmptyPanel size="inline" icon={null} title={`Nothing here is called “${typed}”.`} body="Try another word for it." />}
        </div>
        <div class="act-foot"><span><Kbd>↑↓</Kbd> move</span><span><Kbd>{formatShortcut("Enter")}</Kbd> do it</span><span><Kbd>esc</Kbd> close</span></div>
      </div>
    </>
  );
}
