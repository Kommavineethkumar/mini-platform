// One surface (labs; src/surface.ts): what the editor shows of it. The "Also on…" button in the toolbar, the strip under the
// toolbar saying where else the open note lives, and the menu the button opens. Wiring: labs/useSurface.ts.
import { Button, Icon, MenuItem, Popover } from "@mini/kit";
import { alsoOnLine, surfaceTargets } from "@mini/types/oneSurface";
import type { NoteView } from "../core";
import { BOARD_APP, CANVAS_APP, NOTES_APP, TOO_LONG, tooLongForSticky } from "../surface";
import type { Sel } from "../ui/types";
import type { Surface } from "./useSurface";

type Props = { surface: Surface; sel: Sel; current: NoteView | undefined };

/** The toolbar's "Also on…" button, shown while the lab is on and a saved note is open. */
export function AlsoOnButton({ surface: { surf, alsoMenu, setAlsoMenu }, sel, current }: Props) {
  if (!(surf.on && sel.kind === "note")) return null;
  return (
    <Button size="sm" kind="ghost" icon="link" haspopup="menu" expanded={!!alsoMenu} disabled={!current}
      title="Show this note on a canvas or your personal board too, as the same note"
      onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAlsoMenu(alsoMenu ? null : { x: b.left, y: b.bottom + 4 }); }}>Also on…</Button>
  );
}

export function SurfaceStrip({ surface: { surf, surfaceApi, surfaceNow, openLink, putOnOther, separateCopy }, sel, current, draft }: Props & { draft: string }) {
  if (!(surf.on && sel.kind === "note")) return null;
  const no = surfaceNow();
  const putCanvasButton = <Button size="sm" kind="ghost" icon="link" onClick={() => void putOnOther(CANVAS_APP)} disabled={!current} title="The same note as a sticky on a canvas, not a copy: edit it in either place">Put on a canvas</Button>;
  const putBoardButton = <Button size="sm" kind="ghost" icon="kanban" onClick={() => void putOnOther(BOARD_APP)} disabled={!current} title="The same note as a card on your personal Team board, not a copy: edit it in any place. Team boards are not offered: a linked card stays on this device.">Put on a board</Button>;
  // linked and shown somewhere else (or on its way): a link whose other place was deleted there and may come back
  // by that app's Undo shows nothing linked here
  if (openLink && (openLink.elsewhere.length > 0 || openLink.pending)) {
    const long = tooLongForSticky(draft);
    return (
      <fieldset class="surface-strip" aria-label="Where else this note lives" data-mini-region="editor/surface" data-mini-region-label="Also on">
        <Icon name="link" size={11} />
        {openLink.elsewhere.length > 0 ? (
          <>
            <span class="surface-also">{alsoOnLine(openLink)}</span>
            {openLink.elsewhere.map((e) => <Button key={e.app} size="sm" kind="ghost" onClick={() => surfaceApi()?.open(openLink.id, e.app)}>Open on {e.where}</Button>)}
          </>
        ) : openLink.pending ? <span class="surface-also">On its way to {openLink.pending.appName}…</span> : null}
        {long && <span class="surface-warn">{TOO_LONG}</span>}
        <span class="grow" />
        {!no && !openLink.pending && !openLink.elsewhere.some((e) => e.app === CANVAS_APP) && putCanvasButton}
        {!no && !openLink.pending && !openLink.elsewhere.some((e) => e.app === BOARD_APP) && putBoardButton}
        {openLink.elsewhere.length > 0 && <Button size="sm" kind="ghost" onClick={separateCopy} title="This note and the other places keep their words and stop following each other">Make a separate copy</Button>}
      </fieldset>
    );
  }
  return no ? null : (
    <fieldset class="surface-strip" aria-label="Show this note elsewhere" data-mini-region="editor/surface" data-mini-region-label="Show elsewhere">
      <span class="grow" />
      {putCanvasButton}
      {putBoardButton}
    </fieldset>
  );
}

/** The menu "Also on…" opens: the places the open note is, and those it can be put. */
export function AlsoOnMenu({ surface: { surf, surfaceApi, surfaceNow, openLink, putOnOther, alsoMenu, setAlsoMenu }, sel }: Pick<Props, "surface" | "sel">) {
  if (!(alsoMenu && surf.on && sel.kind === "note")) return null;
  const no = surfaceNow();
  const shown = openLink && (openLink.elsewhere.length > 0 || openLink.pending) ? openLink : undefined;
  const close = () => setAlsoMenu(null);
  return (
    <Popover x={alsoMenu.x} y={alsoMenu.y} width={280} label="Also on" onClose={close}>
      {surfaceTargets(NOTES_APP, shown).map((t) => t.where
        ? <MenuItem key={t.app} icon="link" check onClick={() => { close(); if (shown) surfaceApi()?.open(shown.id, t.app); }}>{`Open on ${t.where}`}</MenuItem>
        : <MenuItem key={t.app} icon={t.app === BOARD_APP ? "kanban" : "link"} disabled={!!no || !!t.pending || !!shown?.pending}
            sub={no ?? (t.pending ? "On its way…" : shown?.pending ? `Still on its way to ${shown.pending.appName}` : t.app === BOARD_APP ? "A card on your personal board, on this device" : "A sticky on a canvas on this device")}
            onClick={() => { close(); void putOnOther(t.app as typeof CANVAS_APP | typeof BOARD_APP); }}>{t.put}</MenuItem>)}
    </Popover>
  );
}
