// A street, not a store (labs.street): Library › Apps as a street of shopfronts (streetModel.ts lays it out). The approved high street
// sits at eye level with a plaque on each shop; makers have their own lanes; a boarded-up shop says why it is closed. Press a shop,
// or walk to it with the arrow keys and press Enter, to walk up to its door: who made it, what it can touch, and Add. Esc steps back.
//
// Add is the Library's own Get: it opens the usual install review, where nothing is allowed until the person accepts. Nothing here
// approves, requests or installs anything, and nothing is sent anywhere. The illustration is CSS shapes over the kit's tokens.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import { Button, Pill } from "@mini/kit";
import { AppIcon } from "../common/ui";
import { appHue, type RichEntry } from "./logic";
import { buildStreet, step, type Shop } from "./streetModel";

export interface StreetProps {
  entries: RichEntry[];
  tree: ContextsTree | undefined;
  /** The Library's Get: opens the install review. */
  onGet: (e: RichEntry) => void;
  /** The Library's Update: opens the update review. */
  onUpdate: (e: RichEntry) => void;
  /** The usual detail sheet. */
  onDetails: (e: RichEntry) => void;
  onSettings: (packageId: string) => void;
}

export function StreetView({ entries, tree, onGet, onUpdate, onDetails, onSettings }: StreetProps) {
  const street = useMemo(() => buildStreet(entries, tree), [entries, tree]);
  const [stop, setStop] = useState(() => ({ key: street.order[0]?.key, fallback: 0 }));
  const [door, setDoor] = useState<string | undefined>();
  const root = useRef<HTMLDivElement>(null);
  const doorHead = useRef<HTMLHeadingElement>(null);
  const doorFocus = useRef<{ key: string; from: Element | null }>();
  const index = new Map(street.order.map((s, i) => [s.key, i]));
  const open = door ? street.order.find((s) => s.key === door) : undefined;
  const openKey = open?.key;
  // Following the same shop across a refresh moves only its tab stop, not actual focus.
  const at = (stop.key === undefined ? undefined : index.get(stop.key)) ?? Math.min(stop.fallback, Math.max(0, street.order.length - 1));
  const atKey = street.order[at]?.key;
  const walkTo = (i: number) => {
    setStop({ key: street.order[i]?.key, fallback: i });
    root.current?.querySelector<HTMLButtonElement>(`[data-shop-i="${i}"]`)?.focus();
  };

  // A filter that takes the open shop off the street closes its door; the walking position stays on the street.
  useEffect(() => { if (door && !open) setDoor(undefined); }, [door, open]);
  // If the stop's shop is gone, keep the old positional fallback (clamped), without reclaiming it if that shop returns.
  useEffect(() => { if (atKey !== stop.key) setStop({ key: atKey, fallback: at }); }, [at, atKey, stop.key]);
  // Read the door name only if the activation still owns focus when the heading is ready.
  useEffect(() => {
    const pending = doorFocus.current;
    if (!pending || pending.key !== openKey) return;
    doorFocus.current = undefined;
    if (root.current?.ownerDocument.activeElement === pending.from) doorHead.current?.focus();
  }, [openKey]);

  const enter = (s: Shop) => {
    setStop({ key: s.key, fallback: index.get(s.key) ?? 0 });
    // Re-entering the same shop does not change the key that triggers the focus effect.
    if (door === s.key) {
      doorFocus.current = undefined;
      doorHead.current?.focus();
    } else {
      doorFocus.current = { key: s.key, from: root.current?.ownerDocument.activeElement ?? null };
      setDoor(s.key);
    }
  };
  const back = () => {
    if (!open) return;
    const i = index.get(open.key) ?? 0;
    doorFocus.current = undefined;
    setDoor(undefined);
    queueMicrotask(() => walkTo(i));
  };

  const onShopKey = (ev: KeyboardEvent, s: Shop) => {
    if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); enter(s); return; }
    const rtl = (ev.currentTarget as HTMLElement).closest("[dir]")?.getAttribute("dir") === "rtl";
    const next = step(index.get(s.key) ?? 0, street.order.length, ev.key, rtl);
    if (next === null) return;
    ev.preventDefault();
    walkTo(next);
  };

  const shopButton = (s: Shop) => {
    const i = index.get(s.key) ?? 0;
    return (
      <li key={s.key} class="st-slot">
        <button type="button" class="st-shop" data-state={s.state} data-high={s.high ? "" : undefined} data-shop-i={i}
          tabIndex={i === at ? 0 : -1} aria-expanded={door === s.key} aria-controls="st-door" style={{ "--h": appHue(s.entry.packageId) }}
          onClick={() => enter(s)} onKeyDown={(ev) => onShopKey(ev, s)}>
          <span class="st-aw" aria-hidden="true" />
          <span class="st-front">
            <span class="st-icon" aria-hidden="true"><AppIcon icon={s.entry.icon} appId={s.installed ? s.entry.packageId : undefined} name={s.name} category={s.entry.category} size={28} /></span>
            <span class="st-name">{s.name}</span>
            <span class="st-maker muted">{s.state === "boarded" ? "Boarded up" : s.maker}</span>
            {s.plaque && <span class="st-plaque">{s.plaque}</span>}
          </span>
          <span class="st-lamp" data-on={s.installed ? "" : undefined}><i aria-hidden="true" />{s.lamp}</span>
        </button>
      </li>
    );
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Esc steps back from a door wherever focus is inside the street
    <div class="street" ref={root} onKeyDown={(ev) => { if (ev.key === "Escape" && open) { ev.preventDefault(); ev.stopPropagation(); back(); } }}>
      <section class="st-town" aria-label="The street">
        {street.high.length > 0 && (
          <section class="st-high" aria-labelledby="st-high-h">
            <div class="st-sky"><h3 id="st-high-h" class="st-title">{street.title}</h3><span class="muted">approved by your organisation</span></div>
            <ul class="st-row" aria-label={street.title}>{street.high.map(shopButton)}</ul>
          </section>
        )}
        {street.high.length > 0 && street.lanes.length > 0 && <div class="st-road" aria-hidden="true" />}
        {street.lanes.length > 0 && (
          <div class="st-lanes">
            {street.lanes.map((l, li) => (
              <section key={l.key} class="st-lane" aria-labelledby={`st-lane-${li}`}>
                <div class="st-lane-sign"><h4 id={`st-lane-${li}`} class="st-lane-name">{l.maker}</h4><span class="muted">{l.from}</span></div>
                <ul class="st-col" aria-label={`${l.maker}’s lane`}>{l.shops.map(shopButton)}</ul>
              </section>
            ))}
          </div>
        )}
      </section>
      <section id="st-door" class="st-door-slot" aria-label={open ? `${open.name}, at the door` : "A shop's door"}>
        {open ? <Door shop={open} headRef={doorHead} onBack={back} onGet={onGet} onUpdate={onUpdate} onDetails={onDetails} onSettings={onSettings} />
          : <p class="st-hint muted">Walk up to a shop: press it, or move with the arrow keys and press Enter. Its door shows who made it and what it can touch.</p>}
      </section>
    </div>
  );
}

function Door({ shop: s, headRef, onBack, onGet, onUpdate, onDetails, onSettings }: {
  shop: Shop; headRef: { current: HTMLHeadingElement | null }; onBack: () => void;
  onGet: StreetProps["onGet"]; onUpdate: StreetProps["onUpdate"]; onDetails: StreetProps["onDetails"]; onSettings: StreetProps["onSettings"];
}) {
  const e = s.entry;
  return (
    <div class="st-door" data-state={s.state} style={{ "--h": appHue(e.packageId) }}>
      <div class="st-door-head">
        <AppIcon icon={e.icon} appId={s.installed ? e.packageId : undefined} name={s.name} category={e.category} size={40} />
        <div class="st-door-who">
          <h3 class="st-door-name" ref={headRef} tabIndex={-1}>{s.name} <span class="muted st-door-by">by {s.maker}</span></h3>
          <span class="muted st-door-where">{s.where}</span>
        </div>
        {s.plaque && <span class="st-plaque">{s.plaque}</span>}
      </div>
      <p class="st-door-sum">{e.summary || e.description || "No description."}</p>
      {s.why && <div role="status" class="st-door-why" data-state={s.state}>{s.why}</div>}
      <div class="st-door-touch">
        <h4 class="st-door-cap">What it can touch</h4>
        {s.touch === null ? <p class="muted st-door-small">The listing doesn’t say. Its permissions are listed in the install review before anything is allowed.</p>
          : s.touch.length === 0 ? <p class="muted st-door-small">It asks for no permissions.</p>
          : <ul class="st-touch">{s.touch.map((t) => <li key={t.title}><b>{t.title}</b> <span class="muted">{t.sentence}</span>{t.sensitive && <> <Pill kind="warn">Sensitive</Pill></>}</li>)}</ul>}
      </div>
      <div class="st-door-acts">
        {s.canAdd && <Button kind="primary" label={`Add ${s.name}`} onClick={() => onGet(e)}>Add…</Button>}
        {s.update && <Button kind="primary" label={`Update ${s.name}`} onClick={() => onUpdate(e)}>Update…</Button>}
        {s.installed && <Button onClick={() => onSettings(e.packageId)}>Settings</Button>}
        <Button onClick={() => onDetails(e)}>More about it</Button>
        <span class="st-gap" />
        <Button kind="ghost" onClick={onBack}>Back to the street</Button>
      </div>
      {s.canAdd && <p class="muted st-door-small">Add opens the usual install review: you choose who it is for and what it may reach, and nothing is allowed until you accept.</p>}
    </div>
  );
}
