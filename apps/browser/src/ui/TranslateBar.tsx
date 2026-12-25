// Translate a page (Labs, `labsTranslate`; docs/design/translate-page.md): the slim bar above a page being translated, and the one
// quiet line that offers it. pageTranslate.ts does the work; this shows it and takes presses. One line of news at a time.
import { useEffect, useRef, useState } from "preact/hooks";
import type { TranslateLanguage } from "@mini/types";
import { Banner, Button, Icon, IconButton, MenuItem, MenuSep, Segmented, Spinner, keyWord, useKeepFocus } from "@mini/kit";
import type { Tab } from "../core/types";
import { keptWords, languageName, languageRows, type LanguageRow } from "../core/translate";
import {
  changeLanguage, dismissOffer, hideTip, keepGoing, myLanguages, recentLanguages, showKept, showTranslation, startTranslate, startWatching, stopTranslate, takeStep, translateAll,
  translateOffer, translations, type Translation,
} from "../pageTranslate";
import { Popup, anchorBelow } from "./common";
import { ListFilterField } from "./ListFilterField";
import "./TranslateBar.css";

export function TranslateBar({ tab, hush, onOpen }: { tab: Tab; hush: boolean; onOpen(url: string): void }) {
  useEffect(() => { startWatching(); }, []);
  const t = translations.value[tab.id], offer = translateOffer.value;
  if (t) return <Bar key={tab.id} tabId={tab.id} t={t} onOpen={onOpen} />;
  if (!offer || offer.tabId !== tab.id || hush) return null;
  const name = languageName(offer.from);
  return (
    <Banner class="br-note" layout="bleed" role="status" icon="globe" onDismiss={dismissOffer} dismissLabel={`Don't offer to translate ${name} pages`}
      action={<Button size="sm" onClick={() => void startTranslate(tab.id)}>Translate</Button>}>
      This page is in {name}.
    </Banner>
  );
}

type Menu = { kind: "language" | "more"; x: number; y: number } | null;

function Bar({ tabId, t, onOpen }: { tabId: string; t: Translation; onOpen(url: string): void }) {
  const [menu, setMenu] = useState<Menu>(null);
  // Keep going, Got it and a problem's step go with their line: the keyboard stays in the bar.
  const bar = useRef<HTMLElement>(null);
  useKeepFocus(bar);
  const to = languageName(t.to), kept = keptWords(t.kept);
  const said = t.problem ? "" : t.show === "original" ? "Showing the original." : t.begun ? `Translated into ${to}.` : "Translating…";
  // The bar goes: the keyboard goes to the toolbar's More, where a page is translated from.
  const close = () => {
    if (bar.current?.contains(document.activeElement)) document.querySelector<HTMLElement>('.br-bar button[aria-label="More"]')?.focus({ preventScroll: true });
    void stopTranslate(tabId);
  };
  const open = (kind: "language" | "more", width: number) => (e: MouseEvent) => setMenu({ kind, ...anchorBelow(e.currentTarget as Element, width) });
  return (
    <section ref={bar} class="tr-bar" aria-label="Translation of this page" data-mini-region="translate" data-mini-region-label="Translation of this page">
      <div class="tr-row">
        <Icon name="globe" size={14} />
        <span class="tr-pair">{t.from ? `From ${languageName(t.from)} to` : "To"}</span>
        <Button size="sm" kind="ghost" class="tr-to" label={`${to}. Change language`} haspopup="menu" expanded={menu?.kind === "language"} onClick={open("language", LANGUAGE_WIDTH)}>
          {to}<Icon name="down" size={12} />
        </Button>
        <Segmented kind="choice" label="Words shown on the page" value={t.show} onChange={(v) => void showTranslation(tabId, v)}
          items={[{ value: "original", label: "Original" }, { value: "translated", label: "Translated" }]} />
        <span class="tr-busy" aria-hidden="true">{t.busy && t.show === "translated" && <><Spinner color="var(--muted)" label="" /> Translating…</>}</span>
        <span class="sr-only" role="status">{said}</span>
        <span class="tr-end">
          <IconButton icon="more" label="More translation options" haspopup="menu" active={menu?.kind === "more"} onClick={open("more", 260)} />
          <IconButton icon="x" label="Close and show the original" onClick={close} />
        </span>
      </div>
      <News tabId={tabId} t={t} kept={kept} onOpen={onOpen} />
      {menu?.kind === "language" && <LanguageMenu x={menu.x} y={menu.y} to={t.to} onClose={() => setMenu(null)} onPick={(l) => { setMenu(null); if (l !== t.to) void changeLanguage(tabId, l); }} />}
      {menu?.kind === "more" && (
        <Popup label="More translation options" x={menu.x} y={menu.y} width={260} onClose={() => setMenu(null)}>
          <MenuItem icon="doc" check={t.all} disabled={!!t.problem} sub="Sends the whole page to your model, not only what you scroll to." onClick={() => { setMenu(null); if (!t.all) translateAll(tabId); }}>Translate all of it</MenuItem>
        </Popup>
      )}
    </section>
  );
}

/** The one line under the bar: a problem first, then a question, then what stayed as it was, then the tip. */
function News({ tabId, t, kept, onOpen }: { tabId: string; t: Translation; kept: string; onOpen(url: string): void }) {
  const [at, setAt] = useState<{ at: number; of: number } | null>(null);
  if (t.problem) {
    const step = t.problem.step;
    return <p class="tr-news" role="alert"><span>{t.problem.text}</span>{step && <Button size="sm" onClick={() => void takeStep(tabId, step.do, onOpen)}>{step.label}</Button>}</p>;
  }
  if (t.show === "original") return null;
  if (t.paused) return <p class="tr-news" role="status"><span>This is a long page. Mini stopped here so it doesn't use more of your model than you want.</span><Button size="sm" onClick={() => keepGoing(tabId)}>Keep going</Button></p>;
  if (kept) {
    return (
      <p class="tr-news" role="status"><span>{kept}</span>
        {at && at.of > 1 && <span class="num muted">{at.at} of {at.of}</span>}
        <Button size="sm" kind="ghost" label={at ? "Show the next one on the page" : "Show it on the page"} onClick={() => void showKept(tabId).then(setAt)}>{at && at.of > 1 ? "Show next" : "Show"}</Button>
      </p>
    );
  }
  if (t.tip) return <p class="tr-news" role="status"><span>Hold {keyWord("Ctrl")} while pointing at a passage to see its original words.</span><Button size="sm" kind="ghost" onClick={() => hideTip(tabId)}>Got it</Button></p>;
  return null;
}

const LANGUAGE_WIDTH = 260;
function LanguageMenu({ x, y, to, onClose, onPick }: { x: number; y: number; to: TranslateLanguage; onClose(): void; onPick(l: TranslateLanguage): void }) {
  const [all, setAll] = useState(false), [query, setQuery] = useState("");
  const { first, rest } = languageRows([...new Set([...myLanguages(), to])], recentLanguages.value, all ? query : "");
  const field = useRef<HTMLDivElement>(null);
  useEffect(() => { if (all) field.current?.querySelector("input")?.focus(); }, [all]);
  const row = (r: LanguageRow) => <MenuItem key={r.code} check={r.code === to} sub={r.own || undefined} onClick={() => onPick(r.code)}>{r.name}</MenuItem>;
  return (
    <Popup label="Translate into" x={x} y={y} width={LANGUAGE_WIDTH} onClose={onClose}>
      {all && <div ref={field} class="tr-find"><ListFilterField value={query} onInput={setQuery} label="Find a language" placeholder="Find a language" /></div>}
      {first.map(row)}
      {!all && <><MenuSep /><MenuItem icon="more" onClick={() => setAll(true)}>More languages…</MenuItem></>}
      {all && !query.trim() && <><MenuSep />{rest.map(row)}</>}
      {all && !!query.trim() && !first.length && <p class="tr-none">No language by that name.</p>}
    </Popup>
  );
}
