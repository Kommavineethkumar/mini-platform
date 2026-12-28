// "Shown in <team>" on Start: the apps that people in this workspace or project are making and want a look at.
import { ago, Button } from "@mini/kit";
import { faceFrom } from "../core/appIcon";
import type { TeamApp } from "../core/teamApps";
import { FaceTile } from "./AppFace";
import { agoInside } from "./when";
import type { Since } from "./useTeamApps";
import "./TeamApps.css";

export interface Said { all: number; fresh: number; good: number; versions: number; since?: Since }
export interface TeamShelfProps {
  team: string;
  apps: readonly TeamApp[];
  /** How many comments there are on an app, how many of them its maker has not read, how many say that this version looks good, and how many versions are suggested. */
  said: (key: string) => Said;
  /** Its maker looks for someone to carry on with it, and nobody has yet. */
  waits?: (key: string) => boolean;
  /** Its maker builds it together with whoever wants to. */
  built?: (key: string) => boolean;
  /** False for someone who may only look: nothing is asked of them that they can't do. */
  canWrite: boolean;
  onOpen: (app: TeamApp) => void;
  /** Mini's page of all the apps this team made, the shared ones too. Absent outside Mini. */
  onAll?: () => void;
}

/** What a card says under the name: who shows it and when, then what was said about it. What is new since the person last looked is said to be,
 *  and then nothing else is: the rest is one press away, and all of it does not fit a card. */
export function shelfLine(a: Pick<TeamApp, "by" | "mine" | "at">, { all, fresh, good, versions, since }: Said): string {
  const news = Boolean(since?.version || since?.replies);
  const said = a.mine && fresh ? `${fresh} new ${fresh === 1 ? "comment" : "comments"}` : since?.replies ? `${since.replies} new ${since.replies === 1 ? "reply" : "replies"}` : all && !news ? `${all} ${all === 1 ? "comment" : "comments"}` : "";
  return [a.by, `${since?.version ? "new version " : ""}${since?.version ? agoInside(a.at) : ago(a.at)}`, versions && !news ? `${versions} suggested ${versions === 1 ? "version" : "versions"}` : "", said, good && !news ? `${good} ${good === 1 ? "says" : "say"} it looks good` : ""].filter(Boolean).join(" · ");
}

export function TeamShelf({ team, apps, said, waits, built, canWrite, onOpen, onAll }: TeamShelfProps) {
  if (!apps.length) return null;
  return (
    <section class="bd-apps bd-team-shelf" aria-labelledby="bd-team-shelf-h">
      <div class="bd-apps-head">
        <h2 id="bd-team-shelf-h" class="bd-apps-h">Shown in {team}</h2>
        {onAll && <Button size="sm" kind="ghost" title={`All the apps made in ${team}, with those that are ready to add`} onClick={onAll}>See all</Button>}
      </div>
      <ul class="bd-apps-grid">
        {apps.map((a) => {
          const count = said(a.key);
          return (
            <li key={a.key} class="bd-team-card">
              <button type="button" class="bd-app-open" onClick={() => onOpen(a)} title={a.mine ? "Open your app" : canWrite ? `Try ${a.name} and say what you think` : `Try ${a.name}`}>
                <FaceTile face={faceFrom({ id: a.key, name: a.name, ...(a.mark ? { mark: a.mark } : {}) })} size={32} />
                <span class="bd-app-text">
                  <span class="bd-app-title"><span class="bd-app-name">{a.name}</span></span>
                  <span class="bd-app-meta muted small num" {...((a.mine && count.fresh) || count.since?.replies || count.since?.version ? { "data-new": "" } : {})}>{shelfLine(a, count)}</span>
                  {!a.mine && waits?.(a.key) ? <span class="bd-team-card-ask small">{canWrite ? "Can you carry on with this app?" : `${a.by} is looking for someone to carry on with it`}</span> : built?.(a.key) && !a.mine && canWrite ? <span class="bd-team-card-ask small">Build it with {a.by}</span> : (a.question || a.other) && !a.mine && <span class="bd-team-card-ask small">{a.question || "Which of two versions do you prefer?"}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
