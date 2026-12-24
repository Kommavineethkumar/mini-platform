// Settings, Privacy and data: today's data receipt (settings.html#receipt, labs.receipt). A receipt of what Mini keeps on this
// device: each line with how many, where, for how long and a Forget that calls the store's own clear path (state/receiptSources.ts).
// A Forget the store can take back goes at once, with an Undo; one it cannot asks first. Lines kept inside an app say so and
// open the app. Shown only while the lab is on.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Toggle } from "@mini/kit";
import { labReceipt } from "../../state/labs";
import { amountText, canForget, receiptDate, receiptText, todayText, totals, whereText, type Receipt, type ReceiptLine } from "../../state/receipt";
import { readReceipt } from "../../state/receiptSources";
import { receiptDailyNote, setReceiptDailyNote } from "../../state/receiptNote";
import { deviceWord } from "../../state/journalStore";
import { appById, toast } from "../../state/store";
import { openApp } from "../../state/launcher";
import { api } from "../../api/client";
import { useAction, useRowMotion } from "../common/hooks";
import { ConfirmDialog, Loading } from "../common/ui";
import { downloadText } from "../onboarding/Recovery";
import { Setting, SettingGroup } from "./SettingsUi";
import "./receipt.css";

export const UNDO_MS = 10_000;

/** The receipt itself, for the settings group and its test. */
export function ReceiptSection() {
  if (!labReceipt.value) return null;
  return <ReceiptBody />;
}

function ReceiptBody() {
  const [r, setR] = useState<Receipt | undefined>();
  const [readErr, setReadErr] = useState<string | undefined>();
  const [ask, setAsk] = useState<ReceiptLine | null>(null);
  const [said, setSaid] = useState("");
  const act = useAction();
  const device = deviceWord();
  const reload = async () => {
    try { setR(await readReceipt()); setReadErr(undefined); }
    catch { setReadErr("Mini could not read the receipt just now."); }
  };
  useEffect(() => { void reload(); }, []);

  const forget = async (l: ReceiptLine) => {
    if (!l.forget) return;
    setSaid(""); // a failed Forget must not leave the last "Forgot ..." standing
    const res = await act.run(() => l.forget!());
    setAsk(null);
    if (!res) return;
    if (!res.forgot) { setSaid(`Nothing to forget in ${l.label.toLowerCase()}.`); await reload(); return; }
    const what = l.forgetWhat ?? l.label.toLowerCase();
    setSaid(`Forgot ${what}.`);
    if (res.undo && !res.said) {
      const undo = res.undo;
      toast(`Forgot ${what}.`, { icon: "trash", action: "Undo", ttl: UNDO_MS, onAction: () => { undo(); setSaid(`Put back ${what}.`); void reload(); } });
    } else if (!res.said) toast(`Forgot ${what}.`, { icon: "trash" });
    await reload();
  };
  const press = (l: ReceiptLine) => { if (l.undoable) void forget(l); else setAsk(l); };

  const copy = async () => {
    if (!r) return;
    try { await navigator.clipboard.writeText(receiptText(r, { device })); setSaid("Copied the receipt."); } catch { setSaid("Mini could not copy the receipt."); }
  };
  const save = () => { if (r) downloadText(`mini-data-receipt-${new Date(r.at).toISOString().slice(0, 10)}.txt`, receiptText(r, { device })); };

  const t = r ? totals(r.lines) : undefined;
  const lines = useRef<HTMLUListElement>(null);
  useRowMotion(lines, r?.lines.map((l) => l.id));
  return (
    <SettingGroup id="receipt" title="Today's data receipt" sub={`What Mini keeps on ${device}, line by line, with a Forget for each line it can clear.`}>
      {!r ? (readErr ? <ErrorNote error={readErr} /> : <Loading rows={3} />) : (
        <section class="rcpt" aria-label="Today's data receipt">
          <header class="rcpt-head">
            <div class="rcpt-brand">Mini</div>
            <div class="rcpt-date">Data receipt, {receiptDate(r.at)}</div>
          </header>
          <div class="rcpt-tear" aria-hidden="true" />
          {r.lines.length === 0 ? <p class="rcpt-empty">Nothing is kept yet.</p> : (
            <ul class="rcpt-lines" ref={lines}>
              {r.lines.map((l) => <Line key={l.id} l={l} busy={act.busy} onForget={() => press(l)} />)}
            </ul>
          )}
          <div class="rcpt-tear" aria-hidden="true" />
          <dl class="rcpt-tot">
            <div><dt>Lines</dt><dd>{t!.lines}</dd></div>
            <div><dt>You can forget here</dt><dd>{t!.forgettable}</dd></div>
            {t!.keptByApps > 0 && <div><dt>Kept by apps</dt><dd>{t!.keptByApps}</dd></div>}
          </dl>
          {r.failed.length > 0 && <p class="rcpt-failed" role="note">Mini could not read {r.failed.length === 1 ? "one line" : `${r.failed.length} lines`} just now. <button type="button" class="rcpt-link" onClick={() => void reload()}>Read again</button></p>}
          <footer class="rcpt-foot">
            <span>Thank you for using a browser that tells you.</span>
            <div class="rcpt-tools">
              <Button size="sm" icon="copy" onClick={() => void copy()}>Copy</Button>
              <Button size="sm" icon="download" onClick={save}>Save as text</Button>
              <Button size="sm" kind="ghost" icon="refresh" onClick={() => void reload()}>Read again</Button>
            </div>
          </footer>
        </section>
      )}
      <ErrorNote error={act.error} />
      <p class="rcpt-said" role="status" aria-live="polite">{said}</p>
      <Setting id="receipt-daily-note" title="Tell me when it's ready" sub={receiptDailyNote.value ? "On: a quiet note after 6 pm, once a day." : "Off: open it here or from the palette."}
        control={<Toggle on={receiptDailyNote.value} label="Tell me when it's ready" onChange={(v) => void setReceiptDailyNote(v, (k, val) => api.saveCoreSettings({ [k]: val }) as Promise<void>)} />} />
      {ask && (
        <ConfirmDialog title={`Forget ${ask.forgetWhat ?? ask.label.toLowerCase()}?`} sub="This can't be undone." confirm="Forget" danger busy={act.busy} error={act.error}
          onConfirm={() => void forget(ask)} onClose={() => setAsk(null)}>
          <div style={{ fontSize: "var(--fs-body)", lineHeight: 1.5 }}>{amountText(ask)} on {device}. {ask.note ?? ""}</div>
        </ConfirmDialog>
      )}
    </SettingGroup>
  );
}

function Line({ l, busy, onForget }: { l: ReceiptLine; busy: boolean; onForget: () => void }) {
  const today = todayText(l);
  const app = l.keptBy ? appById.value.get(l.keptBy.appId) : undefined;
  return (
    <li class="rcpt-ln" data-line={l.id} data-flip-key={l.id}>
      <div class="rcpt-top">
        <span class="rcpt-label">{l.label}</span>
        <span class="rcpt-amt">{amountText(l)}</span>
      </div>
      <div class="rcpt-where">{whereText(l)}{today ? `. ${today}` : ""}</div>
      {l.note && <div class="rcpt-note">{l.note}</div>}
      {l.forget ? (
        <div class="rcpt-act">
          <Button size="sm" kind="ghost" icon="trash" disabled={busy || !canForget(l)} label={`Forget ${l.forgetWhat ?? l.label.toLowerCase()}`} onClick={onForget}>Forget</Button>
        </div>
      ) : l.keptBy && app ? (
        <div class="rcpt-act">
          <Button size="sm" kind="ghost" label={`Open ${l.keptBy.name}`} onClick={() => openApp(app)}>Open {l.keptBy.name}</Button>
        </div>
      ) : null}
    </li>
  );
}
