// Engine as a lens (Labs, browse.html#engine-lens): the ring on the address and the lens it opens. The ring's colour says which
// engine draws this tab (green Built-in, blue WebKit, orange Chromium); the lens lists the engines Mini reported, with one plain
// sentence on why this tab uses its engine and what turning to another would change, and a tick to remember it for the site.
// When fewer than two engines can run on this computer the ring still shows, and the switch and the tick say plainly that they
// are unavailable instead of pretending.
import { useSignal } from "@preact/signals";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, frameHidden } from "@mini/kit";
import { currentEngineTab, profileIssue, profileUnconfirmed, type EngineTabContext } from "./engineTabPresentation";
import { lensChange, lensOptions, lensSite, type LensOption } from "../engines/lens";
import { siteOf } from "../engines/model";
import { engineById, engines } from "../engines/registry";
import { driving, lensLabel, lensView, rememberSite, turnLens, type LensView } from "../lens";
import { quietToast } from "../live";

type LensTab = EngineTabContext & { engine?: string | null };
const report = (e: unknown) => quietToast((e as Error).message);

/** The ring's mark inside the address field: a coloured dot and the engine's name. Opens the lens. */
export function LensRing({ view, onOpen }: { view: LensView; onOpen(el: HTMLElement): void }) {
  const label = lensLabel(view);
  return (
    <button type="button" class={`omni-lens lens-${view.kind}`} aria-label={label} title={view.why} data-testid="lens-ring" aria-haspopup="menu"
      onMouseDown={(e) => e.preventDefault()} onClick={(e) => onOpen(e.currentTarget as HTMLElement)}>
      <i class="lens-dot" aria-hidden="true" />
      <span>{view.name}</span>
      {view.remembered && <span class="lens-rule">site</span>}
    </button>
  );
}

export function LensPanel({ tab, onDone, onMore }: { tab: LensTab; onDone(): void; onMore(): void }) {
  const view = lensView(tab);
  const list = engines.value;
  const currentTab = currentEngineTab(tab);
  const options = lensOptions(list, view.here).map(o => ({ ...o, issue: o.state === "ready" ? profileIssue(o.info, currentTab) : undefined }));
  const site = lensSite({ url: tab.url, private: tab.private, driving: driving(tab), engines: list });
  const held = driving(tab);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const lastTab = useRef(tab);
  const before = panel.current;
  const doc = before?.ownerDocument;
  const at = doc?.hasFocus() && !frameHidden(doc) ? doc.activeElement : null;
  const retiredOption = currentTab && currentEngineTab(lastTab.current) === currentTab &&
    at?.matches("button.lens-opt:not(.lens-builtin)") && before?.contains(at) ? at : null;
  useLayoutEffect(() => {
    lastTab.current = tab;
    if (!retiredOption || !currentEngineTab(tab) || retiredOption.isConnected || panel.current !== before || !before?.isConnected ||
        !doc?.hasFocus() || frameHidden(doc) || before.closest('[hidden], [inert], [aria-hidden="true"]')) return;
    const active = doc.activeElement;
    if (!active || active === doc.body || active === doc.documentElement || active === retiredOption) {
      before.querySelector<HTMLButtonElement>('.lens-foot button[role="menuitem"]:not(:disabled)')?.focus({ preventScroll: true });
    }
  });
  const hoverOption = options.find((o) => o.id === hovered);
  const focusOption = options.find((o) => o.id === focused);
  const hoverListed = !!hoverOption, focusListed = !!focusOption;
  useLayoutEffect(() => {
    // A removed control cannot still own the preview, even if its ID is listed again later.
    if (hovered !== null && !hoverListed) setHovered(null);
    if (focused !== null && !focusListed) setFocused(null);
  }, [hovered, focused, hoverListed, focusListed]);
  const shown = hoverOption ?? focusOption;
  const host = view.remembered ?? siteOf(tab.url);

  const rememberCheck = useRef<HTMLInputElement>(null);
  const remembering = useSignal<ReadonlySet<string>>(new Set());
  const rememberKey = JSON.stringify([tab.id, tab.openedAt, tab.url, view.here]);
  const changeRemembered = (on: boolean) => {
    // A native checkbox toggles before it dispatches change. Show only the rule confirmed by the store.
    if (rememberCheck.current) rememberCheck.current.checked = !!view.remembered;
    if (remembering.peek().has(rememberKey)) return;
    remembering.value = new Set([...remembering.peek(), rememberKey]);
    void rememberSite(tab, on).catch(report).finally(() => {
      const pending = new Set(remembering.peek());
      pending.delete(rememberKey);
      remembering.value = pending;
    });
  };

  const change = (): string => {
    if (held) return "The Agent is using this tab. Take it back to change its engine.";
    if (shown?.issue) return `${shown.name}: ${shown.issue}`;
    if (shown && shown.state === "ready") return lensChange(engineById(view.here), shown.info, { remembered: view.remembered });
    if (shown && shown.state === "here") return lensChange(shown.info, shown.info);
    if (shown) return `${shown.name}: ${shown.note}${/[.!?]$/.test(shown.note) ? "" : "."}`;
    if (!list.length) return "This version of Mini lists one engine, so there is no other lens to turn to.";
    if (view.only) return "Only one engine can run on this computer, so there is no other lens to turn to yet.";
    return "Point at a lens to see what changes before you turn it.";
  };
  const pick = (o: LensOption & { issue?: string }) => {
    const current = currentEngineTab(tab);
    if (held || o.state !== "ready" || o.issue || !current) return;
    const choice = engines.peek().find(engine => engine.id === o.id);
    if (choice && profileIssue(choice, current)) return;
    onDone();
    void turnLens(tab, o.id).catch(report);
  };

  return (
    <div ref={panel} class="lens-panel" data-testid="lens-panel">
      <div class="sec-title">Engine lens</div>
      <p class="lens-why" data-testid="lens-why"><b>{view.name}.</b> {view.why}</p>
      <div class="lens-opts" role="group" aria-label="Engine lens" onMouseLeave={() => setHovered(null)}>
        {options.map((o) => (
          <button key={o.id} type="button" class={`lens-opt lens-${o.kind}`} role="menuitemradio" aria-checked={o.state === "here"} aria-describedby="lens-change"
            aria-disabled={held || !!o.issue || (o.state !== "ready" && o.state !== "here")}
             data-state={o.issue === profileUnconfirmed ? "unconfirmed" : o.issue ? "unavailable" : o.state} title={(o.issue ?? o.note) || `Turn to ${o.name}`}
            onMouseEnter={() => setHovered(o.id)} onFocus={() => { setHovered(null); setFocused(o.id); }}
            onBlur={() => setFocused(null)} onClick={() => pick(o)}>
            <i class="lens-dot" aria-hidden="true" />
            <span>{o.name}</span>
            {o.issue ? <small>{o.issue}</small> : o.state !== "ready" && <small>{o.state === "here" ? "This tab" : o.state === "download" ? "Not downloaded" : o.state === "busy" ? "Getting ready" : "Unavailable"}</small>}
          </button>
        ))}
        {!list.length && (
          <button type="button" class="lens-opt lens-builtin" role="menuitemradio" aria-checked="true" aria-disabled="true" data-state="here">
            <i class="lens-dot" aria-hidden="true" /><span>Built-in</span><small>This tab</small>
          </button>
        )}
      </div>
      <p class="lens-change" id="lens-change" aria-live="polite" data-testid="lens-change">{change()}</p>
      <div class="lens-site">
        <Checkbox role="menuitemcheckbox" checked={!!view.remembered} disabled={!site.can} onChange={changeRemembered}
          inputRef={(el) => { rememberCheck.current = el; }}
          label={host ? `Always open ${host} in ${view.name}` : "Always open this site in this engine"}
          sub={site.can ? undefined : site.note} />
        <small role="status" class="muted">{site.can && remembering.value.has(rememberKey) ? "Saving site preference…" : ""}</small>
      </div>
      <div class="lens-foot"><Button role="menuitem" size="sm" kind="ghost" onClick={onMore}>How Mini browses</Button></div>
    </div>
  );
}
