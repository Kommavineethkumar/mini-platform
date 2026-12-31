// A client's statement on the screen: the time and the currency it is about, and the paper as it is printed. Nothing is sent from here.
import { Button, DateField, EmptyPanel, ErrorNote, IconButton, Select, Skeleton, textPx } from "@mini/kit";
import { copyText } from "@mini/kit/src/copyText";
import { currencyOf } from "@mini/types/currencies";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ClientPageOut } from "./clientActions";
import { statementIn } from "./clientAnswers";
import { useShown } from "./motion";
import { Paper } from "./PaperView";
import { usePrintKey } from "./printKey";
import { api, type Desk, messageOf, w } from "./shared";
import { type StatementPeriod, type StatementSheet, statementText } from "./statement";
import { statementHtml } from "./statementPaper";
import type { SetupOut } from "./worker";

type Time = StatementPeriod | "days";
const TIMES: { value: Time; label: string }[] = [{ value: "this-year", label: "This year" }, { value: "last-year", label: "Last year" }, { value: "last-3-months", label: "Last 3 months" }, { value: "all", label: "From the start" }, { value: "days", label: "Between two days" }];

export function StatementView({ name, version, setup, desk, onBack, onGone, onPrint }: { name: string; version: number; setup: SetupOut; desk: Desk; onBack: () => void; onGone: () => void; onPrint: (s: StatementSheet, logo: string | null) => void }) {
  const [time, setTime] = useState<Time>("this-year"), [days, setDays] = useState({ from: "", to: "" }), [currency, setCurrency] = useState(""), [got, setGot] = useState<ClientPageOut | null>(null), [logo, setLogo] = useState<string | null>(null), [error, setError] = useState(""), [tries, setTries] = useState(0);
  const title = useRef<HTMLHeadingElement>(null), box = useRef<HTMLDivElement>(null), gone = useRef(onGone), picked = useRef(false);
  gone.current = onGone;
  useEffect(() => {
    let live = true;
    // A day that is still being typed is waited for.
    if (time === "days" && (!days.from || !days.to)) return;
    api.call("invoices.client.get.v1", { client: name, limit: 1, ...(time === "days" ? days : { period: time }), ...(currency ? { currency } : {}) }).then(async (r) => {
      // Early in a year there may be nothing in it yet, and what is owed is from the months before: it opens on those.
      if (live && !got && !picked.current && time === "this-year" && !r.statement?.entries.length && Number(r.today.slice(5, 7)) <= 3) { setTime("last-3-months"); return; }
      const image = setup.details.logo ? (await api.call("invoices.logo.v1", { logo: setup.details.logo })).image : null;
      if (live) { setGot(r); setLogo(image); setError(""); }
    }).catch((e: unknown) => { if (!live) return; if ((e as { code?: string }).code === "not_found" && !currency) gone.current(); else setError(messageOf(e)); });
    return () => { live = false; };
  }, [name, time, days.from, days.to, currency, version, tries]);
  const s = got?.statement, sheet = useMemo(() => got?.statement && statementIn(got.statement, got, setup.details), [got, setup]), html = useMemo(() => (sheet ? statementHtml(sheet, w, logo) : ""), [sheet, logo]);
  useEffect(() => { if (sheet) title.current?.focus({ preventScroll: true }); }, [!sheet]);
  useShown(box, sheet ? name : "", true);
  usePrintKey(() => { if (sheet && !error) onPrint(sheet, logo); });
  if (!got || !s || !sheet) return <div class="column paper-column">{error ? <EmptyPanel kind="error" title="The statement could not be read" body={error} action={{ label: "Try again", onClick: () => setTries((n) => n + 1) }} secondary={{ label: "Back", onClick: onBack }} /> : <><Skeleton height={34} /><Skeleton height={320} /></>}</div>;
  const copy = async (): Promise<void> => { if (await copyText(statementText(sheet, w))) desk.say("Copied as text, ready to paste into an email"); else desk.fail(new Error("The text could not be copied from this window.")); };
  // Two days begin with the ones that are shown.
  const choose = (v: Time): void => { picked.current = true; if (v === "days") setDays({ from: s.from, to: s.to }); setError(""); setTime(v); };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape goes back, as the button at the top does
    <div ref={box} class="column paper-column" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) onBack(); }}>
      <header class="page-head">
        <IconButton icon="left" label={`Back to ${got.name}`} onClick={onBack} />
        <div class="page-name"><h2 ref={title} tabIndex={-1}>Statement <span class="muted">{got.name}</span></h2></div>
      </header>
      <div class="statement-pick">
        <Select label="Time" value={time} onChange={(v) => choose(v as Time)} options={TIMES} width={textPx(190)} />
        {time === "days" && <><DateField label="First day" value={days.from} max={days.to || got.today} onInput={(from) => setDays((d) => ({ ...d, from }))} /><DateField label="Last day" value={days.to} max={got.today} onInput={(to) => setDays((d) => ({ ...d, to }))} /></>}
        {got.currencies.length > 1 && <Select label="Currency" value={s.currency} onChange={setCurrency} options={got.currencies.map((c) => { const { name: called } = currencyOf(c); return { value: c, label: called.charAt(0).toUpperCase() + called.slice(1) }; })} width={textPx(190)} />}
      </div>
      {error && <ErrorNote error={error} />}
      <div class="acts">
        <Button kind="primary" icon="print" disabled={!!error} onClick={() => onPrint(sheet, logo)}>Print or save as PDF</Button>
        <Button icon="copy" disabled={!!error} onClick={() => void copy()}>Copy as text</Button>
      </div>
      <Paper html={html} label={`Statement for ${got.name} as it is printed`} />
    </div>
  );
}
