// Ready pages to start from, made only of actions the installed apps have. One with fewer than two buttons to offer is not offered.
import { categorizeActions, controllableApps, everydayRank } from "../model";
import type { RemoteAppDescriptor, RemoteSnapshot } from "../protocol";
import { MAX_PAGES, actionStep, buttonOf, openStep, pageOf, type ButtonPage, type PageButton, type PagesDoc, type Step, type Tone } from "./model";

export interface Starter { id: string; page: ButtonPage; says: string }

type Want = { label: string; icon: string; tone: Tone; steps: ([action: string, input?: Record<string, unknown> | null, ask?: string[]] | { open: string })[] };
interface Plan { id: string; name: string; icon: string; tone: Tone; says: string; want: Want[] }

const PLANS: readonly Plan[] = [
  {
    id: "day", name: "My day", icon: "sun", tone: "amber", says: "See today and write things down.",
    want: [
      { label: "What needs me?", icon: "agent", tone: "violet", steps: [["agent.ask.v1", { prompt: "What needs me today? Look at my schedule, tasks and messages, and give me a short list." }]] },
      { label: "Start my day", icon: "sun", tone: "amber", steps: [{ open: "dev.mini.teamboard" }, { open: "dev.mini.schedule" }] },
      { label: "New note", icon: "note", tone: "blue", steps: [["notes.new.v1"]] },
      { label: "Add a to-do", icon: "check", tone: "green", steps: [["notes.todo.add.v1"]] },
      { label: "Add an event", icon: "cal", tone: "red", steps: [["schedule.event.type.v1"]] },
      { label: "Add spending", icon: "bag", tone: "teal", steps: [["spending.add.v1", null, ["text"]]] },
    ],
  },
  {
    id: "focus", name: "Quiet work", icon: "moon", tone: "violet", says: "Start a block of work, and pause it.",
    want: [
      { label: "Focus for 25 min", icon: "clock", tone: "violet", steps: [["focus.session.start.v1", { minutes: 25 }]] },
      { label: "Focus for 50 min", icon: "clock", tone: "blue", steps: [["focus.session.start.v1", { minutes: 50 }]] },
      { label: "Pause", icon: "pause", tone: "amber", steps: [["focus.session.pause.v1"]] },
      { label: "Focus with a note", icon: "note", tone: "green", steps: [["focus.session.start.v1", { minutes: 25 }], ["notes.new.v1"]] },
    ],
  },
  {
    id: "code", name: "Coding", icon: "code", tone: "green", says: "Your terminal, files and the Agent.",
    want: [
      { label: "New terminal", icon: "term", tone: "green", steps: [["terminal.start.v1"]] },
      { label: "Ask about the last command", icon: "agent", tone: "violet", steps: [["terminal.last.ask.v1"]] },
      { label: "New file", icon: "doc", tone: "blue", steps: [["files.create.open.v1"]] },
      { label: "New tab", icon: "globe", tone: "teal", steps: [["browser.tab.new.v1"]] },
      { label: "Set up my desk", icon: "layers", tone: "orange", steps: [{ open: "dev.mini.files" }, { open: "dev.mini.editor" }, ["terminal.start.v1"]] },
    ],
  },
];

function make(want: Want, apps: readonly RemoteAppDescriptor[]): PageButton | null {
  const steps: Step[] = [];
  for (const s of want.steps) {
    if (Array.isArray(s)) {
      const app = apps.find((a) => a.actions.some((x) => x.id === s[0])), action = app?.actions.find((x) => x.id === s[0]);
      if (!app || !action) return null;
      steps.push({ ...actionStep(app, action, s[1] ?? undefined), ...(s[2] ? { ask: s[2] } : {}) });
    } else {
      const app = apps.find((a) => a.id === s.open && a.views.length);
      if (!app) return null;
      steps.push(openStep(app));
    }
  }
  return buttonOf(steps, { label: want.label, icon: want.icon, tone: want.tone });
}

const APP_TONES: readonly Tone[] = ["blue", "green", "violet", "orange", "teal", "pink"];

/** A page for one app: what a person would press first in it. */
export function appPage(app: RemoteAppDescriptor): ButtonPage | null {
  const { topbar, everyday } = categorizeActions(app, {});
  const first = topbar.filter((t) => t.action && !t.topbar.hidden && t.action.sideEffect !== "destructive")
    .map((t) => buttonOf([actionStep(app, t.action!, t.topbar.input && Object.values(t.topbar.input).some((v) => v !== "" && v !== null) ? t.topbar.input : undefined)], { label: t.topbar.title, icon: t.topbar.icon }));
  const have = new Set(first.map((b) => (b.steps[0].kind === "action" ? b.steps[0].actionId : "")));
  const rest = everyday.filter((a) => !have.has(a.id) && everydayRank(a) < 3).map((a) => buttonOf([actionStep(app, a)]));
  const buttons = [...first, ...rest].slice(0, 6).map((b, i) => ({ ...b, tone: APP_TONES[i % APP_TONES.length] }));
  return buttons.length < 2 ? null : pageOf(app.name, { icon: "bookmark", tone: "teal", appId: app.id, appName: app.name, buttons });
}

/** At most `max` pages to start from, the one for the app in front first. What the person has already is not offered again. */
export function starters(s: RemoteSnapshot, front: RemoteAppDescriptor | null, doc: PagesDoc, max = 3): Starter[] {
  const apps = controllableApps(s), out: Starter[] = [];
  if (doc.pages.length >= MAX_PAGES) return out;
  const here = front && !doc.pages.some((p) => p.appId === front.id) ? appPage(front) : null;
  if (here) out.push({ id: "front", page: here, says: `Comes up when ${here.appName} is in front.` });
  for (const plan of PLANS) {
    if (doc.pages.some((p) => p.name === plan.name)) continue;
    const buttons = plan.want.map((w) => make(w, apps)).filter((b): b is PageButton => !!b);
    if (buttons.length >= 2) out.push({ id: plan.id, says: plan.says, page: pageOf(plan.name, { icon: plan.icon, tone: plan.tone, buttons }) });
  }
  return out.slice(0, max);
}
