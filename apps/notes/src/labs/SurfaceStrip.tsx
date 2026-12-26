// One surface (labs; src/surface.ts): what the editor shows of it. The strip under the toolbar saying where else the open
// note lives (only once it lives somewhere else), and the "Also on" menu opened from the editor's More menu
// ("Also on…", ui/EditorMenus.tsx), which puts the note in a new place or makes it a separate copy. Wiring: labs/useSurface.ts.
import { Button, Icon, MenuItem, MenuSep, Popover, VersionsPrompt } from "@mini/kit";
import { VERSIONS_LINE, VERSIONS_PRESS, VERSIONS_SUB, alsoOnLine, longLine, surfaceTargets, surfaceVersions } from "@mini/types/oneSurface";
import type { NoteView } from "../core";
import { BOARD_APP, type CANVAS_APP, NOTES_APP, TOO_LONG, tooLongForSticky } from "../surface";
import type { Sel } from "../ui/types";
import type { Surface } from "./useSurface";

type Props = { surface: Surface; sel: Sel; current: NoteView | undefined };

/** Where else the open note lives, shown only while it is linked (or on its way). Putting it somewhere and making a separate
 *  copy are in the "Also on" menu. */
export function SurfaceStrip({ surface: { surf, surfaceApi, openLink, keepVersion, flush }, sel, draft }: Props & { draft: string }) {
  if (!(surf.on && sel.kind === "note")) return null;
  // Two places changed at once: the choice comes first, and the rest waits in the "Also on" menu until it is made.
  if (openLink?.others?.length) {
    return (
      <fieldset class="surface-strip" aria-label="Where else this note lives" data-mini-region="editor/surface" data-mini-region-label="Also on">
        <Icon name="layers" size={11} />
        {/* words still being typed are saved first, so "Shown now" is what is on the screen */}
        <VersionsPrompt line={VERSIONS_LINE} press={VERSIONS_PRESS} title="Which version should this note keep?" sub={VERSIONS_SUB}
          versions={surfaceVersions(openLink)} before={flush} onKeep={keepVersion} />
      </fieldset>
    );
  }
  // linked and shown somewhere else (or on its way): a link whose other place was deleted there and may come back
  // by that app's Undo shows nothing linked here
  if (openLink && (openLink.elsewhere.length > 0 || openLink.pending)) {
    const long = tooLongForSticky(draft), behind = longLine(openLink);
    return (
      <fieldset class="surface-strip" aria-label="Where else this note lives" data-mini-region="editor/surface" data-mini-region-label="Also on">
        <Icon name="sync" size={11} />
        {openLink.elsewhere.length > 0 ? (
          <>
            <span class="surface-also">{alsoOnLine(openLink)}</span>
            {openLink.elsewhere.map((e) => <Button key={e.app} size="sm" kind="ghost" onClick={() => surfaceApi()?.open(openLink.id, e.app)}>Open on {e.where}</Button>)}
          </>
        ) : openLink.pending ? <span class="surface-also">On its way to {openLink.pending.appName}…</span> : null}
        {long ? <span class="surface-warn">{TOO_LONG}</span> : behind ? <span class="surface-warn">{behind}</span> : null}
      </fieldset>
    );
  }
  return null;
}

/** The menu "Also on…" opens: the places the open note is, and those it can be put. */
export function AlsoOnMenu({ surface: { surf, surfaceApi, surfaceNow, openLink, putOnOther, alsoMenu, setAlsoMenu, separateCopy }, sel }: Pick<Props, "surface" | "sel">) {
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
      {!!shown?.elsewhere.length && <MenuSep />}
      {!!shown?.elsewhere.length && <MenuItem icon="copy" disabled={!!shown.others?.length} sub={shown.others?.length ? "Choose a version first" : "Stop following the other places"} onClick={() => { close(); separateCopy(); }}>Make a separate copy</MenuItem>}
    </Popover>
  );
}
