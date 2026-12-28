// Lightweight `mini.collab` facade: handles scope tracking synchronously (~2 KB) and dynamically imports `./collab`
// (108 KB room sync engine + outbox) only when an app actually calls `mini.collab.room(...)`.
import { personalCollabScope } from "@mini/types";
import type { CapCaller } from "./caps";
import type { CollabAccess, MiniCollab } from "./collab";
import { createCollabScopeState } from "./collabScope";
import { CollabError } from "./errors";

export function makeCollabLazy(c: CapCaller, a: CollabAccess): MiniCollab {
  const { scope, teamScope, teamSubs, refine, host } = createCollabScopeState(c, a);
  return {
    scope,
    teamScope,
    onScope: host.onScope,
    async room(name, opts) {
      a.init();
      const [{ createCollabRoom }] = await Promise.all([import("./collab"), refine()]);
      if (opts?.scope !== "team") return createCollabRoom(host, name, opts);
      const initial = teamScope();
      if (!initial) throw new CollabError("collab_offline", "The team scope is not available.");
      const currentTeam = () => {
        const now = teamScope();
        return now && now.key === initial.key && now.self?.id === initial.self?.id
          ? now
          : personalCollabScope(initial.workspaceId);
      };
      return createCollabRoom(
        {
          ...host,
          scope: currentTeam,
          onScope(cb) {
            const notify = () => cb(currentTeam());
            teamSubs.add(notify);
            return () => {
              teamSubs.delete(notify);
            };
          },
        },
        name,
        opts,
      );
    },
    setMode(mode) {
      a.init();
      a.post("collab.mode", { mode });
    },
    who(opts = {}) {
      a.init();
      a.post("collab.who", { ...(opts.item ? { item: opts.item.slice(0, 120) } : {}), ...(opts.ask ? { ask: true } : {}) });
    },
    away({ from, to, words, cover }) {
      a.init();
      a.post("collab.away", { from, to, ...(words ? { words: words.slice(0, 120) } : {}), ...(cover ? { cover: { id: cover.id, name: cover.name.slice(0, 120) } } : {}) });
    },
    keeps(name, waiting) {
      a.init();
      a.post("collab.keeps", { room: name, waiting });
    },
  };
}
