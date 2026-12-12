// Settings › Labs, under Stain while it is on, and a stained approval card's "See what Stain kept": what Stain's origin
// index keeps (`GET /api/v1/trust/stain-origins`, shell only). The addresses, amounts and numbers the Agent or a guest read
// on web pages, for a day, by the site they came from, so a send that carries one later is marked. The person can see them
// and forget one, or all after a confirm (`POST /api/v1/trust/stain-origins/forget`). A card or routing number is never
// shown by its digits: the host keeps only their hash, so it lists them masked. Forgetting changes no card already shown:
// a card says what was marked when it was raised.
import { useEffect, useRef, useState } from "preact/hooks";
import type { StainKept, StainKeptList } from "@mini/types";
import { Button, Empty, ErrorNote, LinkButton, Portal, Sheet } from "@mini/kit";
import { api } from "../../api/client";
import { humanError } from "../common/errors";
import { useLoad } from "../common/hooks";
import { Cap, ConfirmDialog, ListRow } from "../common/ui";
import { agoText } from "./runningModel";

type Kind = StainKept["kind"];

const KIND_NAMES: Record<Kind, { one: string; many: string }> = {
  address: { one: "Email address", many: "email addresses and links" },
  link: { one: "Link", many: "links" },
  amount: { one: "Amount", many: "amounts" },
  iban: { one: "Bank account", many: "bank account numbers" },
  phone: { one: "Phone number", many: "phone numbers" },
  card: { one: "Card number", many: "card numbers" },
  routing: { one: "Routing number", many: "routing numbers" },
};

/** The row's main words: the value as the host shows it, or, for a site's overflow, what it means. */
export function keptTitle(e: StainKept): string {
  return e.display ?? `More ${KIND_NAMES[e.kind].many} than Stain keeps`;
}

/** The row's second line: its kind, when it was seen, and whether its page showed more of its kind than is kept. */
export function keptSub(e: StainKept, now: number): string {
  if (e.display === null) return `Any of them sent on is marked · ${agoText(e.seenAt, now)}`;
  const parts = [KIND_NAMES[e.kind].one, agoText(e.seenAt, now)];
  if (e.overflowed) parts.push(`The page had more ${KIND_NAMES[e.kind].many}`);
  return parts.join(" · ");
}

/**
 * The row as it is spoken (its Forget's name and the status line after a forget): the value with its site, a card or routing
 * number by its kind (never its bullets or digits, so two cards of one site differ by place, not by sound), and a site's
 * overflow by what it stands for.
 */
export function keptSpoken(e: StainKept): string {
  if (e.display === null) return `more ${KIND_NAMES[e.kind].many} from ${e.site}`;
  if (e.kind === "card") return `a card number from ${e.site}`;
  if (e.kind === "routing") return `a routing number from ${e.site}`;
  return `${e.display} from ${e.site}`;
}

/** What the status line says after one row is forgotten; `left` counts what Stain still keeps, the rows not shown included. */
export function forgotSaid(e: StainKept, left: number): string {
  return `Forgot ${keptSpoken(e)}. ${left > 0 ? `Stain still keeps ${left}.` : "Stain keeps nothing now."}`;
}

/** The entries by site, in the order the host gave them (by site, then the latest seen first). */
export function keptBySite(entries: readonly StainKept[]): [string, StainKept[]][] {
  const out = new Map<string, StainKept[]>();
  for (const e of entries) {
    const list = out.get(e.site);
    if (list) list.push(e);
    else out.set(e.site, [e]);
  }
  return [...out];
}

/**
 * The sheet itself: entries by site, Forget on each row, and Forget all behind a confirm. `scrim`: dim what is under it and
 * close on a press there (over an approval card, so nothing on the card can be pressed while the sheet is up).
 */
export function StainKeptSheet({ onClose, scrim = false }: { onClose: () => void; scrim?: boolean }) {
  const load = useLoad(() => api.stainKept(), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [confirming, setConfirming] = useState(false);
  const [said, setSaid] = useState("");
  const list: StainKeptList = load.data ?? { entries: [], more: 0 };
  const now = Date.now();
  const bySite = keptBySite(list.entries);
  // Where the keyboard goes after a forget: the `at`-th row's Forget, or the sheet's Close when `at` is below 0. A passive
  // effect, so it runs after the confirm's own focus restore (to the Forget all a confirmed forget has just disabled).
  const box = useRef<HTMLDivElement>(null);
  const [focusReq, setFocusReq] = useState<{ n: number; at: number }>({ n: 0, at: -1 });
  const askFocus = (at: number) => setFocusReq((x) => ({ n: x.n + 1, at }));
  useEffect(() => {
    if (!focusReq.n) return;
    const el = box.current;
    const row = focusReq.at >= 0 ? el?.querySelectorAll<HTMLButtonElement>("button.stain-forget")[focusReq.at] : undefined;
    (row ?? el?.closest(".mini-sheet")?.querySelector<HTMLButtonElement>("button.stain-kept-close"))?.focus();
  }, [focusReq.n]);

  const forget = async (which: StainKept | "all") => {
    if (busy) return;
    // The row's place in the sheet's own order (by site), taken before the list changes.
    const at = which === "all" ? -1 : bySite.flatMap(([, rows]) => rows).findIndex((e) => e.id === which.id);
    setBusy(true);
    setError(undefined);
    try {
      await api.forgetStainKept(which === "all" ? "all" : { id: which.id });
      if (which === "all") {
        load.set({ entries: [], more: 0 });
        setSaid("Forgot everything Stain kept.");
        askFocus(-1);
      } else {
        const entries = list.entries.filter((e) => e.id !== which.id);
        load.set({ ...list, entries });
        setSaid(forgotSaid(which, entries.length + list.more));
        // The next row's Forget takes this one's place; after the last, the one before; with none left, Close.
        askFocus(entries.length === 0 ? -1 : Math.min(at, entries.length - 1));
      }
      setConfirming(false);
    } catch (e) {
      setError(`${which === "all" ? "Nothing was forgotten." : "It was not forgotten."} ${humanError(e)}`);
      if (which !== "all") askFocus(at);
    } finally {
      setBusy(false);
    }
  };

  const empty = !load.loading && !load.error && list.entries.length === 0;
  return (
    <>
      <Sheet title="What Stain kept" label="What Stain kept" onClose={onClose} scrim={scrim}
        sub="What the Agent read on web pages in the last day. A request that sends one of these on says which page it came from."
        footer={<>
          <Button class="stain-kept-close" onClick={onClose}>Close</Button>
          <Button kind="danger" disabled={busy || list.entries.length === 0} onClick={() => setConfirming(true)}>Forget all</Button>
        </>}>
        <div ref={box} data-stain-kept style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
          {load.loading && !load.data && <div class="muted" role="status">Loading…</div>}
          {load.error && <ErrorNote error={load.error} />}
          {empty && <Empty icon="shield" title="Stain has kept nothing" sub="When the Agent reads a web page, its addresses, amounts and numbers show here for a day." />}
          {bySite.map(([site, rows]) => (
            <section key={site} aria-label={site} data-stain-site={site}>
              <Cap>{site}</Cap>
              {rows.map((e) => (
                <ListRow key={e.id} title={keptTitle(e)} sub={keptSub(e, now)}
                  right={<Button size="sm" class="stain-forget" disabled={busy} label={`Forget ${keptSpoken(e)}`} onClick={() => void forget(e)}>Forget</Button>} />
              ))}
            </section>
          ))}
          {list.more > 0 && <div class="muted">And {list.more} more not shown. Forget all forgets them too.</div>}
          {error && !confirming && <ErrorNote error={error} />}
          <div role="status" class="muted" data-stain-kept-said>{said}</div>
        </div>
      </Sheet>
      {confirming && (
        <ConfirmDialog title="Forget everything Stain kept?" danger confirm="Forget all" busy={busy} error={error}
          sub="Mini's own record forgets them. The Agent still marks values its chats read on a page. This can't be undone."
          onConfirm={() => void forget("all")} onClose={() => { setConfirming(false); setError(undefined); }} />
      )}
    </>
  );
}

/**
 * The button that opens the sheet, and the sheet while it is open. `quiet`: the kit's muted link-style button, so on a card
 * it reads as a way to look, not a choice beside Allow once and Don't allow. `onClose` runs once the sheet has closed.
 *
 * On a card the sheet and its confirm are drawn in the kit's overlay root (`Portal`), in a layer over the whole window
 * (`.ac-kept-layer`, frame/approvalCard.css). Inside the review dialog they would be placed and cut by it: the dialog is
 * transformed and clips (`.mini-dialog`, kit tokens.css), so the confirm's fixed scrim and box would take the dialog as
 * their window, and the card (`.approval-card`, positioned) would be the sheet's box. Focus still works as in place: the
 * layer on top keeps Tab and takes Escape (`useFocusScope`), and each gives the focus back to its opener as it closes.
 */
function KeptOpener({ quiet, onClose }: { quiet: boolean; onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  const close = () => { setOpen(false); onClose?.(); };
  const show = () => setOpen(true);
  return (
    <div data-stain-kept-opener={quiet ? "card" : "labs"} style={quiet ? undefined : { margin: "0 0 var(--sp-25)" }}>
      {quiet
        ? <LinkButton tone="muted" size="sm" icon="eye" haspopup="dialog" expanded={open} onClick={show}>See what Stain kept</LinkButton>
        : <Button size="sm" icon="eye" haspopup="dialog" expanded={open} onClick={show}>See what Stain kept</Button>}
      {quiet
        ? <Portal><div class="ac-kept-layer">{open && <StainKeptSheet scrim onClose={close} />}</div></Portal>
        : open && <StainKeptSheet onClose={close} />}
    </div>
  );
}

/** The row under the Stain lab that opens the sheet. */
export function StainKeptOpener() {
  return <KeptOpener quiet={false} />;
}

/**
 * The same sheet from a stained approval card (frame/ApprovalCard.tsx), under its "Marked:" lines: a quiet button that opens
 * it over the card. Opening, forgetting and closing decide nothing on the card. `onClose` runs once the sheet has closed.
 */
export function StainKeptCardOpener({ onClose }: { onClose?: () => void }) {
  return <KeptOpener quiet onClose={onClose} />;
}
