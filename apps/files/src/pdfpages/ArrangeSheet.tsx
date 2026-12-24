// Arrange PDF pages (Labs): every page as a real little page, in order. Pick, drag, turn and leave out, then one button.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, EmptyPanel, Field, formatShortcut, Icon, IconButton, ProgressLine, Segmented, Sheet } from "@mini/kit";
import { api, explain } from "../api";
import { MoreMenu, type MoreRow } from "../MoreMenu";
import { useSwapped } from "../motion";
import { PackMade, type PackFrom } from "../papers/PackMade";
import { Card, LeftOut, useLeftOut, usePageDrag } from "../papers/PageCard";
import { fileNameOf, nameProblem, pagesWord, type Item } from "../papers/plan";
import { noteMade } from "../story/note";
import { ChooseFile } from "../shelf/ChooseFile";
import { between, canGoIn, cutUp, filesWord, hintsFor, keepOnly, leaveOut, listed, moveTo, newName, partNames, putBack, stemOf, step, turn, unchanged, type Cut, type Deck, type Hint, type Page } from "./deck";
import { PageLook } from "./PageLook";
import { arrange, pageShape } from "./pdf/arrange";
import { PdfProblem } from "./pdf/objects";
import { newFolder, savePdf, Stopped } from "./read";
import { useTurned } from "./turned";
import { lookKey, useTable } from "./useTable";
import "../papers/papers.css";
import "./pdfpages.css";

export interface Start { folder: string; items: readonly Item[]; /** What was picked and can't go in. */ left: readonly string[] }
interface Made { path: string; pages: number; bytes: number; from: PackFrom[]; files?: number }

const STEPS_BACK = 50;

export function ArrangeSheet({ start, run, onMade, onClose, onUndo, onOpen }: {
  start: Start;
  /** One change to the files at a time. Fails in words while another is running. */
  run: <T>(work: (current: () => boolean) => Promise<T>) => Promise<T>;
  /** It is there: a PDF, or a folder of them. */
  onMade: (path: string, folder: boolean) => void;
  onClose: () => void; onUndo: () => void; onOpen: (path: string) => void;
}) {
  const [deck, setDeck] = useState<Deck>({ pages: [], out: [] });
  const [back, setBack] = useState<Deck[]>([]);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [near, setNear] = useState<string>();
  const [open, setOpen] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [quiet, setQuiet] = useState<ReadonlySet<string>>(new Set());
  const [cut, setCut] = useState<Cut>();
  const [marks, setMarks] = useState<ReadonlySet<string>>(new Set());
  const [typed, setTyped] = useState<string>();
  const [names, setNames] = useState<string[]>([]);
  const [saving, setSaving] = useState<{ share: number; at?: number; of?: number; stopping?: boolean }>();
  const [leaving, setLeaving] = useState(false);
  const [trouble, setTrouble] = useState("");
  const [said, setSaid] = useState("");
  const [made, setMade] = useState<Made>();
  const list = useRef<HTMLUListElement>(null), question = useRef<HTMLDivElement>(null), live = useRef(true), stop = useRef(false), anchor = useRef<string>(), focusOn = useRef<string>(), inHand = useRef(false);
  const table = useTable(start.items, deck, (pages) => { setDeck((was) => ({ ...was, pages: [...was.pages, ...pages] })); setBack((all) => all.map((d) => ({ ...d, pages: [...d.pages, ...pages] }))); }, list);
  const lookOf = useTurned(deck.pages, table.looks), { sources, opening } = table, { pages } = deck;

  useEffect(() => {
    live.current = true;
    void api.list(start.folder, true).then((all) => { if (live.current) setNames(all.entries.map((e) => e.name)); }, () => {});
    return () => { live.current = false; stop.current = true; };
  }, [start.folder]);

  const still = !!saving, chosen = pages.filter((p) => picked.has(p.id)), sourceOf = (page: Page) => sources.find((s) => s.id === page.source);
  const seen = useMemo(() => new Map([...pages, ...deck.out].flatMap((p) => { const s = table.seen.get(lookKey(p)); return s ? [[p.id, s] as const] : []; })), [deck, table.seen]);
  // Said once all of them were looked at, so the line does not change under the hand.
  const whole = !opening && pages.length > 0 && pages.every((p) => seen.has(p.id));
  const hints = useMemo(() => (whole && !cut ? hintsFor(deck, sources, seen) : []).filter((h) => !quiet.has(h.key)), [whole, cut, deck, sources, seen, quiet]), [hint] = hints, about = new Set(hint?.ids);

  // The question takes the place of the buttons under the pages: the keyboard goes to it, which also reads it out.
  useEffect(() => { if (leaving) question.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); }, [leaving]);

  // ---- changes ----
  const act = (next: Deck, words: string) => { setTrouble(""); setLeaving(false); setBack((all) => [...all, deck].slice(-STEPS_BACK)); setDeck(next); setSaid(words); };
  const undo = () => { const last = back.at(-1); if (!last) return; setDeck(last); setBack(back.slice(0, -1)); setPicked(new Set()); setSaid("Undone"); };
  const letGo = () => { setPicked(new Set()); anchor.current = undefined; };
  const together = (id: string): ReadonlySet<string> => (picked.has(id) ? new Set(chosen.map((p) => p.id)) : new Set([id]));
  const cardOf = (id: string | undefined) => [...(list.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? [])].find((el) => el.dataset.flipKey === id);
  const focusCard = (id: string | undefined) => cardOf(id)?.querySelector<HTMLElement>("button")?.focus();
  // A card that changes place is taken out of the page and put back, which drops the focus.
  useLayoutEffect(() => { if (focusOn.current !== undefined) { focusCard(focusOn.current); focusOn.current = undefined; } }, [deck, open]);
  const out = (ids: ReadonlySet<string>) => {
    const last = Math.max(...pages.map((p, i) => (ids.has(p.id) ? i : -1))), next = pages.slice(last + 1).find((p) => !ids.has(p.id)) ?? pages.filter((p) => !ids.has(p.id)).at(-1);
    act(leaveOut(deck, ids), `Left out. ${pagesWord(pages.length - ids.size)} left`);
    letGo();
    focusOn.current = next?.id; setNear(next?.id);
    return next;
  };
  const turnThem = (ids: ReadonlySet<string>) => act(turn(deck, ids), ids.size === 1 ? "Turned" : `${ids.size} pages turned`);
  const drag = usePageDrag(list, still || cut ? [] : pages.map((p) => p.id), (id, to) => {
    const over = pages[to], next = over && moveTo(pages, together(id), id, over.id);
    if (!next || next.every((p, i) => p === pages[i])) return;
    // One drag is one step back, however many places it passes.
    if (inHand.current) setDeck({ ...deck, pages: next }); else act({ ...deck, pages: next }, "");
    inHand.current = true;
  });
  const held = drag.held, outShown = cut ? [] : deck.out.slice(0, 60), leftOut = useLeftOut(outShown.map((page) => page.id));
  // What stands over the pages: their files, what to do with the picked ones, or where to cut.
  useSwapped(list, cut ? "cut" : chosen.length ? "picked" : "files", ".pdfp-bar");
  useEffect(() => { if (held) return; if (inHand.current) setSaid("Moved"); inHand.current = false; }, [held]);
  const move = (id: string, by: 1 | -1) => {
    const ids = together(id), next = step(pages, ids, by);
    if (next.every((p, i) => p === pages[i])) return;
    act({ ...deck, pages: next }, `Now page ${next.findIndex((p) => p.id === id) + 1} of ${pages.length}`);
    focusOn.current = id;
  };
  const press = (id: string) => (e: MouseEvent) => {
    if (drag.justDropped()) return;
    setNear(id);
    if (cut) { if (cut === "marks" && id !== pages[0]?.id) setMarks((was) => { const now = new Set(was); if (!now.delete(id)) now.add(id); return now; }); return; }
    if (e.shiftKey && anchor.current) { setPicked(new Set([...picked, ...between(pages, anchor.current, id)])); return; }
    anchor.current = id;
    const now = new Set(picked);
    if (!now.delete(id)) now.add(id);
    setPicked(now);
  };
  const take = (hint: Hint) => { act(hint.apply(deck), hint.done); letGo(); };

  // ---- keys ----
  const keys = (e: KeyboardEvent) => {
    if (still || e.defaultPrevented || e.altKey || !(e.target instanceof Element) || !e.target.closest(".papers-page")) return;
    if (e.shiftKey || e.ctrlKey || e.metaKey) return;
    const at = pages.findIndex((p) => p.id === near), cards = [...(list.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? [])], top = cards[0]?.offsetTop, across = Math.max(1, cards.filter((el) => el.offsetTop === top).length);
    const by = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -across, ArrowDown: across, Home: -at, End: pages.length - 1 - at } as Record<string, number>)[e.key], to = by === undefined ? undefined : pages[at + by];
    if (!to) return;
    e.preventDefault();
    setNear(to.id);
    focusCard(to.id);
  };
  const latest = useRef({ undo, letGo, all: () => {}, some: false });
  latest.current = { undo, letGo, all: () => { if (!cut) setPicked(new Set(pages.map((p) => p.id))); }, some: picked.size > 0 && !open && !adding };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target instanceof Element ? e.target : null, writing = !!el?.closest("input, textarea");
      if (!list.current?.isConnected || el?.closest(".mini-menu") || document.querySelector(".mini-menu")) return;
      const mod = e.metaKey || e.ctrlKey, letter = e.key.toLowerCase();
      // Letting go of the picked pages comes before closing the sheet.
      if (e.key === "Escape" && latest.current.some && !writing) { e.preventDefault(); e.stopImmediatePropagation(); latest.current.letGo(); }
      else if (mod && !e.shiftKey && !e.altKey && letter === "z" && !writing) { e.preventDefault(); e.stopImmediatePropagation(); latest.current.undo(); }
      else if (mod && !e.shiftKey && !e.altKey && letter === "a" && !writing) { e.preventDefault(); e.stopImmediatePropagation(); latest.current.all(); }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  // ---- the new file ----
  const offered = useMemo(() => newName(deck, sources, start.folder, names), [deck, sources, start.folder, names]);
  const empties = new Set(pages.filter((p) => seen.get(p.id)?.empty).map((p) => p.id)), betweenEmpty = cutUp(pages, "empty", marks, empties).length > 1;
  const parts = cut ? cutUp(pages, cut, marks, empties) : [], splitStem = sources.length === 1 ? stemOf(sources[0]?.name ?? "") : offered;
  const name = typed ?? (cut ? splitStem : offered), wrong = typed === undefined ? undefined : nameProblem(typed)?.replace("the PDF", cut ? "the folder" : "the PDF"), same = !cut && unchanged(deck, sources);
  const save = async () => {
    if (still || opening || !pages.length || same || nameProblem(name) || (cut && parts.length < 2)) return;
    setTrouble(""); setSaid(""); setLeaving(false); stop.current = false;
    setSaving({ share: 0 });
    const go = () => live.current && !stop.current, used = cut ? parts.flat() : pages;
    // Where the pages lie now, so they can come together from there.
    const from: PackFrom[] = used.slice(0, 12).map((page) => { const box = cardOf(page.id)?.querySelector("img")?.getBoundingClientRect(); return { url: lookOf(page)?.url ?? "", ...(box ? { x: box.x, y: box.y, w: box.width, h: box.height } : { x: 0, y: 0, w: 0, h: 0 }) }; }).filter((one) => one.url);
    const filesOf = (these: readonly Page[]) => sources.filter((s) => these.some((p) => p.source === s.id)).map((s) => s.path);
    const write = (these: readonly Page[], title: string) => arrange(these.map((p) => { const one = table.opened.get(p.source); if (!one) throw new Stopped(); return { file: one.file, page: p.at, turn: p.turn }; }), title);
    try {
      const done = await run(async (current): Promise<Made> => {
        const on = () => go() && current();
        if (!cut) {
          const file = fileNameOf(name), { pieces } = write(pages, file.replace(/\.pdf$/i, ""));
          const path = await savePdf(start.folder, file, pieces, pages.length, on, (share) => { if (live.current) setSaving((was) => was && { ...was, share }); });
          void noteMade("pages", [{ path, of: filesOf(pages) }]);
          return { path, pages: pages.length, bytes: pieces.length, from };
        }
        const stem = name.trim(), called = partNames(parts, pages, stem), folder = await newFolder(start.folder, stem);
        const split: { path: string; of: string[] }[] = [];
        let bytes = 0;
        try {
          for (const [i, part] of parts.entries()) {
            if (live.current) setSaving((was) => was && { ...was, share: i / parts.length, at: i + 1, of: parts.length });
            const { pieces } = write(part, called[i].replace(/\.pdf$/i, ""));
            split.push({ path: await savePdf(folder, called[i], pieces, part.length, on, () => {}), of: filesOf(part) });
            bytes += pieces.length;
          }
        } catch (e) {
          // Half of them would look like all of them: what was made goes to Trash with its folder.
          await api.trashItem(folder).catch(() => {});
          throw e;
        }
        void noteMade("pages", split);
        return { path: folder, pages: used.length, bytes, from, files: parts.length };
      });
      onMade(done.path, !!done.files);
      if (live.current) setMade(done);
    } catch (e) {
      if (!live.current) return;
      if (e instanceof Stopped) setSaid("Stopped. Nothing was saved."); else setTrouble(e instanceof PdfProblem || e instanceof Error ? e.message : explain(e));
    } finally { if (live.current) setSaving(undefined); }
  };
  const halt = () => { stop.current = true; setSaving((was) => was && { ...was, stopping: true }); };

  const close = () => { if (still) halt(); else if (leaving) setLeaving(false); else if (back.length) setLeaving(true); else onClose(); };

  if (made) return <PackMade {...made} folder={start.folder} title={made.files ? "Your PDFs are ready" : "Your PDF is ready"} still={sources.length === 1 ? "The file it came from is as it was." : "The files it came from are as they were."} done={made.files ? "Close" : "Show it"}
    {...(made.files ? { about: `${filesWord(made.files)}, ${pagesWord(made.pages)}`, onShow: () => onOpen(made.path) } : { onOpen: () => onOpen(made.path) })} onClose={onClose} onUndo={onUndo} />;

  const looking = pages.find((p) => p.id === open);
  if (looking) {
    const at = pages.indexOf(looking);
    return <PageLook key="look" page={looking} at={at} total={pages.length} name={sourceOf(looking)?.name ?? ""} small={lookOf(looking)} opened={table.opened.get(looking.source)}
      onGo={(by) => setOpen(pages[at + by]?.id)} onTurn={() => turnThem(new Set([looking.id]))} onOut={() => setOpen(out(new Set([looking.id]))?.id)} onDone={() => { focusOn.current = looking.id; setNear(looking.id); setOpen(undefined); }} />;
  }

  // ---- what to know before saving ----
  const known = sources.filter((s) => pages.some((p) => p.source === s.id)).map((s) => ({ name: stemOf(s.name), facts: table.opened.get(s.id)?.facts })), those = (is: (f: NonNullable<(typeof known)[number]["facts"]>) => boolean) => known.filter((k) => k.facts && is(k.facts)).map((k) => `“${k.name}”`);
  const signed = those((f) => f.signed), sums = those((f) => f.sums), lost = those((f) => f.lost > 0);
  const notes = [
    ...(signed.length ? [`${listed(signed)} ${signed.length === 1 ? "is" : "are"} signed digitally. The new file shows the signature but no longer proves it.`] : []),
    ...(sums.length ? [`The form in ${listed(sums)} no longer adds up by itself in the new file. What is filled in stays.`] : []),
    ...(lost.length ? [`${listed(lost)} ${lost.length === 1 ? "has" : "have"} damaged pages that can't be shown. They are not here.`] : []),
  ];
  const cantGo = [...table.notIn.map((n) => `“${n.name}” is not here. ${n.why}`), ...(start.left.length ? [`${start.left.length === 1 ? `“${start.left[0]}” is` : `${start.left.length} other items are`} not here. Only PDFs and pictures can go in.`] : [])];

  if (!pages.length && !deck.out.length && !opening) return <Sheet title="Arrange pages" width={760} scrim onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
    <EmptyPanel kind="error" icon={table.notIn[0]?.why.startsWith("It is locked") ? "lock" : "warn"} title={table.notIn.length > 1 ? "None of these files could be opened" : `“${table.notIn[0]?.name ?? start.items[0]?.name}” could not be opened`} body={table.notIn.length > 1 ? table.notIn.map((n) => `${n.name}: ${n.why}`).join(" ") : table.notIn[0]?.why} />
  </Sheet>;

  const several = sources.length > 1, starts = new Map(parts.map((part, i) => [part[0].id, i + 1]));
  const more: MoreRow[][] = [[
    { key: "all", label: "Pick all pages", icon: "check", shortcut: formatShortcut("Mod+A"), onSelect: () => latest.current.all() },
    { key: "turn", label: "Turn all pages", icon: "rotate-right", onSelect: () => turnThem(new Set(pages.map((p) => p.id))) },
    ...(back.length ? [{ key: "undo", label: "Undo last change", icon: "history", shortcut: formatShortcut("Mod+Z"), onSelect: undo }] : []),
  ], pages.length > 1 ? [{ key: "split", label: "Split into separate files…", icon: "split", onSelect: () => { letGo(); setTyped(undefined); setMarks(new Set(pages.filter((p, i) => i && p.source !== pages[i - 1].source).map((p) => p.id))); setCut("each"); } }] : []];

  const bar = cut ? <div class="pdfp-bar" key="cut">
    <Segmented kind="choice" label="Where a new file starts" items={[{ value: "each", label: "Every page" }, { value: "marks", label: "Where I choose" }, ...(betweenEmpty ? [{ value: "empty" as const, label: "After an empty page" }] : [])]} value={cut} onChange={setCut} />
    <span class="pdfp-grow" /><Button size="sm" onClick={() => { setCut(undefined); setTyped(undefined); }}>Back to one file</Button>
  </div> : chosen.length ? <fieldset class="pdfp-bar" key="picked" aria-label="Picked pages">
    <strong class="num">{chosen.length} picked</strong>
    <Button size="sm" icon="rotate-right" disabled={still} onClick={() => turnThem(together(chosen[0].id))}>Turn</Button>
    <Button size="sm" disabled={still} onClick={() => out(together(chosen[0].id))}>Leave out</Button>
    {chosen.length < pages.length && <Button size="sm" disabled={still} onClick={() => { act(keepOnly(deck, picked), `${pagesWord(chosen.length)} kept`); letGo(); focusOn.current = chosen[0].id; setNear(chosen[0].id); }}>{chosen.length === 1 ? "Keep only this" : "Keep only these"}</Button>}
    <span class="pdfp-grow" /><IconButton icon="x" label="Let go of picked pages" onClick={letGo} />
  </fieldset> : <div class="pdfp-bar" key="files">
    <ul class="pdfp-files" aria-label="Files">{sources.map((s) => { const own = pages.filter((p) => p.source === s.id); return <li key={s.id}><button type="button" class="pdfp-file" disabled={still || !own.length} title={`Pick the pages of ${s.name}`} onClick={() => { setPicked(new Set(own.map((p) => p.id))); anchor.current = own[0]?.id; }}>
      <i data-peer-hue={several ? s.hue : undefined} /><span>{stemOf(s.name)}</span><small class="num">{own.length}</small></button></li>; })}</ul>
    <Button size="sm" icon="plus" disabled={still} haspopup="dialog" onClick={() => setAdding(true)}>Add</Button>
    <MoreMenu label="More" menuLabel="Pages" groups={more} />
  </div>;

  const footer = saving ? <div class="papers-making">
    <span>{saving.stopping ? "Stopping…" : saving.of ? `Saving ${saving.at} of ${saving.of}…` : "Saving…"}</span>
    <Button disabled={saving.stopping} onClick={halt}>Stop</Button>
    <ProgressLine value={saving.share} label="Saving" color="var(--ink2)" />
  </div> : leaving ? <div ref={question} class="pdfp-leave" role="alertdialog" aria-label="Close without saving?">
    <span>Close without saving? The files stay as they were.</span>
    <Button kind="primary" onClick={() => setLeaving(false)}>Keep arranging</Button>
    <Button onClick={onClose}>Close</Button>
  </div> : <div class="papers-foot">
    <Field label={cut ? "Name of the folder" : "Name"} value={name} onInput={setTyped} onEnter={() => void save()} error={wrong} trailing={cut ? undefined : <span class="papers-ending" aria-hidden="true">.pdf</span>} />
    <Button kind="primary" disabled={!!opening || !pages.length || same || !!wrong || (!!cut && parts.length < 2)} onClick={() => void save()}>{cut ? `Save ${filesWord(parts.length)}` : sources.length > 1 ? `Save as one PDF, ${pagesWord(pages.length)}` : `Save a new PDF, ${pagesWord(pages.length)}`}</Button>
  </div>;

  return <><Sheet title={cut ? "Split into separate files" : "Arrange pages"} sub={cut ? "Each new PDF goes into one new folder. Your files stay as they are." : "Nothing leaves this device, and your files stay as they are."} width={760} scrim onClose={close} footer={footer}>
    <span class="sr-only" role="status">{said || (opening ? `Opening ${opening.name}` : saving ? "Saving" : "")}</span>
    {trouble && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setTrouble("")}>{trouble}</Banner>}
    {!trouble && cantGo.length > 0 && !quiet.has("not in") && <Banner tone="warn" dismissLabel="Dismiss message" onDismiss={() => setQuiet(new Set([...quiet, "not in"]))}>{cantGo.slice(0, 3).join(" ")}{cantGo.length > 3 && ` And ${cantGo.length - 3} more.`}</Banner>}
    {bar}
    {opening && <div class="pdfp-opening"><span>{`Opening ${opening.name}${opening.left > 1 ? `, ${opening.left - 1} more after it` : ""}…`}</span><ProgressLine value={opening.share || undefined} label={`Opening ${opening.name}`} color="var(--ink2)" /></div>}
    {hint && !still && <div class="pdfp-hint" key={hint.key} role="note"><Icon name="info" size={14} /><span>{hint.words}{hints.length > 1 && <small>{` ${hints.length - 1} more after this.`}</small>}</span>
      <Button size="sm" onClick={() => take(hint)}>{hint.act}</Button><IconButton icon="x" size={14} label="No, leave it so" onClick={() => setQuiet(new Set([...quiet, hint.key]))} /></div>}
    {!pages.length && !opening && <EmptyPanel size="compact" icon="doc" title="No pages left" body="Press a page below to put it back." />}
    <ul ref={list} class="papers-pages pdfp-pages" aria-label="Pages, in order" data-cut={cut} data-moving={held ? "" : undefined} onKeyDown={keys} {...drag.on}>
      {pages.map((page, i) => {
        const source = sourceOf(page), look = lookOf(page), shape = look ?? shapeOf(table.opened.get(page.source), page), first = several && page.source !== pages[i - 1]?.source, on = picked.has(page.id), file = starts.get(page.id), gone = cut === "empty" && empties.has(page.id);
        return <Card key={page.id} id={page.id} title={source?.name ?? ""} look={look} still={still || !!cut} disabled={still} held={held === page.id} onPress={press(page.id)} onEnter={cut ? undefined : () => setOpen(page.id)} onOut={() => { if (!cut) out(together(page.id)); }} onMove={(by) => { if (!cut) move(page.id, by); }}
          label={`Page ${i + 1} of ${pages.length}${several ? `, from ${stemOf(source?.name ?? "")}` : ""}${file && cut !== "each" ? `, starts file ${file}` : ""}`}
          blank={<i class="mini-skel" style={{ aspectRatio: `${shape.w} / ${shape.h}` }} />}
          facts={{ "data-on": on ? "" : undefined, "data-about": about.has(page.id) ? "" : undefined, "data-starts": file && file > 1 ? "" : undefined, "data-gone": gone ? "" : undefined }}
          button={{ tabIndex: (near && pages.some((p) => p.id === near) ? near === page.id : i === 0) ? 0 : -1, "aria-pressed": cut ? (cut === "marks" ? !!file : undefined) : on, onDblClick: cut ? undefined : () => { setPicked(new Set()); setOpen(page.id); }, onFocus: () => setNear(page.id) }}
          corner={held === page.id && on && chosen.length > 1 ? <span class="pdfp-count num">{chosen.length}</span> : cut ? undefined : <span class="pdfp-tick" aria-hidden="true"><Icon name="check" size={12} /></span>}
          under={<>
            <span class="papers-number num">{i + 1}</span>
            {several && <i class="pdfp-mark" data-peer-hue={source?.hue} />}
            <span class="papers-note">{gone ? "Empty, left out" : cut ? file ? `File ${file}` : "" : first ? stemOf(source?.name ?? "") : ""}</span>
            {!still && !cut && <span class="pdfp-tools"><IconButton icon="eye" size={14} label={`Look at page ${i + 1}`} onClick={() => setOpen(page.id)} /><IconButton icon="rotate-right" size={14} label={`Turn page ${i + 1}`} onClick={() => turnThem(new Set([page.id]))} /><IconButton icon="x" size={14} label={`Leave page ${i + 1} out`} onClick={() => out(new Set([page.id]))} /></span>}
          </>} />;
      })}
    </ul>
    {pages.length > 0 && <p class="papers-hint">{cut === "marks" ? "Press each page a new file should start with." : cut ? "" : `Press a page to pick it, or twice to read it.${pages.length > 1 ? " Drag pages to change their order." : ""}`}</p>}
    {notes.length > 0 && <ul class="pdfp-notes">{notes.map((note) => <li key={note}><Icon name="info" size={13} /><span>{note}</span></li>)}</ul>}
    <LeftOut motion={leftOut} label="Left out" title="Left out" says="Press a page to put it back." some={outShown.length > 0}>
      {outShown.map((page) => { const look = table.looks.get(lookKey(page)), of = sourceOf(page); return <li key={page.id} data-flip-key={page.id}><button type="button" class="papers-add" disabled={still} title={of?.name} aria-label={`Put page ${page.at + 1} of ${stemOf(of?.name ?? "")} back`} onClick={() => { act(putBack(deck, page.id), "Put back"); focusOn.current = page.id; setNear(page.id); }}>
        {look ? <img src={look.url} alt="" draggable={false} /> : <Icon name="doc" size={18} />}<span><Icon name="plus" size={12} /></span></button></li>; })}
    </LeftOut>
    {deck.out.length > 60 && !cut && <p class="papers-hint">{`And ${deck.out.length - 60} more. Undo brings them back.`}</p>}
  </Sheet>
  {adding && <ChooseFile title="Add a PDF or a picture" sub="Its pages go to the end. The file stays as it is." start={start.folder} only={canGoIn} onClose={() => setAdding(false)} onPick={(path) => { setAdding(false); table.add([{ path, name: path.slice(path.lastIndexOf("/") + 1), kind: "file", size: 0 }]); }} />}</>;
}

/** How a page that is not drawn yet is shaped. */
function shapeOf(opened: Parameters<typeof PageLook>[0]["opened"], page: Page): { w: number; h: number } {
  if (!opened) return { w: 210, h: 297 };
  const { w, h } = pageShape(opened.file, page.at);
  return page.turn % 180 ? { w: h, h: w } : { w, h };
}
