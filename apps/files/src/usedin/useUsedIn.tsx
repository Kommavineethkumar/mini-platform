// Where a file is used (Labs, `labsUsedIn`): the tabs on the open file, and the line about files that moved while Files was not the
// one moving them (later.ts). With the switch off nothing is asked, read or drawn.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { api } from "../api";
import { useLabSwitch } from "../labSwitch";
import { stillThere } from "../openPlaces";
import type { AppUses } from "./client";
import { followMoves, onFollowed, sayWith, USED_KEY, usesClient } from "./host";
import { IndexTabs } from "./IndexTabs";
import { LATER_KEY, placesMoved, readLater, stillTrue, type Later } from "./later";
import { offerWords } from "./words";

/** The arrow keys walk the list with the preview following: a file only passed by is not asked about. */
const REST_MS = 150;

export interface UsedInHost {
  /** The file on screen in the preview, or nothing. */
  file: string | null;
  workspace: string | undefined;
  hasFolder: boolean;
}

export function useUsedIn({ file, workspace, hasFolder }: UsedInHost): { /** At the foot of the preview. */ tabs: ComponentChildren; /** Under the list. */ offer: ComponentChildren } {
  const on = useLabSwitch(USED_KEY);
  const [found, setFound] = useState<{ file: string; workspace: string | undefined; apps: AppUses[] }>();
  const [turn, setTurn] = useState(0);
  const [offer, setOffer] = useState<{ workspace: string | undefined; rows: Later[]; words: string }>();

  // Asked again when links followed a move, and when the person comes back from the app where they may have changed them.
  useEffect(() => {
    if (!on) return;
    const again = () => setTurn((n) => n + 1);
    const offs = [onFollowed(again), mini.on("visibility", (visible) => { if (visible) again(); })];
    return () => { for (const off of offs) off(); };
  }, [on]);

  useEffect(() => {
    if (!on || !file) return;
    let live = true;
    const here = () => live && workspace === mini.context?.workspace;
    const timer = setTimeout(() => {
      const heard: AppUses[] = [];
      const show = (apps: AppUses[]) => { if (here()) setFound({ file, workspace, apps: [...apps].sort((a, b) => a.appName.localeCompare(b.appName)) }); };
      // The first time each app shows as it answers; asked again, what is there stays until all of them have.
      const first = found?.file !== file || found.workspace !== workspace;
      void usesClient().used([file], (app) => { heard.push(app); if (first) show(heard); }).then(show);
    }, REST_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [on, file, workspace, turn]);

  // Files moved elsewhere. The list is taken as one: two views of Files never both act on it.
  const take = async (keep: (rows: Later[]) => Later[]): Promise<Later[] | undefined> => {
    const stored = await mini.kv.get<unknown>(LATER_KEY, workspace), rows = readLater(stored, Date.now());
    if (!rows.length || workspace !== mini.context?.workspace) return undefined;
    const left = keep(rows);
    if (left.length === rows.length) return rows;
    const reply = await mini.cap<{ swapped?: boolean } | undefined>("storage.kv", "compareExchange", {
      key: LATER_KEY, expected: { present: true, value: stored }, replacement: left.length ? { present: true, value: left } : { present: false }, expectedWorkspace: workspace,
    });
    return reply?.swapped ? rows : undefined;
  };
  const there = (path: string) => stillThere(path, api.list);
  const look = useRef(async () => {});
  look.current = async () => {
    const rows = await take((all) => all.filter((row) => row.by === "other"));
    if (!rows || workspace !== mini.context?.workspace) { if (!rows) setOffer(undefined); return; }
    const own = await stillTrue(rows.filter((row) => row.by === "person"), there);
    if (own.length) void followMoves(own)?.then((said) => { if (said) mini.ui.toast(said); });
    const others = await stillTrue(rows.filter((row) => row.by === "other"), there);
    const apps = others.length ? await usesClient().used(others.map((row) => row.from)) : [];
    const words = offerWords(apps.map((a) => ({ appName: a.appName, n: a.total, noun: a.noun })), placesMoved(others));
    if (workspace !== mini.context?.workspace) return;
    // Nothing points at them: there is nothing to ask the person.
    if (!words) { setOffer(undefined); if (rows.some((row) => row.by === "other")) await take(() => []); return; }
    setOffer({ workspace, rows: others, words });
  };
  useEffect(() => {
    if (!on || !hasFolder) { setOffer(undefined); return; }
    const run = () => void look.current().catch(() => { /* It waits for the next time. */ });
    run();
    return mini.on("storage.changed", (e) => { if (e.key === LATER_KEY && (e.workspace === undefined || e.workspace === workspace)) run(); });
  }, [on, workspace, hasFolder]);
  const answer = (follow: boolean) => {
    const asked = offer;
    setOffer(undefined);
    if (!asked || asked.workspace !== mini.context?.workspace) return;
    void take(() => []).then((rows) => {
      const links = rows && follow ? followMoves(asked.rows) : undefined;
      if (links) sayWith("Links updated.", links, (words) => mini.ui.toast(words));
    }).catch(() => mini.ui.toastError("The links could not be updated. Try again in a moment."));
  };

  const mine = on && file && found?.file === file && found.workspace === workspace && found.apps.length ? found : undefined;
  return {
    tabs: mine && <IndexTabs key={mine.file} apps={mine.apps} onOpen={(app, use) => mini.ui.openView({ app: app.appId, view: use.open.view, ...(use.open.params ? { params: use.open.params } : {}) })} />,
    offer: on && offer && offer.workspace === workspace && <div class="used-offer" role="status">
      <span>{offer.words}</span>
      <Button size="sm" onClick={() => answer(true)}>Update links</Button>
      <IconButton icon="x" label="Leave them as they are" onClick={() => answer(false)} />
    </div>,
  };
}
