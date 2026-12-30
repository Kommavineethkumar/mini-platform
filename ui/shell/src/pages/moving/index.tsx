// Moving day (start.html#moving, ONB-19 and ONB-20): move in from another browser as labelled boxes, each chosen on its own,
// moved only on the Move in press, and each with an undo. Behind the Moving day lab (Settings › Labs). Bookmarks from an
// exported file move today through the Browser app; boxes Mini cannot read yet say why and stay disabled, with no made-up
// counts. Opened from Settings › General and from the last first-run step.
import * as MINI from "@mini/types/appIds";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Empty, Field, Icon, PageHead, ProgressLine, Segmented, Toggle } from "@mini/kit";
import { labMoving } from "../../state/labSignals";
import { activeWorkspaceId, apps, openView } from "../../state/store";
import { bookmarksHow, boxCount, boxStatus, dropCookieSite, pickCookieSite, plan, siteOf, sourceOf, SOURCES, summary, toggleBox, undoable, type Box, type SourceId } from "../../state/moving";
import { chooseSource, move, moveIn, movingBusy, openMoving, pickBookmarksFile, undoMoved, updateMove } from "../../state/movingStore";
import { Body, Page } from "../common/ui";
import { useSettleSm } from "../common/hooks";
import type { PageProps } from "../common/shell";
import "./moving.css";

const ICON: Record<Box["kind"], string> = { bookmarks: "bookmark", history: "history", passwords: "lock", cookies: "globe" };
const RULE: Record<Box["kind"], string> = {
  bookmarks: "Unpacks at once, into the Browser's Bookmarks page.",
  history: "Unpacks at once, into the Browser's history.",
  passwords: "One sealed box in Vault. Each login unpacks the first time you visit its site, and only on your yes there. Logins for sites you never visit stay in the box.",
  cookies: "Stay behind. Only the sites you pick bring their own cookies.",
};

/**
 * Move in goes disabled the moment it is pressed and stays so once the box is unpacked, which would drop a keyboard
 * person's place onto the page. When the press held focus, it moves to the first Undo (the next thing to do) or, with
 * none, to the result line, which says what happened.
 */
async function moveInKeepingFocus(e: MouseEvent, boxes: HTMLElement | null, result: HTMLElement | null) {
  const pressed = e.currentTarget as HTMLElement;
  const held = document.activeElement === pressed;
  await moveIn();
  const now = document.activeElement;
  if (!held && now && now !== document.body) return;
  (boxes?.querySelector<HTMLElement>(".mv-undo:not(:disabled)") ?? result)?.focus();
}

export function MovingPage(props: PageProps) {
  const ws = activeWorkspaceId.value;
  const enabled = labMoving.value;
  useEffect(() => enabled ? openMoving() : undefined, [ws, enabled]);
  // Another browser or file picked to move in from: its boxes settle into place (never on the page's first paint).
  const boxes = useRef<HTMLUListElement>(null);
  const result = useRef<HTMLSpanElement>(null);
  useSettleSm(boxes, move.value.source);

  if (!enabled) {
    return (
      <Page><Body max={760}>
        <PageHead icon="box" title="Move in from another browser" />
        <Empty level={2} icon="box" title="“Move in from another browser” is a lab" sub="Turn it on in Settings › Advanced › Labs to move in from another browser one box at a time."
          action={<Button onClick={() => props.navigate("settings", { section: "labs" })}>Open Labs</Button>} />
      </Body></Page>
    );
  }

  const m = move.value;
  const busy = movingBusy.value;
  const src = sourceOf(m.source);
  const how = m.boxes.some((b) => b.viaFile) ? bookmarksHow(m.source) : null;
  const ready = plan(m).length > 0;
  const going = m.boxes.some((b) => b.state === "moving");
  // Without the Browser app bookmarks have nowhere to unpack: the box that says so also takes you to it.
  const needsBrowser = !apps.value.some((a) => a.id === MINI.browser);
  return (
    <Page><Body max={860}>
      <PageHead icon="box" title="Move in from another browser" sub={`Mini only reads. Nothing in ${src.kind === "file" ? "the file or your old browser" : src.name} is changed or removed.`} />
      <div class="mv-src">
        <span class="cap" id="mv-src-label">Moving in from</span>
        <Segmented<SourceId> label="Moving in from" value={m.source} onChange={(v) => chooseSource(v)} items={SOURCES.map((s) => ({ value: s.id, label: s.name }))} />
      </div>
      <ul ref={boxes} class="mv-boxes" aria-label={`Boxes from ${src.name}`}>
        {m.boxes.map((b) => <BoxCard key={`${m.source}-${b.kind}`} b={b} busy={busy} onLibrary={b.kind === "bookmarks" && needsBrowser ? () => props.navigate("library") : undefined} />)}
      </ul>
      {going && <ProgressLine label="Moving boxes" />}
      <div class="mv-foot">
        <span ref={result} class="mv-sum" role="status" aria-live="polite" tabIndex={-1}>{summary(m)}</span>
        <Button kind="primary" icon="box" disabled={!ready || busy} onClick={(e) => void moveInKeepingFocus(e, boxes.current, result.current)}>{going ? "Moving…" : "Move in"}</Button>
      </div>
      {how && <p class="mv-fine"><Icon name="info" size={13} /> {how}</p>}
    </Body></Page>
  );
}

function BoxCard({ b, busy, onLibrary }: { b: Box; busy: boolean; onLibrary?: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const undo = undoable(b);
  const packed = b.state === "packed" && b.available;
  const titleId = `mv-box-${b.kind}`;
  return (
    <li class="mv-box" data-kind={b.kind} data-state={b.available ? b.state : "unavailable"} data-bring={b.bring ? "yes" : "no"} aria-labelledby={titleId}>
      <span class="mv-tape" aria-hidden="true" />
      <div class="mv-head">
        <span class="mv-ic" aria-hidden="true"><Icon name={ICON[b.kind]} size={16} /></span>
        <div class="mv-title">
          <h3 id={titleId}>{b.label}</h3>
          <span class="mv-count">{boxCount(b)}</span>
        </div>
        <span class="mv-status">{boxStatus(b)}</span>
      </div>
      <p class="mv-rule">{RULE[b.kind]}</p>
      {!b.available && b.why && <p class="mv-why"><Icon name="info" size={13} /> {b.why}</p>}
      {b.note && <p class="mv-note">{b.note}</p>}
      <div class="mv-act">
        {packed && b.kind !== "cookies" && (
          <span class="mv-bring"><Toggle on={b.bring} label={`Bring ${b.label.toLowerCase()}`} disabled={busy} onChange={() => updateMove((x) => toggleBox(x, b.kind))} /><span aria-hidden="true">Bring</span></span>
        )}
        {packed && b.kind === "bookmarks" && b.viaFile && (
          <>
            <Button size="sm" icon="upload" disabled={busy} onClick={() => file.current?.click()}>{b.count === null ? "Choose a file…" : "Choose another file…"}</Button>
            <input ref={file} type="file" accept=".html,.htm,.json,text/html,application/json" class="mv-file" tabIndex={-1} aria-hidden="true"
              onChange={(e) => { const el = e.currentTarget; const f = el.files?.[0]; el.value = ""; if (f) void pickBookmarksFile(f); }} />
          </>
        )}
        {packed && b.kind === "cookies" && <CookieSites b={b} busy={busy} />}
        {!b.available && onLibrary && <Button size="sm" icon="grid" onClick={onLibrary}>Open Library</Button>}
        {b.kind === "bookmarks" && b.state === "unpacked" && <Button size="sm" icon="bookmark" onClick={() => openView({ appId: MINI.browser, params: { open: "bookmarks" } })}>Open Bookmarks</Button>}
        {undo && <Button size="sm" kind="ghost" class="mv-undo" disabled={busy} onClick={() => void undoMoved(b.kind)}>{undo}</Button>}
      </div>
    </li>
  );
}

function CookieSites({ b, busy }: { b: Box; busy: boolean }) {
  const [text, setText] = useState("");
  const site = siteOf(text);
  const add = () => { if (!site) return; updateMove((x) => pickCookieSite(x, site)); setText(""); };
  return (
    <div class="mv-sites">
      <Field ariaLabel="A site to bring cookies for" placeholder="github.com" value={text} onInput={setText} onEnter={add} disabled={busy} width={200} />
      <Button size="sm" disabled={!site || busy} onClick={add}>Bring its cookies</Button>
      {b.sites.length > 0 && (
        <ChipGroup label="Sites bringing their cookies">
          {b.sites.map((s) => <Chip size="sm" onRemove={() => updateMove((x) => dropCookieSite(x, s))} removeLabel={`Leave ${s}'s cookies behind`}>{s}</Chip>)}
        </ChipGroup>
      )}
    </div>
  );
}
