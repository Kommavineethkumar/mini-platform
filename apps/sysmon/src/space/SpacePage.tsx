// The disk space map, a page of its own inside Diagnostics: how much Mini takes, a map where area is size, the same as a list, and a
// way to free what Mini can build again. Folders open to the kinds inside them. Everything here is about Mini's own folders.
import { Banner, Button, EmptyPanel, Icon, LinkButton, Skeleton, useMakesRoom } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { MiniPage } from "../core/advice";
import { ago, bytes, share } from "../core/format";
import type { MetricsDisk } from "../core/types";
import type { Live } from "../live";
import { type OpenPart, PartLink } from "../part/PartLink";
import { partsOfFolder } from "../part/model";
import { TakenNote } from "../ui/Taken";
import { useLive } from "../ui/useLive";
import { type Part, freeable, grewWords, growthOf, partById, partsOf, sinceWords } from "./model";
import { Review } from "./Review";
import { tileWords, Treemap } from "./Treemap";
import { aboutPart, iconOf } from "./words";
import "./space.css";

export interface SpaceActions {
  clearCaches(kinds?: string[]): Promise<{ skippedRunning: string[] }>;
  /** Counts Mini's folders now and answers when it is done. */
  measureDisk?(): Promise<MetricsDisk>;
  openPage?(page: MiniPage): void;
}

const ALL = "All of Mini";
/** The first whole count seen here, to say what grew when the host keeps none (an older Mini). */
const firstSeen = new WeakMap<Live, MetricsDisk>();

export function SpacePage({ live, actions, openLibrary, openPart, onBack }: { live: Live; actions: SpaceActions; openLibrary?: () => void; openPart?: OpenPart; onBack: () => void }) {
  useLive(live);
  // While Mini counts for the first time after clearing, the host has no sizes: the last ones stay on screen meanwhile.
  const last = useRef<MetricsDisk | null>(null);
  const now = live.snap?.disk;
  if (now?.scannedAt && now.scannedAt >= (last.current?.scannedAt ?? 0)) last.current = now;
  const disk = last.current;
  if (disk && !disk.partial && !firstSeen.has(live)) firstSeen.set(live, disk);

  const [open, setOpen] = useState<string | null>(null), [picked, setPicked] = useState<string | null>(null), [hot, setHot] = useState<string | null>(null);
  const [review, setReview] = useState(false), [busy, setBusy] = useState(false), [said, setSaid] = useState(""), [tiny, setTiny] = useState<string[]>([]);
  const title = useRef<HTMLHeadingElement>(null), map = useRef<HTMLElement>(null), list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => { title.current?.focus({ preventScroll: true }); try { window.scrollTo(0, 0); } catch { /* no window to scroll (tests) */ } }, []);

  const parts = useMemo(() => (disk ? partsOf(disk) : []), [disk?.scannedAt, disk && freeable(disk)]);
  const folder = partById(parts, open);
  const level = folder?.inside.length ? folder : null;
  const shown = level ? level.inside : parts;
  const whole = level ? level.bytes : disk?.totalBytes ?? 0;
  const growth = disk ? growthOf(disk, firstSeen.get(live) ?? null) : null;
  const grew = (p: Part) => grewWords(growth, p);
  const free = disk ? freeable(disk) : 0;
  const told = partById(parts, picked) ?? level, about = told && aboutPart(told);
  useMakesRoom(map, about ? told?.id ?? "" : "", ":scope > .sp-about");

  // The keyboard goes where the press led: to the first tile (or row) of what opened, and back to the one it came from.
  const goes = useRef<{ in: "map" | "list"; to: string | null } | null>(null);
  useEffect(() => {
    const g = goes.current;
    goes.current = null;
    if (!g) return;
    const all = [...((g.in === "map" ? map.current : list.current)?.querySelectorAll<HTMLElement>("button[data-id]") ?? [])];
    (all.find((b) => b.dataset.id === g.to) ?? all[0] ?? title.current)?.focus({ preventScroll: g.in === "map" });
  }, [level?.id]);
  const press = (where: "map" | "list") => (p: Part) => {
    if (!p.inside.length) { const on = picked !== p.id; setPicked(on ? p.id : null); setSaid(on ? aboutPart(p)?.what ?? "" : ""); return; }
    goes.current = { in: where, to: null };
    setPicked(null); setHot(null); setOpen(p.id);
    setSaid(`${p.label}, ${bytes(p.bytes)}, ${p.inside.length} parts.`);
  };
  const up = (where: "map" | "list") => () => {
    goes.current = { in: where, to: level?.id ?? null };
    setPicked(null); setHot(null); setOpen(null);
    setSaid(ALL);
  };

  // The person waited for this count (the first one, or "Count again"): its end is said, once. The counts Mini makes by itself are not.
  const waits = useRef(!disk);
  useEffect(() => {
    if (!disk?.scannedAt || now?.scanning || !waits.current) return;
    waits.current = false;
    setSaid(`Counted. Mini uses ${bytes(disk.totalBytes)}.`);
  }, [disk?.scannedAt, now?.scanning]);
  const count = async () => {
    if (live.busy || now?.scanning) return;
    const was = disk?.scannedAt;
    setSaid("Counting again.");
    waits.current = true;
    await live.refreshDisk();
    // Mini limits how often it goes through its folders, and then answers with the sizes it has.
    if (live.error) { waits.current = false; setSaid(""); }
    else if (!live.snap?.disk.scanning && live.snap?.disk.scannedAt === was) { waits.current = false; setSaid("Mini counted a moment ago. These sizes are up to date."); }
  };
  const measure = async () => {
    if (actions.measureDisk) return actions.measureDisk();
    await live.refreshDisk();
    if (!live.snap) throw new Error("Mini could not count its folders. Try again.");
    return live.snap.disk;
  };
  const counting = live.busy || !!now?.scanning || busy;
  const taken = live.taken !== null;

  return (
    <main class="sm page sp" aria-busy={!disk || undefined}>
      <header class="page-h sp-h">
        <div>
          <Button size="sm" kind="ghost" icon="left" class="sp-back" onClick={onBack} disabled={busy}>Diagnostics</Button>
          <h1 ref={title} tabIndex={-1}>Space map</h1>
          {disk && <p class="sp-total"><b class="num">{bytes(disk.totalBytes)}</b> <span>used by Mini on this computer</span></p>}
          {disk && <p class="muted">{disk.scannedAt && live.snap ? `Counted ${ago(disk.scannedAt, live.snap.t)}` : "Counted"}{disk.partial ? ". There are very many files, so the real size is larger" : ""}. {!taken && !review && <LinkButton onClick={() => void count()} busy={counting}>{counting ? "Counting…" : "Count again"}</LinkButton>}</p>}
          {disk && parts.length > 0 && !taken && !review && free === 0 && <p class="muted">Nothing to free right now: the copies Mini could clear are gone or in use.</p>}
        </div>
        {disk && !taken && !review && free > 0 && <Button kind="primary" onClick={() => setReview(true)}>Free up {bytes(free)}…</Button>}
      </header>
      <p class={said.startsWith("Mini counted") ? "muted note" : "sr-only"} role="status">{said}</p>
      {taken ? <TakenNote live={live} openLibrary={openLibrary} />
        : live.error && !busy && <Banner tone="warn" role="alert" action={live.canRetry ? <Button size="sm" onClick={() => void live.tick()}>Try again</Button> : undefined}>{live.error}</Banner>}

      {review && disk ? (
        <Review disk={disk} measure={measure} clear={(k) => actions.clearCaches(k)} onBusy={setBusy} refused={(e) => live.refused(e)}
          onDone={(o) => { if (o.after) last.current = o.after; setOpen(null); setPicked(null); void live.tick(); }}
          onClose={() => { setReview(false); setTimeout(() => title.current?.focus({ preventScroll: true }), 0); }} />
      ) : !disk ? <FirstCount counting={!!now?.scanning || live.busy || !now} taken={taken} count={() => void live.refreshDisk()} />
        : !parts.length ? <section class="card"><EmptyPanel icon="box" title="Mini takes almost no space yet." body="Its folders show here as you use Mini." /></section>
        : <>
          <section ref={map} class="card sp-card" aria-label="Map">
            <nav class="sp-path" aria-label="Where you are">
              {level ? <><LinkButton size="inline" onClick={up("map")}>{ALL}</LinkButton><Icon name="right" size={13} /><b aria-current="page">{level.label}</b></> : <b aria-current="page">{ALL}</b>}
              <span class="num sp-path-n">{bytes(whole)}</span>
            </nav>
            <Treemap parts={shown} name={level?.label ?? ALL} level={level?.id ?? null} selected={picked} hot={hot} grew={grew} onHot={setHot} onPress={press("map")} onUp={level ? up("map") : undefined} onHidden={setTiny} />
            <p class="sp-legend note muted">
              {shown.some((p) => p.freeable > 0) && <span class="whole"><span class="sp-key" aria-hidden="true" />Can be freed now</span>}
              <span class="whole">A larger tile takes more space.</span>
              {tiny.length > 0 && <span class="whole">Too small to draw: {tiny.map((id) => partById(parts, id)?.label).filter(Boolean).join(", ")}.</span>}
            </p>
            {about && told && (
              <div class="bar-about sp-about">
                <p><b>{told.label}.</b> {about.what}</p>
                {about.help && <p class="bar-about-help">{about.help}</p>}
                {openPart && told.id === told.folder && partsOfFolder(live.snap, told.folder).length > 0 && <p class="bar-about-help">Running now: {partsOfFolder(live.snap, told.folder).map((n, i) => <>{i > 0 && ", "}<PartLink key={n} part={n} open={openPart} /></>)}</p>}
                {about.go && actions.openPage && <button type="button" class="btn sm" onClick={() => about.go && actions.openPage?.(about.go.page)}>{about.go.label}</button>}
              </div>
            )}
          </section>
          <section class="card" aria-label={level ? `Inside ${level.label}` : "All parts"}>
            <header class="card-h"><div><h2>{level ? `Inside ${level.label}` : "All parts"}</h2>{growth && <p class="muted">{sinceWords(growth, shown, live.snap?.t ?? growth.since)}</p>}</div></header>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
            <ul ref={list} class="sp-list" role="list">
              {shown.map((p) => <Row key={p.id} p={p} words={tileWords(p, shown, grew(p))} whole={whole} more={grew(p)} hot={hot === p.id} on={picked === p.id} onHot={setHot} onPress={press("list")} onUp={level ? up("list") : undefined} />)}
            </ul>
          </section>
        </>}
    </main>
  );
}

function Row({ p, words, whole, more, hot, on, onHot, onPress, onUp }: { p: Part; words: string; whole: number; more: string | null; hot: boolean; on: boolean; onHot: (id: string | null) => void; onPress: (p: Part) => void; onUp?: () => void }) {
  return (
    <li>
      <button type="button" class="sp-row" data-id={p.id} data-folder={p.folder} data-hot={hot ? "" : undefined} aria-label={words} aria-pressed={p.inside.length ? undefined : on} onClick={() => onPress(p)}
        onMouseEnter={() => onHot(p.id)} onMouseLeave={() => onHot(null)} onFocus={() => onHot(p.id)} onBlur={() => onHot(null)}
        onKeyDown={(e) => { if (e.key === "Escape" && onUp) { e.preventDefault(); e.stopPropagation(); onUp(); } }}>
        <span class="sp-sw" aria-hidden="true"><Icon name={iconOf(p)} size={14} /></span>
        <span class="sp-row-w">
          <span class="sp-row-n">{p.label}</span>
          {(p.freeable > 0 || more) && <span class="sp-row-s">{p.freeable > 0 && <span class="sp-row-f"><Icon name="check" size={12} />{bytes(p.freeable)} can be freed</span>}{more && <span class="muted num">{more}</span>}</span>}
        </span>
        <span class="sp-row-p num muted">{share(p.bytes, whole)}</span>
        <span class="sp-row-b num">{bytes(p.bytes)}</span>
        <span class="sp-row-g" aria-hidden="true">{p.inside.length > 0 && <Icon name="right" size={14} />}</span>
      </button>
    </li>
  );
}

/** Before the first count is there: grey tiles where the map will be, or, when nothing counts, a way to start. */
function FirstCount({ counting, taken, count }: { counting: boolean; taken: boolean; count: () => void }) {
  if (taken) return null;
  if (!counting) return <section class="card"><EmptyPanel icon="layers" title="Mini has not counted its folders yet." body="It takes a few seconds and changes nothing." action={{ label: "Count now", onClick: count }} /></section>;
  return (
    <section class="card sp-card" aria-label="Map">
      <p class="note" role="status">Adding up Mini's folders. The first time takes a few seconds.</p>
      <div class="sp-wait" aria-hidden="true">{["a", "b", "c", "d", "e"].map((k) => <span key={k}><Skeleton height={400} radius={8} /></span>)}</div>
    </section>
  );
}
