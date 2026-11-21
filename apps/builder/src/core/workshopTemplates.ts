// The templates a team member can start from in the Workshop, each with the synthetic fixture the author runs it on.
// Fixture data is made up: nothing here is read from the person's workspace.
import { appFromTemplate, type Fixture } from "./workshop";
import type { Draft } from "./types";

export interface WorkshopTemplate {
  /** The Builder blueprint it is made from. */
  blueprintId: string;
  appId: string;
  title: string;
  description: string;
  fixture: Fixture;
}

const ITEMS = [
  { title: "Login loops on Safari", impact: 5, effort: 2 },
  { title: "Typo on pricing page", impact: 1, effort: 1 },
  { title: "Export times out", impact: 4, effort: 4 },
];

export const TRIAGE_FIXTURE: Fixture = {
  name: "five synthetic tickets",
  steps: [
    { action: "triage.score.v1", input: { items: ITEMS } },
    { action: "triage.save.v1", input: { items: [ITEMS[0]] } },
  ],
};

export const WORKSHOP_TEMPLATES: readonly WorkshopTemplate[] = [
  {
    blueprintId: "triage",
    appId: "com.support.triage",
    title: "Support triage",
    description: "Rank this week's support tickets by impact over effort.",
    fixture: TRIAGE_FIXTURE,
  },
];

export const templateById = (appId: string): WorkshopTemplate | undefined => WORKSHOP_TEMPLATES.find((t) => t.appId === appId);

/** The team's own copy of a template, ready to run and submit. */
export function draftFromWorkshopTemplate(t: WorkshopTemplate, version = "1.0.0", teamName = "Support team"): Draft {
  return appFromTemplate(t.blueprintId, {
    id: t.appId,
    name: t.title,
    description: t.description,
    publisherId: "team",
    publisherName: teamName,
    version,
  });
}
