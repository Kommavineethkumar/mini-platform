// The extension-shaped hole (Labs, browse.html#extensions, v1 only): the dashed piece in the toolbar and the panel it opens. On a
// Chrome Web Store or Firefox Add-ons listing the piece is the hole that extension would fill; pressing it reads the listing from
// the page already open and says, in one sentence, what the extension does and what in Mini does the same job. "Use this" opens
// that part of Mini; a Labs idea that is off is never turned on from here, the panel says so and opens Settings › Labs instead.
// Nothing is installed or run, and a coupon finder or anything that pays is matched to nothing, on purpose.
import { useEffect } from "preact/hooks";
import { Button, Chip, Icon, Spinner } from "@mini/kit";
import { noneSentence, oneSentence, storeName, type LabRef, type Offer } from "../core/extHole";
import type { Settings, Tab } from "../core/types";
import { emptyHole, fillHole, holeFor, readHole, type HoleRead } from "../extHole";
import { quietToast } from "../live";
import { mini } from "../mini";
import { settings, tabs } from "../state";

type HoleTab = Pick<Tab, "id" | "url" | "title" | "agent" | "control">;

/** The visible fill, not the stored choice. A Lab that is off cannot fill the hole right now. */
export function holePresentation(hole: HoleRead | undefined, s: Settings = settings.value): { label: string; filled?: string } {
  const remembered = hole?.filled;
  const target = remembered ? hole?.match?.kind?.offers.find(o => o.name === remembered)?.target : undefined;
  const filled = target?.kind === "lab" && !labIsOn(target.lab, s) ? undefined : remembered;
  const label = filled
    ? `${filled} fills the extension's place. Show what it replaces`
    : "An extension would fill this place. Show what in Mini does the same job";
  return { label, filled };
}

export const holeLabel = (hole: HoleRead | undefined): string => holePresentation(hole).label;

/** The dashed piece in the Browser's own bar. Filled, it wears the name of what fills it. */
export function HolePiece({ hole, active, onOpen }: { hole: HoleRead | undefined; active: boolean; onOpen(el: HTMLElement): void }) {
  const { filled, label } = holePresentation(hole);
  return (
    <button type="button" class={`xh-piece${filled ? " filled" : ""}`} aria-label={label} title={label} aria-expanded={active} aria-haspopup="dialog"
      data-testid="ext-hole" onClick={(e) => onOpen(e.currentTarget as HTMLElement)}>
      <Icon name="puzzle" size={12} />
      <span>{filled ?? "Extension"}</span>
    </button>
  );
}

/** Where "Use this" goes in the Browser itself; the panel's owner (Main) opens these. */
export type HoleMenu = "more" | "site" | "downloads" | "lens";

export interface HolePanelProps {
  tab: HoleTab;
  /** Runs a script in the tab's page (pages.ts `evalIn`): only the listing read script. */
  run(script: string): Promise<unknown>;
  isCurrent?(): boolean;
  onMenu(kind: HoleMenu): void;
  onBookmarks(): void;
  onDone(): void;
}

const VIA: Record<Offer["via"], string> = { builtin: "Mini already does this", lab: "A Labs idea does this", recipe: "A recipe does this" };

/** What a Browser lab that is on does when its offer is used: a popup of the Browser's own, or a sentence on where to look. */
const LAB_ON: Record<LabRef["id"], HoleMenu | string> = {
  xray: "site",
  downloads: "downloads",
  lens: "lens",
  lookagain: "Look again is on: pages you visit are kept on this device, and the address bar says when one has changed.",
  gathered: "Gathered highlights is on: open an article in Reader and select a passage to mark it.",
  rewrite: "Rewrite for me is in Reader: open an article and press Reader mode.",
};

const labIsOn = (lab: LabRef, s: Settings): boolean => s[lab.key] === true;

const open = (o: Parameters<typeof mini.ui.openView>[0], missing: string) => {
  try { mini.ui.openView(o); } catch { quietToast(missing); }
};

export function HolePanel({ tab, run, isCurrent, onMenu, onBookmarks, onDone }: HolePanelProps) {
  const hole = holeFor(tab);
  useEffect(() => {
    if (isCurrent?.() === false) return;
    const visit = new AbortController();
    void readHole(tab, run, visit.signal);
    return () => visit.abort();
  }, [tab.id, tab.url]);
  const s = settings.value;

  if (!hole || hole.state === "reading" || !hole.listing || !hole.match) {
    return (
      <div class="xh-panel" data-testid="ext-hole-panel">
        <div class="sec-title">Store listing</div>
        <p class="xh-p xh-reading"><Spinner color="var(--muted)" /> Reading the listing on this page</p>
      </div>
    );
  }
  const { listing, match } = hole;
  const offers = match.refused || !match.kind ? [] : match.kind.offers.slice(0, 2);
  const visibleFill = holePresentation(hole, s).filled;

  const currentListing = () => {
    const current = tabs.peek().tabs.find(item => item.id === tab.id);
    return isCurrent?.() !== false && current?.url === tab.url && holeFor(current) === hole;
  };
  const use = (o: Offer) => {
    if (!currentListing()) return;
    const t = o.target;
    if (t.kind === "lab" && !labIsOn(t.lab, settings.peek())) {
      onDone();
      open({ app: "core", view: "settings", params: { section: "labs", row: `lab-${t.lab.id}` } }, "Settings couldn't be opened from here.");
      return;
    }
    fillHole(tab.id, o.name);
    switch (t.kind) {
      case "reader": onDone(); quietToast("Reader is ready: open an article and press Reader mode. Reader settings has a dark theme."); return;
      case "menu": onMenu("more"); quietToast(t.label); return;
      case "bookmarks": onDone(); onBookmarks(); return;
      case "vault": onDone(); open({ app: "dev.mini.vault", view: "main", slot: "pane" }, "Vault isn't installed here."); return;
      case "recipe": onDone(); open({ app: "dev.mini.recipes", view: "main", slot: "pane", params: { recipeId: t.id } }, "Recipes isn't installed here."); return;
      case "appearance": onDone(); open({ app: "core", view: "settings", params: { section: "appearance" } }, "Settings couldn't be opened from here."); return;
      case "lab": {
        const where = LAB_ON[t.lab.id];
        if (where === "site" || where === "downloads" || where === "lens") onMenu(where);
        else { onDone(); quietToast(where); }
        return;
      }
    }
  };

  return (
    <div class="xh-panel" data-testid="ext-hole-panel">
      <div class="sec-title">{listing.name} · {listing.fromPage ? `read from its ${storeName(listing.store)} listing` : storeName(listing.store)}</div>
      <p class="xh-p" data-testid="ext-hole-one">{!listing.fromPage && match.kind
        ? `Mini couldn't read this listing. From its name, Mini guesses it ${match.kind.does}.`
        : oneSentence(listing, match)}</p>
      {offers.length > 0 ? offers.map((o, i) => {
        const off = o.target.kind === "lab" && !labIsOn(o.target.lab, s);
        const filled = visibleFill === o.name;
        const remembered = hole.filled === o.name;
        return (
          <div key={o.name} class="xh-alt" data-testid="ext-hole-offer">
            <b class="xh-alt-t">{VIA[o.via]}: {o.name}</b>
            <span class="xh-alt-s">{o.how}</span>
            {off && o.target.kind === "lab" && <span class="xh-alt-s xh-off">{o.target.lab.name} is a Labs idea, and it is off. Turn it on in Settings › Labs if you want it.</span>}
            <div class="xh-row">
              {filled
                ? <Chip tone="ok" size="sm">{o.name} fills the hole</Chip>
                : <Button size="sm" kind={i === 0 ? "primary" : ""} onClick={() => use(o)}>{off ? "Open Settings › Labs" : "Use this"}</Button>}
              {remembered && <Button size="sm" kind="ghost" onClick={() => { if (currentListing()) emptyHole(tab.id); }}>Take it out</Button>}
            </div>
          </div>
        );
      }) : (
        <div class={`xh-alt none${match.refused ? " refused" : ""}`} data-testid="ext-hole-none">
          <b class="xh-alt-t">{match.refused ? "Nothing fills this hole" : "No built-in for this yet"}</b>
          <span class="xh-alt-s">{noneSentence(match)}</span>
        </div>
      )}
      <p class="xh-p xh-foot">Mini runs no extensions, so nothing on this page installs here. {listing.fromPage
        ? "It read only this page, and keeps nothing."
        : "Mini doesn’t keep the listing."}</p>
    </div>
  );
}
