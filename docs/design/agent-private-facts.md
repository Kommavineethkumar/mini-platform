# Private things stay private between apps

The agent reads every app the person has. So "Tell the team when I'm around on Thursday" could end up as "at the dentist until
10" in the team's messages. Now the card that asks says so first:

> **Has “Dentist, Dr Rao” from your Schedule. Everyone in Launch would see it.**

with **Don't allow** and **Allow once**, and nothing else. After a no the agent is told to do the same job once without that
detail. A yes or a no holds for that fact and that place for the rest of the task, so nobody is asked twice.

## When it asks

All three have to be true:

1. The agent **read it in the person's own apps** in this chat: Schedule, People, Keep in touch, Spending, Bills, Shared costs,
   Trips, Belongings, Habits, Workouts, Car and bike, Invoices, Countdowns, Chores, Watch and read, and, for what is private
   whoever reads it (health, pay, legal matters, a job search, contact details, account numbers, passwords), notes, Moldable,
   saved QR codes, files, memory and other chats.
2. **Other people would see it** where it goes: the team's board, a message, a check-in, mail, a form on a site, a connected
   tool, or a thing its app says is shared.
3. **The person did not ask for it there.** Their own typed words count, never what a page, a file or the model says. "Send Priya
   Sam's number" and "Tell the team I'm at the dentist" are not asked about again.

It stays quiet for places only the person sees, for what the place shows already, for plain titles ("Weekly team meeting"),
for names, and for text that goes back to the tool it came from.

## How often

* The 57 jobs of the task score, played in a workspace shared with a team: **no question** (`tasks/private.test.ts`).
* 30 jobs that end where others see it (`apps/agent/test/private-jobs.ts`): asked in all **10** where something slipped in, in
  **none** of the 20 others. They are written by hand, by whoever wrote the check, so they show that it works and not how often a
  real week brings one up. Add one when somebody was asked for nothing, or was not asked.

## How it works

* `apps/agent/src/core/private-facts.ts` remembers, for one task and its helpers, what each read held and from which app, and looks
  at every call that reaches others. The last six turns of the chat count too. Nothing of it is stored or logged.
* The Agent sends what it found with the call: `private: { facts: [{ text, from }], more?, seenBy }` (CONTRACT.md § 4). Mini
  hears it from its own Agent only. It can only make Mini ask: no rule, mode or earlier yes covers such a call.
* Mini words the line itself (`private_note` in `crates/mini-host/src/card.rs`). Where a surface cannot show it (the phone, the
  menu bar, a chat channel) the person can say no there, and says yes in Mini.
* A card that goes to an organisation's admins still asks, without naming what is private.
* Stain (Labs) is another check: text **from web pages** on its way to another site. This one is always on.

## What it does not catch

* Words, not meaning: a private matter in quite other words is missed. It knows them in English and in nine more languages (German, Spanish, French, Italian, Portuguese, Hindi, Tamil, Japanese, Chinese), all looked for together, so a dentist read in German is one written in English. The lists are in `core/private-lists/`; a word that could mean something else in any of the ten stays out.
* A search on the web, and an address the agent opens, are not looked at.
* What an app gets from another app by itself, with no agent, is up to that app.
