// A request reads "<app> wants to <title> (<app>)" (crates/mini-host/src/app_words.rs, which lowers the first letter), so an
// action's title is what it does, verb first, in sentence case: "Start a focus block", not "Session start". Held for the apps a
// person meets every day.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const APPS = ['focus', 'schedule', 'notes', 'teamboard', 'capital', 'checkin', 'dashboard'];
/** The verbs these titles start with. A new one is added here once "wants to <verb> …" was read aloud. */
const VERBS = new Set(('Add Apply Approve Back Bring Cancel Change Check Close Comment Complete Copy Count Create Delete Draft End Export Find Finish Free Import Join Keep List Make Move Name Pause Plan '
<<<<<<< HEAD
  + 'Post Prepare Preview Put Read Refresh Remind Remove Rename Replace Restore Resume Review Run Save Say Schedule Search Share Show Start Suggest Sum Take Tick Turn Update Write').split(' '));
=======
  + 'Post Prepare Preview Put Read Refresh Remind Remove Replace Resize Restore Resume Review Run Save Say Schedule Search Share Show Start Suggest Sum Take Tick Update Write').split(' '));
>>>>>>> origin/main
/** Capitals that belong to a name. */
const NAMES = new Set(['Agent', 'Board', 'Dashboard', 'Markdown', 'PDF', 'Portfolio', 'Schedule', 'To-dos', 'Trash']);

for (const app of APPS) test(`${app}: every action's title reads well after "wants to"`, () => {
  const { actions } = JSON.parse(fs.readFileSync(new URL(`../apps/${app}/manifest.json`, import.meta.url), 'utf8'));
  for (const { id, title } of actions) {
    const [first, ...rest] = title.split(' ');
    assert.ok(VERBS.has(first), `${id}: "wants to ${title}" does not start with a verb (a new one goes in VERBS)`);
    assert.ok(!/[.!]$/.test(title), `${id}: "${title}" ends like a sentence of its own`);
    for (const w of rest) assert.ok(!/^[A-Z]/.test(w) || NAMES.has(w.replace(/'s$/, '')), `${id}: "${title}" is not in sentence case (${w})`);
  }
});
