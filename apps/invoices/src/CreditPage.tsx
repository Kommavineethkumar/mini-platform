// One credit note: what it takes back of which invoice, and the paper itself. It is laid out like the page of an invoice.
import { Button, EmptyPanel, IconButton, LinkButton, MenuItem, MenuSep, Popover, Skeleton, useKeepFocus } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { minorOf } from "./answers";
import { type CreditOut, creditSheet } from "./creditAnswers";
import { dayOf, shortDay } from "./days";
import { useShown } from "./motion";
import { PaperView } from "./PaperView";
import { usePrintKey } from "./printKey";
import { api, messageOf, w } from "./shared";

export interface CreditActs {
  /** Back to its invoice, or to the list when it cannot be read. */
  onBack: () => void;
  onPrint: (c: CreditOut, logo: string | null) => void;
  onCopyText: (c: CreditOut) => void;
  onDelete: (c: CreditOut) => void;
  onClient: (name: string) => void;
}

export function CreditPage({ id, version, ...on }: CreditActs & { id: string; version: number }) {
  const [c, setC] = useState<CreditOut | null>(null), [logo, setLogo] = useState<string | null>(null), [error, setError] = useState(""), [tries, setTries] = useState(0), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null), back = useRef(on.onBack);
  back.current = on.onBack;
  useKeepFocus(box);
  useEffect(() => {
    let live = true;
    api.call("invoices.credit.get.v1", { id }).then(async (got) => {
      const image = got.from.logo ? (await api.call("invoices.logo.v1", { logo: got.from.logo })).image : null;
      if (live) { setC(got); setLogo(image); setError(""); }
    }).catch((e: unknown) => { if (!live) return; if ((e as { code?: string }).code === "not_found") back.current(); else setError(messageOf(e)); });
    return () => { live = false; };
  }, [id, version, tries]);
  // The keyboard comes along to the page that opened.
  const there = c?.id === id;
  useEffect(() => { if (there && !document.querySelector("[aria-modal=true]")) title.current?.focus({ preventScroll: true }); }, [there]);
  useShown(box, there ? id : "", true);
  const sheet = useMemo(() => c && creditSheet(c), [c]);
  usePrintKey(() => { if (c) on.onPrint(c, logo); });

  if (!c || !sheet || !there) {
    return <div class="column paper-column">{error ? <EmptyPanel kind="error" title="This credit note could not be read" body={error} action={{ label: "Try again", onClick: () => setTries((n) => n + 1) }} secondary={{ label: "Back to the invoice", onClick: on.onBack }} /> : <><Skeleton height={34} /><Skeleton height={320} /><LinkButton onClick={on.onBack}>Back to the invoice</LinkButton></>}</div>;
  }
  const pick = (run: () => void) => (): void => { setMenu(null); run(); };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape goes back, as the button at the top does
    <div ref={box} class="column paper-column" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !menu) on.onBack(); }}>
      <header class="page-head">
        <IconButton icon="left" label={`Back to ${c.invoice.number}`} onClick={on.onBack} />
        <div class="page-name"><h2 ref={title} tabIndex={-1}>{c.number}{c.client && <> <LinkButton size="inline" tone="muted" title={`Everything for ${c.client}`} onClick={() => on.onClient(c.client)}>{c.client}</LinkButton></>}</h2>
          <p><b>{`Credit note, ${w.full(minorOf(c.total, c.currency), c.currency)}`}</b><span class="muted">{` · ${shortDay(c.date, dayOf(new Date()))}`}</span></p></div>
        <IconButton icon="more" label={`More for ${c.number}`} haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 230, y: r.bottom + 4 }); }} />
      </header>
      <div class="acts"><Button kind="primary" icon="print" onClick={() => on.onPrint(c, logo)}>Print or save as PDF</Button></div>
      <p class="muted note-line">For invoice <LinkButton size="inline" onClick={on.onBack}>{c.invoice.number}</LinkButton>. Give it to the client yourself.</p>
      <PaperView sheet={sheet} logo={logo} />
      {menu && (
        <Popover label={`More for ${c.number}`} x={menu.x} y={menu.y} width={230} onClose={() => setMenu(null)}>
          <MenuItem icon="copy" onClick={pick(() => on.onCopyText(c))}>Copy as text</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" danger onClick={pick(() => on.onDelete(c))}>Delete credit note</MenuItem>
        </Popover>
      )}
    </div>
  );
}
