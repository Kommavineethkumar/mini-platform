// Settings › General › Tips so far: the tips that have shown on this device, so one that went by too fast can be found again, and
// the ones the person can try now, each with its button (frame/momentActions.ts). Folded: most people never need it. Everything
// here is drawn when it is opened, so the page does no work for it before.
import { useState } from "preact/hooks";
import { Button, Kbd } from "@mini/kit";
import { tipRows, type TipRow } from "../../frame/momentActions";
import "./tipsSoFar.css";

function Tip({ t }: { t: TipRow }) {
  return (
    <li class="set-tip-row" data-tip={t.id}>
      <span class="tx">
        <span class="ti">{t.text}{t.keys.length > 0 && <> <span class="keys" aria-hidden="true">{t.keys.map((k, i) => <Kbd key={i}>{k}</Kbd>)}</span><span class="sr-only">{t.spokenKeys}</span></>}</span>
        {!t.action && t.needs && <span class="su">{t.needs}</span>}
      </span>
      {t.action && <Button size="sm" onClick={t.action.run}>{t.action.label}</Button>}
    </li>
  );
}

export function TipsSoFar() {
  const [open, setOpen] = useState(false);
  return (
    <details class="set-disc" data-more="tips" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Tips so far</summary>
      <div class="set-tips" data-setting="tips-so-far">{open && <Lists />}</div>
    </details>
  );
}

function Lists() {
  const { seen, now } = tipRows();
  return (
    <>
      {seen.length > 0 && <><h3 id="set-tips-seen">Seen on this device</h3><ul aria-labelledby="set-tips-seen">{seen.map((t) => <Tip key={t.id} t={t} />)}</ul></>}
      {now.length > 0 && <><h3 id="set-tips-now">You can try now</h3><ul aria-labelledby="set-tips-now">{now.map((t) => <Tip key={t.id} t={t} />)}</ul></>}
      {!seen.length && !now.length && <p>No tips yet. They show here once they have come up.</p>}
    </>
  );
}
