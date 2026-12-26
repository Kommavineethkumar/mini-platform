// The web page about a card of a shared deck: under its answer, the dialog to set it, and keeping it for a card just added.
import { Button, Field } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Tell } from "./App";
import { call, openPage, words } from "./api";
import type { DeckRow } from "./decks";
import { Ask } from "./dialogs";
import { type CardPage, siteOf, URL_MAX, type WebPage, webAddress } from "./page";
import { Words } from "./parts";
import type { TeamDecks } from "./useTeamDecks";
import { useWays, type Ways } from "./useWays";

/** Opens it in the Browser. The site is part of the words, whatever the title says. */
export function PageLink({ page, tell }: { page: CardPage; tell: Tell }) {
  const site = siteOf(page.url);
  return <Button kind="ghost" size="sm" icon="globe" class="page-link" title={page.url} label={`Open the page about it: ${page.title ? `${page.title}, ` : ""}${site}`} onClick={() => { openPage(page.url).catch((e) => tell(words(e))); }}><span class="page-name">{page.title && <><Words>{page.title}</Words> · </>}{site}</span></Button>;
}

export function SetPage({ card, front, ways, onClose, onSet }: { card: string; front: string; ways: Ways; onClose: () => void; onSet: (now: WebPage | null, undo: () => Promise<void>) => void }) {
  const was = ways.pageOf(card), [before] = useState(was?.url ?? ""), [url, setUrl] = useState(before);
  return (
    <Ask title="The web page it is from" sub={front} verb={before && !url.trim() ? "Remove" : "Save"} typed={[url]} onClose={onClose} act={() => {
      const at = webAddress(url);
      if (!url.trim() && !before) return "Paste the address of the page.";
      if (url.trim() && !at) return "That is not the address of a web page. It looks like https://example.com/page.";
      if (at === before) { onClose(); return Promise.resolve(); }
      const next = at ? { url: at, title: "" } : null;
      return ways.setPage(card, next).then((undo) => onSet(next, undo));
    }}>
      {(submit, wrong) => (
        <>
          <Field label="Address" {...wrong} value={url} autoFocus placeholder="https://" onInput={(v) => setUrl(v.slice(0, URL_MAX))} onEnter={submit} />
          <p class="muted">{`Everyone in ${ways.place} who has this deck can open it from the answer.${was && was.by !== ways.me ? ` ${was.who} set this one.` : ""}`}</p>
        </>
      )}
    </Ask>
  );
}

/** Cards just added to the deck `deck` of this computer, and the page they are from. */
export interface ToKeep { deck: string; cards: string[]; page: WebPage }

/** A new card has its place in the shared deck a moment after it was added: then its page is kept there. It waits here, so that
 *  leaving the screen loses nothing. */
export function KeepPage({ keep, deck, stamp, team, tell, onDone }: { keep: ToKeep; deck: DeckRow | undefined; stamp: number; team: TeamDecks; tell: Tell; onDone: () => void }) {
  const ways = useWays(team, deck?.team), ready = !!ways?.mayWrite, busy = useRef(false), missed = useRef(false), [again, setAgain] = useState(0);
  useEffect(() => {
    if (!ways || !ready) return;
    if (busy.current) { missed.current = true; return; }
    busy.current = true; missed.current = false;
    void (async () => {
      const { cards } = await call("flashcards.deck.get.v1", { deck: keep.deck }), mine = cards.filter((c) => keep.cards.includes(c.id));
      // Taken back out before it got there: there is nothing to keep it for.
      if (mine.some((c) => !c.shared)) return;
      for (const c of mine) if (c.shared) await ways.setPage(c.shared.id, keep.page);
      onDone();
    })().catch((e) => { tell(`The link to the page was not saved. ${words(e)}`); onDone(); }).finally(() => { busy.current = false; if (missed.current) setAgain((n) => n + 1); });
  }, [ready, stamp, again]);
  return null;
}
