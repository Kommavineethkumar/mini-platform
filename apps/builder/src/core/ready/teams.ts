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
  { id: "support", name: "Support", group: "Team", find: "customer service helpdesk tickets inbox complaints questions answers replies faq knowledge base canned response", icon: "headset",
    text: "For a few people who answer customers together: each request with who asks, what they wrote and who answers, the longest wait first, all that was said with a box to reply in, saved answers that everybody can use in a reply, and a page with how many came in each week, what they were about and how soon the first reply went out.",
    has: ["Who waits for an answer, the longest first", "Saved answers that fit, one press from a reply", "How many each week, and what they are about"],
    next: ["Add the product each request is about", "Let me attach a picture to a reply", "Show which hours of the day are the busiest"] },
  { id: "access", name: "Access desk", group: "Team", find: "permissions rights accounts login systems licence key card it helpdesk approve approval audit review offboarding leaving", icon: "key",
    text: "Keep who has access to what: people ask for a system with a reason, the one who looks after it approves or sends it back, somebody sets it up by hand, and it is on the list of the person. When somebody leaves, everything they have goes on a list to take away. Go through all of it in a review now and then.",
    has: ["Ask, a yes from the right person, then set up", "Somebody leaves: all they have, in one list", "A review of every line, with who said keep"],
    next: ["Let two people have to say yes for a system", "Start with a usual list for each kind of job", "Show which system has the most people on a chart"] },
  { id: "interviews", name: "Interviews", group: "Team", find: "hiring team panel candidate feedback scorecard recruit job applicant decision offer hire interview", icon: "chat",
    text: "Hire somebody together: each job has who decides and what we look for, each candidate has interviews with a person and a time, and after each one that person says yes or no and why. Show who still has to answer, decide with a reason, and keep who has to be told.",
    has: ["Everybody says what they think before they see the others", "An offer or Not now, with who decided and why", "The next candidate gets the same interviews"],
    next: ["Add the questions we ask in each interview", "Count how candidates found us on a chart", "Add a short task that candidates send back"] },
];
