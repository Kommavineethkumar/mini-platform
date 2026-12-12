// Labs, Ask from where it asked, round fifty-eight: a download says where it came from (core/askDownload.ts has the rules and words).
// pages.ts hands each download that starts here with the lab on, after the organization's policy let it through and the download
// went on exactly as before; this looks at what was just pressed on the page (askEarly.ts `identifyEarly`, never drawing anything)
// and then shows the quiet note. It decides nothing about the download: it only words the note and keeps a label for site
// information.
import { effect, untracked } from "@preact/signals";
import { askWhereOn, endDownloadRows, noteDownloadFrom } from "./askWhere";
import { identifyEarly, pageOriginOf, type EarlyHow } from "./askEarly";
import { DOWNLOAD_LOOK_MS, downloadLookFrom, downloadNote } from "./core/askDownload";
import type { AskAnchor } from "./core/askAnchor";
import { downloads } from "./live";
import { markDownloadButton } from "./askDownloadMarks";

export interface DownloadStart {
  /** The tab the download started on. */
  tab: { id: string; url: string; private?: boolean; agent?: boolean };
  /** The downloads list row and its file name. */
  rowId: string;
  name: string;
  /** Whether the note is this download's own (false when another line, such as the organization's, was already shown). */
  say: boolean;
  /** Today's words, shown when there is no page to look at or the switch went off while the page was asked. */
  plain: string;
  at: number;
}

export interface DownloadHow extends EarlyHow {
  toast(text: string): void;
}

const hostOf = (url: string) => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return ""; } };

/** Wait for the look at most `ms`; null when it takes longer (the note then says Mini couldn't tell). */
const within = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(null); });
  });

/** Look at what started the download, then show the note and keep where it came from. Never throws. */
export async function noteDownloadStart(e: DownloadStart, how: DownloadHow, lookMs = DOWNLOAD_LOOK_MS): Promise<void> {
  const origin = pageOriginOf(e.tab.url);
  // Not a web page (a new tab, a blank page): nothing to look at or name, so the note stays as it was.
  if (!origin || !askWhereOn.peek()) { if (e.say) how.toast(e.plain); return; }
  const anchor: AskAnchor | null = await within(identifyEarly({ requestId: `download:${e.rowId}`, tabId: e.tab.id, at: downloadLookFrom(e.at), origin }, how), lookMs);
  if (!askWhereOn.peek()) { if (e.say) how.toast(e.plain); return; }
  if (e.say) how.toast(downloadNote({ name: e.name, page: hostOf(e.tab.url), anchor, agent: !!e.tab.agent }));
  noteDownloadFrom({ rowId: e.rowId, tabId: e.tab.id, name: e.name, pageUrl: e.tab.url, anchor, agent: !!e.tab.agent, private: !!e.tab.private });
  // Round sixty-two (askDownloadMarks.ts): the control that started it keeps a small quiet mark while site information lists it.
  await markDownloadButton(e.tab, e.rowId, anchor, how.run);
}

// Round sixty: a Downloads list row says where it came from (askWhere.ts `downloadOrigins`) for as long as it is in the list. When
// a row is removed, cleared or pushed out, what was kept for it goes too.
effect(() => {
  const ids = downloads.value.map((d) => d.id);
  untracked(() => endDownloadRows(ids));
});
