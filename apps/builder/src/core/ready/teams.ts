// The ready-made apps made for a team from the first minute: several people use one at the same time, each part has a person, and each
// says who did what. Their pages share together.ts. As tools.ts, small, because Start loads it with its first frame.
import type { ReadyApp } from "./index";

export const TEAMS: readonly ReadyApp[] = [
  { id: "launch", name: "Launch check", group: "Team", find: "go no go release ready checklist readiness ship publish rollout sign off approve product", icon: "rocket",
    text: "A launch check for our team: each launch has a day and areas with a person each, who say Ready, or Not ready and what is missing. Show how many are ready and the days to go, decide go or no go with a reason, and start the next launch with the same areas.",
    has: ["Each area says Ready, or what is missing", "Go or no go, with who decided and why", "The next launch starts with the same areas"],
    next: ["Add a link to the proof beside each area", "Let two people have to say Ready for an area", "Show which area was late most often"] },
  { id: "starters", name: "New starters", group: "Team", find: "onboarding new hire joiner first day week buddy welcome checklist employee colleague", icon: "hire",
    text: "Help new people start well: for each one the first day, a buddy and a lead, and the usual steps before the first day, on it, in the first week and in the first month, each with who does it and a date. Moving the first day moves what is still to do.",
    has: ["The usual steps, with a person and a date each", "The way through the first month, day by day", "Another first day moves what is left to do"],
    next: ["Have a usual list for each kind of job", "Add a short note after each week", "Let the new person write what was missing"] },
  { id: "incident", name: "Incidents", group: "Team", find: "outage down broken status page emergency problem on call postmortem support it disruption", icon: "alarm",
    text: "For when something stops working: say what is wrong and who leads, move it from looking into it to over, write updates that everybody reads, count how long it takes and when the next word is due, copy a text for customers, and keep what to do after.",
    has: ["How long it takes, who leads, and what is known", "A short text for customers to copy", "What to do after, with who and by when"],
    next: ["Show which part breaks most often on a chart", "Add a list of who to call for what", "Let me attach a picture to an update"] },
  { id: "runsheet", name: "Event day", group: "Team", find: "run sheet running order schedule programme timeline wedding fair conference workshop volunteers show", icon: "flag",
    text: "The plan of an event minute by minute for everybody who helps: what is on now and next with the time left, who does it and where, move everything that is still to come when it runs late, tick off what is done, print it and copy it.",
    has: ["What is on now and next, with the time left", "One press moves the rest when it runs late", "Your own parts, with a reminder before each"],
    next: ["Add a phone number to each person", "Show the plan of each place side by side", "Add a list of what to bring"] },
];
