// Kin in the Browser's Highlights rail (Labs: `labs.kin`, design hub sidebar.html#kin, "Kin crosses apps"). The rail says
// where a page came from; with the lab on it also says which Agent chat found the page and which note cites it, each a button
// that opens that chat or note as pressing its sidebar row does. The Browser cannot read other apps' sidebar rows (GET
// /api/v1/sidebar is the shell's), so the shell works the lines out (state/kinPage.ts) and tells each Browser frame, for the
// tab in front of its pane: a `labs.kin.page {tabId, rows}` command, sent only when what that frame should show changed. A row
// is named by a token the shell made up ("k3"), never by its id; the shell keeps which row each token stands for, per frame.
// With the lab off, a frame that was told something hears `{rows: []}` once, and a new document hears nothing.
//
// The Browser answers a press with `kin.open {tabId, ref}`. The shell acts only when the lab is on, the message came from that
// Browser frame, the tab is still the one in front of its pane, the token was given to that frame for that tab, and the row is
// still one of the page's relatives now (still there, not private, not behind a Customs wall). Then it opens the row as a
// press on it in the sidebar would (`sidebarCommand(entry, "activate")`). Nothing else: no new action or permission.
import { effect } from "@preact/signals";
import type { Mode } from "../state/layout";
import { BROWSER_APP, labCustoms, labKin } from "../state/labs";
import { kinMayShow } from "../state/kinMayShow";
import { liveFrames } from "../state/liveFrames";
import { kinPageLinks, kinPageSig, kinPageWire, type KinPageLink } from "../state/kinPage";
import { frontEntryOf } from "../state/rooms";
import { currentRoom, roomEntries, roomsState } from "../state/roomsStore";
import { keyOf, type SbEntry } from "../state/sidebarModel";
import { appById, layout, maxPanes } from "../state/store";
import { framesOf, onFrameReady, post, tapFrameMessages, type FrameCtx } from "./bridge";
import { sidebarCommand } from "./sidebar/commands";

/** The command the Browser listens for (apps/browser/src/kinPage.ts `KIN_PAGE_COMMAND`). */
export const KIN_PAGE_COMMAND = "labs.kin.page";

/** What one Browser frame was last told: the tab, a signature of the lines, and the row each token stands for. */
interface Told { tabId: string | null; sig: string; refs: Map<string, string> }
const told = new Map<FrameCtx, Told>();
/** What a new document starts with: nothing shown. */
const EMPTY = kinPageSig(null, []);
let seq = 0;

/** Round two hundred and fifty-five: a row Kin may not name now (its own mark, a stand-in, or not drawn in full on the sidebar now). */
const rowPrivate = (e: SbEntry): boolean => !kinMayShow(e);

/** The tab in front of `ctx`'s pane and its relatives, as things stand now. */
function linksOf(ctx: FrameCtx): { front: SbEntry | null; links: KinPageLink[] } {
  const live = roomEntries.peek();
  const front = frontEntryOf(layout.peek(), ctx.itemId, live, maxPanes.peek() as Mode);
  const links = kinPageLinks(front, live, roomsState.peek().rooms, { customs: labCustoms.peek(), room: currentRoom.peek(), isPrivate: rowPrivate });
  return { front, links };
}

/** Tell one ready Browser frame what its rail should show, when that changed. */
function tell(ctx: FrameCtx): void {
  if (!ctx.ready || ctx.appId !== BROWSER_APP) return;
  const { front, links } = linksOf(ctx);
  const tabId = front && links.length ? front.id : null;
  const sig = kinPageSig(tabId, links);
  if ((told.get(ctx)?.sig ?? EMPTY) === sig) return;
  const { rows, refs } = kinPageWire(links, () => `k${++seq}`);
  told.set(ctx, { tabId, sig, refs });
  post(ctx, { type: "command", name: KIN_PAGE_COMMAND, args: tabId ? { tabId, rows } : { rows: [] } });
}

let wired = false;
/** Keep Browser frames told what Kin knows about the page in front, and open a relative on a press there. Idempotent. */
export function wireKinBrowser(): void {
  if (wired) return;
  wired = true;
  effect(() => {
    const on = labKin.value;
    // Everything the lines depend on: the rows, where each view sits, the Rooms, the window's Room and Customs, the frames.
    void roomEntries.value; void layout.value; void maxPanes.value; void roomsState.value; void currentRoom.value; void labCustoms.value; void liveFrames.value; void appById.value;
    const frames = framesOf(BROWSER_APP);
    for (const ctx of told.keys()) if (!frames.includes(ctx)) told.delete(ctx);
    if (!on) {
      // Said once: a frame that was shown something hears that there is nothing; the tokens it had stop working.
      for (const [ctx, t] of told) {
        if (t.sig !== EMPTY && ctx.ready) post(ctx, { type: "command", name: KIN_PAGE_COMMAND, args: { rows: [] } });
      }
      told.clear();
      return;
    }
    for (const ctx of frames) tell(ctx);
  });
  // A new Browser document (first load or a reload) starts with nothing shown; it hears only while the lab is on.
  onFrameReady((ctx) => {
    if (ctx.appId !== BROWSER_APP) return;
    told.delete(ctx);
    if (labKin.peek()) tell(ctx);
  });
  tapFrameMessages((ctx, msg) => {
    if (msg.type !== "kin.open" || ctx.appId !== BROWSER_APP || !labKin.peek()) return;
    const t = told.get(ctx);
    const key = t?.tabId === msg.tabId ? t.refs.get(msg.ref) : undefined;
    if (!key) return;
    // Look again: the tab must still be in front of this pane, and the row still one of its page's relatives.
    const { front, links } = linksOf(ctx);
    if (!front || front.id !== msg.tabId || !links.some((l) => l.key === key)) return;
    const entry = roomEntries.peek().find((e) => keyOf(e) === key);
    if (!entry || rowPrivate(entry) || entry.redacted) return;
    void sidebarCommand(entry, "activate");
  });
}
