// The "Send to…" chooser itself: what goes, and the apps that take it, by name with what each does. One field holds the keyboard
// (a combobox); the row Return would pick is told by `aria-activedescendant`, so the list is no Tab stop of its own.
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Button, Dialog, Icon, Kbd, Toggle, useScrollEdges } from "@mini/kit";
import type { IntentHandler } from "@mini/types";
import { api, hostUrl, type ShellApp } from "../api/client";
import { appById, paletteOpen, toast } from "../state/store";
import { chooserTitle, copyable, filterHandlers, intentPress, linkAddress, linkKind, pickIndex, sentPreview, summarize, type SentPreview } from "../state/intents";
import type { PreviewLine } from "../state/intentPreview";
import { MOST_PLACES, togglePlace } from "../state/sendSeveral";
import { onlyYou } from "../state/projectsStore";
import { type Ask, nextAsk } from "./intentAsk";
import { listJump } from "./picker/listKeys";
import { useIconLayers } from "./launcher/tileIcon";

/** With more apps than this the field that finds one is in sight from the start; with fewer it shows once something is typed. */
const FIND_ROWS = 5;
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** An address this long can be taller than its box (intents.css `.ic-url`), and the keyboard has to reach the rest of it. */
const SCROLLS_FROM = 300;
const SCROLL_KEYS = new Set(["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End"]);

const ICON = 30;
/** The icon as the dock and the launcher draw it: the person's icon pack, and its layers. */
function LayeredIcon({ app }: { app: ShellApp }) { return <AppIcon src={api.iconUrl(app.id)} size={ICON} layers={useIconLayers(app)} />; }
function HandlerIcon({ h }: { h: IntentHandler }) {
  const app = appById.value.get(h.appId);
  return <span class="ic-icon" aria-hidden="true">{app ? <LayeredIcon app={app} /> : <AppIcon src={`${hostUrl().replace(/\/$/, "")}${h.icon}`} size={ICON} />}</span>;
}

const SAID = { todo: "To do: ", done: "Done: " } as const;
function Line({ l }: { l: PreviewLine }) {
  if (!l.mark || l.mark === "code") return <div class={l.mark ? "ic-line code" : "ic-line"}>{l.text}</div>;
  const box = l.mark === "todo" || l.mark === "done";
  return (
    <div class={`ic-line ic-mark ${l.mark}`}>
      <span class="ic-dot" aria-hidden="true">{l.mark === "step" ? l.n : l.mark === "item" ? "•" : <i>{l.mark === "done" && <Icon name="check" size={9} />}</i>}</span>
      <span class="ic-line-text">{box && <span class="sr-only">{SAID[l.mark as "todo" | "done"]}</span>}{l.text}</span>
    </div>
  );
}

/** What is being sent. A link about to be opened is shown whole, so what an app put into it can be read; any other send shows the start of it. */
function Sent({ sent, whole, onCopy }: { sent: SentPreview; whole: string | null; onCopy?: () => void }) {
  const address = !sent.address ? null : whole && whole.length > SCROLLS_FROM
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
    ? <section class="ic-url" aria-label="The whole address" tabIndex={0}>{whole}</section>
    : <p class={whole ? "ic-url" : "ic-url short"} title={whole ? undefined : sent.address}>{whole ?? sent.address}</p>;
  return (
    <div class={`ic-sent${sent.picture ? " with-picture" : ""}`}>
      {sent.picture && <img class="ic-picture" src={sent.picture} alt="" />}
      <div class={`ic-sent-text${onCopy ? " with-copy" : ""}`} id="ic-sent">
        {sent.title && <div class="ic-sent-title">{sent.title}</div>}
        {address}
        {sent.lines && <div class="ic-sent-lines">{sent.lines.map((l, i) => <Line key={i} l={l} />)}</div>}
        {sent.also && <div class="ic-sent-also">{sent.also}</div>}
      </div>
      {onCopy && <div class="ic-copy"><Button size="sm" kind="ghost" icon="copy" onClick={onCopy}>Copy instead</Button></div>}
    </div>
  );
}

export function IntentDialog({ ask }: { ask: Ask }) {
  const [sel, setSel] = useState(0);
  const [q, setQ] = useState("");
  const [always, setAlways] = useState(false);
  // "Pick several": null until the person asks for it; a press on a row then picks it instead of sending.
  const [picked, setPicked] = useState<string[] | null>(null);
  const find = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const settled = useRef(false);
  useScrollEdges(list, q);
  const settle = (handlers: IntentHandler[]) => {
    if (settled.current) return;
    settled.current = true;
    ask.done(handlers.length ? { handlers, always } : null);
    nextAsk();
  };
  const finish = (handler: IntentHandler | null) => settle(handler ? [handler] : []);
  // Let the previous dialog restore its focus before putting the keyboard on this request.
  useEffect(() => { queueMicrotask(() => find.current?.focus()); }, []);
  useEffect(() => () => { if (!settled.current) { settled.current = true; ask.done(null); } }, []);
  // The launcher opened over it (⌘K) takes the screen: this gives way, as a second dialog under it could not be reached.
  useEffect(() => { if (paletteOpen.value) finish(null); }, [paletteOpen.value]);
  const shown = filterHandlers(ask.handlers, q);
  const at = Math.min(sel, shown.length - 1);
  const cur = shown[at];
  const verb = chooserTitle(ask.intent, ask.choose), sends = verb === chooserTitle("share.text", true), title = ask.there ? `${verb} in ${ask.there}` : verb;
  const canPick = sends && ask.choose && !ask.there && !ask.several && ask.handlers.length > 1, full = (picked?.length ?? 0) >= MOST_PLACES;
  const press = (h: IntentHandler, e?: MouseEvent) => {
    const add = canPick && !!e && (e.metaKey || e.ctrlKey);
    if (picked || add) { setPicked(togglePlace(picked ?? [], h.id)); setSel(Math.max(0, shown.indexOf(h))); find.current?.focus(); }
    else finish(h);
  };
  const places = (picked ?? []).flatMap((id) => ask.handlers.find((h) => h.id === id) ?? []);
  /** What the button and Return do: send to the ones picked, else to the row in hand (or pick it, when several are being picked). */
  const go = () => { if (places.length) settle(places); else if (cur) press(cur); };
  /** The ask goes on in the place chooser, so this window going away answers nothing. */
  const another = () => { settled.current = true; ask.elsewhere?.(); };
  const search = (text: string) => { setQ(text); setSel(0); };
  const move = (i: number) => {
    find.current?.focus();
    const n = shown.length;
    if (!n) return;
    const j = (i + n) % n;
    setSel(j);
    list.current?.querySelectorAll('[role="option"]')[j]?.scrollIntoView?.({ block: "nearest" });
  };
  // The apps used before are set apart from the rest, when there are enough to look through.
  const apart = !q && ask.handlers.length > FIND_ROWS && ask.known > 0 && ask.known < ask.handlers.length ? ask.known : 0;
  const copy = copyable(ask.intent, ask.data);
  const copyInstead = () => {
    if (!copy) return;
    void navigator.clipboard.writeText(copy.text).then(
      () => { toast(`Copied the ${copy.what}.`, { icon: "copy" }); finish(null); },
      () => toast(`Mini could not copy the ${copy.what}.`, { icon: "warn" }),
    );
  };
  const onKey = (e: JSX.TargetedKeyboardEvent<HTMLDivElement>) => {
    // An input method is choosing text with this press.
    if (e.isComposing || e.keyCode === 229) return;
    // On the long address these keys read it; they pick no app.
    if (SCROLL_KEYS.has(e.key) && (e.target as Element).closest(".ic-url")) return;
    const k = pickIndex(e);
    // Not the shell's own key for one, two or three panes as well.
    if (k !== null) { e.preventDefault(); e.stopPropagation(); const by = shown[k]; if (by) press(by); return; }
    const jump = listJump(e, { at, count: shown.length, starts: [0, ...(apart ? [apart] : [])], list: list.current });
    if (jump !== null) { e.preventDefault(); e.stopPropagation(); move(jump); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); move(at + 1); return; }
    if (e.key === "ArrowUp") { e.preventDefault(); move(at - 1); return; }
    if (e.target !== find.current) {
      // Letters typed on one of the buttons go to the field, which finds an app by them.
      if (e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey) find.current?.focus();
      return;
    }
    if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) go(); }
    else if (e.key === "Escape" && q) { e.preventDefault(); e.stopPropagation(); search(""); }
    // With nothing typed there is no text to move or copy in: copy takes what is being sent.
    else if (!q && e.key === " ") { e.preventDefault(); if (picked && cur && !e.repeat) press(cur); }
    else if (!q && copy && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "c" && !window.getSelection?.()?.toString()) { e.preventDefault(); copyInstead(); }
  };
  const sent: SentPreview = ask.several ? { title: String(ask.data.title), lines: ask.several.names.map((text) => ({ text, mark: "item" })) } : sentPreview(ask.intent, ask.data);
  // Beside the sender, the site of a link that is opened (its whole address is below) or whose address is not shown.
  const site = (ask.intent === "open.url" || (ask.intent === "share.url" && !sent.address)) && linkKind(ask.data.url) !== null ? summarize(ask.intent, { url: ask.data.url }) : "";
  const quiet = !q && ask.handlers.length <= FIND_ROWS;
  const mod = isMac ? "⌘" : "Ctrl+";
  return (
    <Dialog title={title} sub={<><span class="ic-from">From {ask.from}</span>{site && <> · <span class="ic-what">{site}</span></>}</>} width={440}
      onClose={() => finish(null)} canEscape={() => !find.current?.value || document.activeElement !== find.current} label={`${title}: choose an app`}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the keys of the one field and of its buttons, together */}
      <div class="ic" onKeyDown={onKey}>
        {(sent.title || sent.address || sent.lines || copy) && <Sent sent={sent} whole={linkAddress(ask.intent, ask.data)} onCopy={copy ? copyInstead : undefined} />}
        {!!ask.several?.left.length && <div class="ic-left" id="ic-left" role="note">{ask.several.left.map((l) => <p key={l}><Icon name="warn" size={12} />{l}</p>)}</div>}
        <div class={`ic-find${quiet ? " quiet" : ""}`}>
          <Icon name="search" size={13} color="var(--muted)" />
          {/* With few apps no keyboard comes up on a touch screen until the field is in sight. */}
          <input ref={find} autofocus value={q} placeholder="Find an app" autocomplete="off" spellcheck={false} inputMode={quiet ? "none" : "search"}
            role="combobox" aria-label="Find an app" aria-expanded="true" aria-controls="ic-list" aria-autocomplete="list" aria-activedescendant={cur ? `ic-${at}` : undefined} aria-describedby={ask.several ? "ic-sent ic-left ic-how" : "ic-sent"}
            onInput={(e) => search(e.currentTarget.value)} />
        </div>
        <div class={`ic-list mini-scroll-fade${shown.length > 2 ? " long" : ""}`} id="ic-list" ref={list} role="listbox" aria-label="Apps" aria-multiselectable={picked ? "true" : undefined}>
          {shown.map((h, i) => [
            !!apart && i === apart && <div key="apart" class="ic-sep" role="presentation" />,
            <button key={h.id} id={`ic-${i}`} type="button" role="option" aria-selected={picked ? picked.includes(h.id) : i === at} aria-disabled={picked && full && !picked.includes(h.id) ? "true" : undefined} tabIndex={-1} class={`ic-row${i === at ? " sel" : ""}`}
              onMouseDown={(e) => e.preventDefault()} onClick={(e) => press(h, e)}>
              <HandlerIcon h={h} />
              <span class="ic-text"><span class="ic-app">{h.appName}</span><span class="ic-does">{h.title}</span></span>
              {h.first ? <span class="ic-last">{h.first}</span> : h.id === ask.last && ask.handlers.length > 1 && <span class="ic-last">Used last</span>}
              {picked ? <span class={`ic-pick${picked.includes(h.id) ? " on" : ""}`} aria-hidden="true">{picked.includes(h.id) && <Icon name="check" size={12} />}</span>
                : i < 9 && <span class="ic-key"><Kbd>{`${mod}${i + 1}`}</Kbd></span>}
            </button>,
          ])}
        </div>
        <div class="ic-none" role="status">{shown.length ? "" : `No app ${ask.there ? "there" : "here"} matches “${q.trim()}”.`}</div>
        {ask.several && cur && <p class="ic-how" id="ic-how" role="status">{ask.several.how(cur)}</p>}
        <div class={ask.elsewhere ? "ic-foot wraps" : "ic-foot"}>
          {/* "Send to…" asks every time, whatever was remembered, so there is nothing to offer there. */}
          {/* biome-ignore lint/a11y/noLabelWithoutControl: the switch inside is a button, which a press on the words turns too */}
          {!ask.everyTime && !(ask.choose && sends) && <label class="ic-always"><Toggle on={always} onChange={setAlways} label={`Always use this for ${ask.doing}`} />{`Always use this for ${ask.doing}`}</label>}
          {canPick && <Button size="sm" kind="ghost" pressed={!!picked} title={`Send it to up to ${MOST_PLACES} apps at once`} onClick={() => { setPicked(picked ? null : []); find.current?.focus(); }}>Pick several</Button>}
          {ask.elsewhere && !picked && onlyYou.value && <Button size="sm" kind="ghost" onClick={another}>Another project…</Button>}
          <span class="ic-count" role="status">{picked && full ? `${MOST_PLACES} is the most` : ""}</span>
          <Button size="sm" onClick={() => finish(null)}>Cancel</Button>
          <Button size="sm" kind="primary" disabled={picked ? !places.length : !cur} onClick={go}>{places.length > 1 ? `Send to ${places.length}` : intentPress(ask.intent, (picked ? places[0] : cur)?.kind)}</Button>
        </div>
      </div>
    </Dialog>
  );
}
