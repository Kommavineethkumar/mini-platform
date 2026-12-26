// The picture beside setup: a drawing of Mini's window that fills in with what the person chooses. The name is the one being
// typed, the apps are the ones picked, and each step shows the part of Mini it is about: home, a team, a web page, the apps,
// the Agent asking first. It is one picture for all of setup, so what changes in it is what the choice changed.
// The owner chose a drawn window here (docs/DECISIONS.md, D153) over the earlier rule against one. It stays a drawing: sample
// words, no controls, hidden from screen readers and out of reach of the pointer and the focus. The real, locked sidebar
// beside the page shows the same name and apps (state/setupDraft.ts), and the steps say everything in words.
import { MONTHS, sayDate, WEEKDAYS } from "@mini/sdk/days";
import type { ComponentChildren } from "preact";
import { Icon } from "@mini/kit";
import type { Start, Step } from "./logic";

export interface PreviewApp { id: string; name: string; art: ComponentChildren; state: "on" | "busy" | "off" }
export type PreviewView = "home" | "team" | "page" | "apps" | "agent" | "goal";
/** The goal in hand on the last step: the app or two it opens, side by side. */
export interface PreviewGoal { id: string; panes: { id: string; name: string; art: ComponentChildren }[] }

/** What the window shows at a step: the thing the step decides. */
export function previewView(step: Step, start: Start, installing: boolean): PreviewView {
  if (step === "engine") return "page";
  if (step === "apps" || (step === "done" && installing)) return "apps";
  if (step === "model") return "agent";
  if (step === "account" || step === "managed" || step === "portal") return "team";
  if (step === "welcome" && start !== "me") return "team";
  return "home";
}

/** The greeting the home page opens with, by the hour. */
export const greeting = (hour: number) => (hour < 5 || hour >= 18 ? "Good evening" : hour < 12 ? "Good morning" : "Good afternoon");

/** An app's picture at the drawing's size. A stand-in tile (the picture is still loading) keeps its place and is not drawn. */
const Art = ({ children }: { children?: ComponentChildren }) => <span class="onb-win-art">{children}</span>;

export function Preview({ view, name, apps, goal, now = new Date() }: { view: PreviewView; name: string; apps: PreviewApp[]; goal?: PreviewGoal; now?: Date }) {
  const art = (id: string) => <Art>{apps.find((a) => a.id.endsWith(`.${id}`))?.art}</Art>;
  const picked = apps.filter((a) => a.state !== "off");
  return (
    <div class="onb-scene" data-view={view} aria-hidden="true">
      <div class="onb-win">
        <div class="onb-win-side">
          <div class="onb-win-name"><i /><span>{name.trim() || "Personal"}</span></div>
          <div class="onb-win-find"><Icon name="search" size={12} /><span>Search, open or ask</span></div>
          <div class="onb-win-pins">{(view === "apps" ? picked : picked.slice(0, 8)).map((a) => <span key={a.id} data-state={a.state}><Art>{a.art}</Art></span>)}</div>
          {view === "page" && <div class="onb-win-tabs"><b>Weekend plans</b><span>Recipes to try</span><span>News</span></div>}
        </div>
        <div class="onb-win-main" key={goal ? `${view}:${goal.id}` : view}>
          {view === "home" && (
            <>
              <h2>{greeting(now.getHours())}</h2>
              <small>{sayDate(now.getDate(), MONTHS[now.getMonth()] ?? "", undefined, WEEKDAYS[now.getDay()])}</small>
              <div class="onb-win-ask">{art("agent")}<span>Ask the Agent to do something</span></div>
              <div class="onb-win-list">
                <div>{art("notes")}<span>Questions for the design review</span></div>
                <div>{art("browser")}<span>Compare three hosting plans</span></div>
                <div>{art("terminal")}<span>Start the project</span></div>
              </div>
              <div class="onb-win-apps">{picked.slice(0, 8).map((a) => <span key={a.id}><Art>{a.art}</Art><em>{a.name}</em></span>)}</div>
            </>
          )}
          {view === "team" && (
            <>
              <h2>Your team</h2>
              <small>Everyone you work with, in one place.</small>
              <div class="onb-win-list people">
                {([["M", "Maya", "Launch plan"], ["J", "Jonas", "Design review"], ["A", "Aisha", "Hiring notes"], ["T", "Tomás", "Weekly report"]] as const).map(([i, who, on], k) => (
                  <div key={who}><i style={{ "--k": k }}>{i}</i><span>{who}</span><em>{on}</em></div>
                ))}
              </div>
              <div class="onb-win-list">
                <div>{art("teamboard")}<span>Board</span><em>12 tasks</em></div>
                <div>{art("notes")}<span>Shared notes</span><em>8 notes</em></div>
              </div>
            </>
          )}
          {view === "page" && (
            <div class="onb-win-web">
              <div class="onb-win-bar"><Icon name="left" size={13} /><Icon name="right" size={13} /><span><Icon name="lock" size={12} />Weekend plans</span></div>
              <div class="onb-win-doc"><b /><i /><i /><i class="short" /><div><u /><u /></div><i /><i class="short" /></div>
            </div>
          )}
          {view === "apps" && (
            <>
              <h2>Your apps</h2>
              <small>{picked.some((a) => a.state === "busy") ? "Mini is putting them in place." : picked.length ? "They appear here as you pick them." : "None picked yet. You can add some later."}</small>
              <div class="onb-win-apps all">{picked.map((a) => <span key={a.id} data-state={a.state}><Art>{a.art}</Art><em>{a.name}</em></span>)}</div>
            </>
          )}
          {view === "goal" && goal && (
            <div class="onb-win-panes">
              {goal.panes.map((p) => <div key={p.id}><b><Art>{p.art}</Art><span>{p.name}</span></b><i class="head" /><i /><i /><i class="short" /><i /><i class="short" /></div>)}
            </div>
          )}
          {view === "agent" && (
            <div class="onb-win-chat">
              <p class="you">Tidy up this week's notes</p>
              <p>I found 6 notes from this week. Two say the same thing, so I'd join them.</p>
              <div class="onb-win-asks">
                <span>{art("notes")}<b>Change 2 notes?</b></span>
                <small>The Agent asks before it changes anything.</small>
                <div><i class="go">Allow</i><i>Not now</i></div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
