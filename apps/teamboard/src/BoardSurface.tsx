// One surface on the Team board (labs `surface`; src/surface.ts, CONTRACT § 5): a card on the personal board can be the same
// object as a note in Notes and a sticky on a Canvas board. The shell keeps the link on this device and sends `surface.state`;
// the board takes a note the person puts here (`surface.take`, after they pick its column), follows the object's text into the
// card and sends its own edits back. With the lab off the shell sends nothing (or `{ on: false }`) and none of this shows.
// An organisation's board takes part only to refuse, in words: a linked card would carry a note's words to the team.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, Icon, VersionsPrompt } from "@mini/kit";
import { SURFACE_MISSING_MS, VERSIONS_LINE, VERSIONS_PRESS, VERSIONS_SUB, afterLong, afterSteps, alsoOnLine, longLine, surfaceHeard, surfaceLong, surfaceMissing, surfaceOf, surfaceSteps, surfaceTargets, surfaceVersions, type SurfaceState, type SurfaceStep, type SurfaceTakeAnswer, type SurfaceView } from "@mini/types/oneSurface";
import { explain } from "./core";
import type { BoardData, Task } from "./core";
import type { BoardApi } from "./portal";
import {
  BOARD_APP, BOARD_WHERE, NOTES_APP, PICK_WAIT_MS, TOO_LONG_CARD, TOO_LONG_HERE, asCard, cardOfText, cardShows, cardText, deleteWords, deletedWords, openLabel, puttingWords, separateWords,
  surfaceRefusal, tooLong,
} from "./surface";

const surfaceApi = (): typeof mini.surface | undefined => { try { return (mini as { surface?: typeof mini.surface }).surface; } catch { return undefined; } };

export interface BoardSurfaceDeps {
  /** The board's own key on this device (`personal:board:<workspace>`); the scope a linked card lives in. */
  scope: string;
  /** Only the personal board takes part. */
  personal: boolean;
  data: BoardData | null;
  setData: (fn: (d: BoardData | null) => BoardData | null) => void;
  /** The personal board, writing as One surface (src/surface.ts SURFACE_WRITER); null on an organisation's board. */
  linkApi: BoardApi | null;
  /** The card whose sheet is open: it is left alone until the sheet closes. */
  openId: string | null;
  say: (text: string) => void;
}

export interface BoardSurface {
  on: boolean;
  /** The object a card belongs to, if any. */
  linkOf: (taskId: string) => SurfaceView | undefined;
  /** "Also on: Notes, Launch canvas" for a card, or "". */
  alsoOn: (taskId: string) => string;
  /** The strip for an open card: where else it lives, open buttons, "Put in Notes" and "Make a separate copy". */
  strip: (taskId: string) => ComponentChildren;
  /** What the delete dialog adds for a linked card, or "". */
  deleteNote: (taskId: string) => string;
  /** A card was deleted here: it leaves the object (nothing elsewhere is touched) and the toast says what stays. */
  deleted: (taskId: string) => string;
  /** The column question, while one is open. */
  picker: ComponentChildren;
}

interface Pick { id: string; title: string; column: string; done: (column: string | null) => void }

export function useBoardSurface(d: BoardSurfaceDeps): BoardSurface {
  const [surf, setSurf] = useState<SurfaceState>({ on: false, objects: [] });
  const surfRef = useRef(surf); surfRef.current = surf;
  /** Per object, the text last agreed on (as a card shows it); per card, text being written into it now; cards seen (to tell a delete). */
  const sync = useRef({ base: new Map<string, string>(), applying: new Map<string, string>(), present: new Set<string>(), scope: "" });
  const live = useRef(d); live.current = d;
  const [pick, showPick] = useState<Pick | null>(null);
  const pickRef = useRef<Pick | null>(null);
  const setPick = (next: Pick | null) => {
    pickRef.current = next;
    showPick(next);
  };

  const refusal = (): string | null => {
    const c = live.current;
    return surfaceRefusal({ personal: c.personal && !!c.linkApi, loaded: !!c.data, canWrite: !!c.data?.can.write });
  };

  /** Ask the person which column the card goes in; null when they say no or do not answer in time. */
  const askColumn = (id: string, title: string, first: string): Promise<string | null> => new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => done(null), PICK_WAIT_MS);
    const done = (column: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      setPick(null);
      resolve(column);
    };
    setPick({ id, title, column: first, done });
  });

  useEffect(() => {
    const sf = surfaceApi();
    if (!sf) return;
    const offState = sf.onState((st) => setSurf((cur) => surfaceHeard(cur, st)));
    const offTake = sf.onTake(async ({ id, text }): Promise<SurfaceTakeAnswer> => {
      // A board that is still loading gets a moment; anything else that stands in the way is said, never worked around.
      for (let i = 0; i < 20 && !live.current.data && live.current.personal; i++) await new Promise((res) => setTimeout(res, 250));
      const no = refusal();
      if (no) return { refused: no };
      if (pickRef.current) return { refused: "The board is already asking about another note. Try again in a moment." };
      const card = cardOfText(text);
      const columns = live.current.data?.board.columns ?? [];
      const column = await askColumn(id, card.title, columns[0]?.id ?? "todo");
      if (!column) return { refused: "No column was picked, so nothing was put on the board." };
      const again = refusal();
      const api = live.current.linkApi;
      if (again || !api) return { refused: again ?? "The board is not open." };
      let t: Task;
      try { t = await api.createTask({ title: card.title, notes: card.notes, column }); }
      catch (e) { return { refused: explain(e).slice(0, 60) }; }
      const s = sync.current;
      s.base.set(id, asCard(text)); s.present.add(t.id);
      live.current.setData((cur) => (cur ? { ...cur, tasks: [...cur.tasks.filter((x) => x.id !== t.id), t] } : cur));
      live.current.say(`${t.title} is on the board as a card. Edit it here or in its other places: it is one note.`);
      return { place: { scope: live.current.scope, item: t.id, where: BOARD_WHERE, params: { taskId: t.id } } };
    });
    return () => { offState(); offTake(); pickRef.current?.done(null); };
  }, []);

  // Ready for linked cards once the board is known (and again for another board). An organisation's board says hello too, so
  // a note put on it is refused in words rather than left waiting.
  useEffect(() => { surfaceApi()?.hello(); }, [d.scope]);

  // Follow the object: a newer text from Notes or a canvas goes into the card; an edit here goes back; a linked card deleted
  // elsewhere (by an agent's action, say) leaves the object. The card whose sheet is open is left alone until it closes.
  useEffect(() => {
    const sf = surfaceApi(), s = sync.current;
    if (s.scope !== d.scope) { s.present.clear(); s.scope = d.scope; }
    if (!sf || !surf.on || !d.personal || !d.data || !d.linkApi) return;
    const key = d.scope;
    const tasks = new Map(d.data.tasks.map((t) => [t.id, t]));
    const gone: SurfaceView[] = [];
    for (const o of surf.objects) for (const h of o.here) {
      if (h.scope !== key) continue;
      const t = tasks.get(h.item);
      if (!t) { if (s.present.has(h.item)) { s.present.delete(h.item); gone.push(o); } continue; }
      s.present.add(h.item);
      // What this card last showed, as the shell kept it: a change made to it is known from one it has not followed yet.
      if (h.base !== undefined && !s.base.has(o.id)) s.base.set(o.id, asCard(h.base));
      if (cardShows(o.text, t)) s.base.set(o.id, asCard(o.text));
    }
    for (const o of gone) sf.unlink(o.id, "deleted");
    if (gone.length) {
      const where = [...new Set(gone.flatMap((o) => o.elsewhere.map((e) => e.where)))];
      d.say(`A linked card left this board. ${deletedWords(where)}`);
      setSurf((cur) => ({ ...cur, objects: cur.objects.filter((o) => !gone.includes(o)) }));
      return;
    }
    if (!d.data.can.write) return;
    const objectText = new Map(surf.objects.flatMap((o) => o.here.filter((h) => h.scope === key).map((h) => [h.item, o.text] as const)));
    const textOf = (id: string) => { const t = tasks.get(id); return t ? cardText(objectText.get(id), t) : undefined; };
    // A card that grew past what an object carries (or fits again): the other places are told, so they can say why they are behind.
    const told = surfaceLong(surf.objects, key, textOf);
    for (const t of told) sf.long(t.id, t.long);
    const steps = surfaceSteps(surf.objects, key, textOf, {
      base: s.base, applying: s.applying, reads: asCard, hold: (id) => id === d.openId || s.applying.has(id),
    });
    if (!steps.length && !told.length) return;
    for (const st of steps) {
      if (st.kind === "push") { s.base.set(st.id, st.text); sf.edit(st.id, st.text); continue; }
      if (st.kind === "seen") { s.base.set(st.id, asCard(objectText.get(st.item) ?? "")); sf.seen(st.id, st.rev); continue; }
      s.applying.set(st.item, st.text);
      void follow(st);
    }
    // A card has not seen an incoming revision until its local write succeeds.
    setSurf((cur) => afterLong(afterSteps(cur, steps.filter((st) => st.kind !== "apply")), told));
  }, [surf, d.data, d.openId, d.scope, d.personal, d.linkApi]);

  // A linked card that was already gone when this board was read (an agent deleted it while no board was open): its link ends
  // too, so nothing keeps saying "Also on: Personal board". The wait lets a card another window has just made arrive first.
  useEffect(() => {
    if (!surf.on || !d.personal || !d.data) return;
    const key = d.scope;
    if (!surfaceMissing(surf.objects, key, (id) => !!d.data?.tasks.some((t) => t.id === id)).length) return;
    const timer = setTimeout(() => {
      const now = live.current;
      if (now.scope !== key || !now.data) return;
      const gone = surfaceMissing(surfRef.current.objects, key, (id) => !!now.data?.tasks.some((t) => t.id === id));
      for (const o of gone) { surfaceApi()?.unlink(o.id, "deleted"); forget(o.id); }
    }, SURFACE_MISSING_MS);
    return () => clearTimeout(timer);
  }, [surf, d.data, d.scope, d.personal]);

  async function follow(st: Extract<SurfaceStep, { kind: "apply" }>) {
    const s = sync.current, api = live.current.linkApi;
    try {
      if (!api) return;
      const t = await api.updateTask(st.item, cardOfText(st.text));
      if (live.current.linkApi !== api) return;
      s.base.set(st.id, asCard(st.text));
      setSurf((cur) => cur.objects.some((o) => o.id === st.id && o.rev === st.rev) ? afterSteps(cur, [st]) : cur);
      live.current.setData((cur) => (cur ? { ...cur, tasks: cur.tasks.map((x) => (x.id === t.id ? t : x)) } : cur));
      surfaceApi()?.seen(st.id, st.rev);
      live.current.say(`${t.title} changed elsewhere, and on this board too.`);
    } catch (e) { live.current.say(explain(e)); }
    finally { if (s.applying.get(st.item) === st.text) s.applying.delete(st.item); }
  }

  const on = surf.on && d.personal;
  const linkOf = (taskId: string) => (on ? surfaceOf(surf, d.scope, taskId) : undefined);
  const forget = (id: string) => setSurf((cur) => ({ ...cur, objects: cur.objects.filter((o) => o.id !== id) }));
  // "Put in Notes": this card becomes a note on this device too, the same object, not a copy (the shell asks Notes to take it,
  // opening Notes beside when it is not open). Only from the personal board, which is kept on this device.
  const putInNotes = (taskId: string) => {
    const sf = surfaceApi(), c = live.current;
    const t = c.data?.tasks.find((x) => x.id === taskId);
    if (!sf || !t) return;
    const no = refusal();
    if (no) { c.say(no); mini.ui.toast(no); return; }
    if (tooLong(t)) { c.say(TOO_LONG_CARD); mini.ui.toast(TOO_LONG_CARD); return; }
    const link = linkOf(taskId);
    if (sf.put({ scope: c.scope, item: t.id, where: BOARD_WHERE, params: { taskId: t.id } }, cardText(link?.text, t), NOTES_APP)) c.say(puttingWords);
  };
  const putButtons = (taskId: string, link: SurfaceView | undefined) =>
    d.data?.can.write && !link?.pending && !refusal()
      ? surfaceTargets(BOARD_APP, link, [NOTES_APP]).filter((t) => !t.where && !t.pending).map((t) => (
          <Button key={t.app} size="sm" kind="ghost" icon="note" onClick={() => putInNotes(taskId)} title="The same card as a note in Notes on this device, not a copy: edit it in either place">{t.put}</Button>
        ))
      : null;
  const separate = (link: SurfaceView) => {
    if (!surfaceApi()?.unlink(link.id, "copy")) return;
    const words = separateWords(link.elsewhere.map((e) => e.where));
    forget(link.id);
    mini.ui.toast(words); d.say(words);
  };

  const picker = pick && (
    <Dialog title="Put this note on your board?" sub={pick.title} width={420} onClose={() => pick.done(null)}
      footer={<><Button onClick={() => pick.done(null)}>Not now</Button><Button kind="primary" icon="kanban" onClick={() => pick.done(pick.column)}>Put on board</Button></>}>
      <fieldset class="tb-surface-pick">
        <legend>Column on your personal board</legend>
        {(d.data?.board.columns ?? []).map((c) => (
          <label key={c.id}><input type="radio" name="tb-surface-column" value={c.id} checked={pick.column === c.id} onChange={() => { if (pickRef.current?.done === pick.done) setPick({ ...pick, column: c.id }); }} /> {c.name}</label>
        ))}
      </fieldset>
      <p class="muted tb-surface-say">It stays one note, not a copy: edit it here, in Notes or on its canvas, and the others follow. Only this personal board, kept on this device, can hold it; team boards are not offered.</p>
    </Dialog>
  );

  return {
    on,
    linkOf,
    alsoOn: (taskId) => { const l = linkOf(taskId); return !l ? "" : l.others?.length ? "Two versions: open to choose" : alsoOnLine(l); },
    strip: (taskId) => {
      if (!on) return null;
      const link = linkOf(taskId);
      if (link?.others?.length && d.data?.can.write) {
        return (
          <fieldset class="tb-surface" aria-label="Where else this card lives" data-mini-region="sheet/surface" data-mini-region-label="Also on">
            <Icon name="layers" size={12} />
            <VersionsPrompt line={VERSIONS_LINE} press={VERSIONS_PRESS} title="Which version should this card keep?" sub={VERSIONS_SUB}
              versions={surfaceVersions(link)} onKeep={(pick) => {
                // This card is left alone while its sheet is open, so another version reaches it once the sheet closes.
                if (surfaceApi()?.choose(link.id, link.rev, pick)) mini.ui.toast(pick ? "Kept. This card shows it once you close it." : "Kept. The other places show it too.");
              }} />
          </fieldset>
        );
      }
      if (!link?.elsewhere.length && !link?.pending) {
        const put = putButtons(taskId, undefined);
        return put?.length ? (
          <fieldset class="tb-surface" aria-label="Show this card elsewhere" data-mini-region="sheet/surface" data-mini-region-label="Show elsewhere">
            <span class="grow" />
            {put}
          </fieldset>
        ) : null;
      }
      const long = tooLong(d.data?.tasks.find((t) => t.id === taskId) ?? { title: "", notes: "" }) ? TOO_LONG_HERE : longLine(link);
      return (
        <fieldset class="tb-surface" aria-label="Where else this card lives" data-mini-region="sheet/surface" data-mini-region-label="Also on">
          <Icon name="link" size={12} />
          <span class="tb-surface-also">{alsoOnLine(link) || (link.pending ? `On its way to ${link.pending.appName}…` : "")}</span>
          {/* Always here, so that a warning that comes while the card is open is read out. */}
          <span role="status" class={long ? "tb-surface-warn" : "sr-only"}>{long}</span>
          {link.elsewhere.map((e) => <Button key={e.app} size="sm" kind="ghost" onClick={() => surfaceApi()?.open(link.id, e.app)}>{openLabel(e)}</Button>)}
          {putButtons(taskId, link)}
          <span class="grow" />
          {d.data?.can.write && link.elsewhere.length > 0 && <Button size="sm" kind="ghost" onClick={() => separate(link)} title="This card and the other places keep their words and stop following each other">Make a separate copy</Button>}
        </fieldset>
      );
    },
    deleteNote: (taskId) => { const l = linkOf(taskId); return l ? deleteWords(l.elsewhere.map((e) => e.where)) : ""; },
    deleted: (taskId) => {
      const link = linkOf(taskId);
      sync.current.present.delete(taskId);
      if (!link) return deletedWords([]);
      surfaceApi()?.unlink(link.id, "deleted");
      forget(link.id);
      return deletedWords(link.elsewhere.map((e) => e.where));
    },
    picker,
  };
}
