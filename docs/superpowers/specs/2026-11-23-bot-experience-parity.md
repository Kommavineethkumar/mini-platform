# Bot experience: parity with the reference products

Date: 2026-11-23. Addendum to `2026-11-23-bot-experience-design.md` and `-plan.md`. Where this file and the design disagree, this file wins.

## Why this exists

The owner asked, after the build had started, to "make sure we have similar experiences like in Grok bot and Open Bot and others". The design had put three things the reference products do under non-goals or follow-ups, on the designer's call. This addendum brings them into the build, and makes the final report answer for every reference pattern by name.

"Open bot" has no single clear match. It is treated here as OpenClaw (own-bot roster, identity resolved on every surface) together with OpenAI's custom GPTs. The pattern numbers below are from section 5 of `audit-sources/audit-4-reference-ux.md`.

## Parity table

| # | Pattern | Best seen in | Status before this addendum | Now |
|---|---|---|---|---|
| 1 | Describe the bot in words and get a draft, plus direct field editing over the same draft | GPTs | Non-goal | **Build (A)** |
| 2 | Live preview beside the editor, nothing saved until you save | Gems, GPTs | In the design | Build as designed |
| 3 | Version history and restore | GPTs | Non-goal | **Build (C)** |
| 4 | Avatar, name and tagline as the minimum bot | Character.AI | In the design | Build as designed |
| 5 | Greeting as the bot's first words; blank means you speak first | Character.AI | In the design | Build as designed |
| 6 | Starter prompts on the empty chat | GPTs | In the design | Build as designed |
| 7 | One-line goal expanded into instructions | Gems | Follow-up | **Build (B)** |
| 8 | Roster of your bots: working first, then recent, with status and last-chat preview | OpenClaw | In the design | Build as designed |
| 9 | Pick a bot, with its avatar, when starting a new chat; many chats per bot | OpenClaw, GPTs, Grok | Not covered | **Picker: build (D). Many chats per bot: assess only (E)** |
| 10 | `@`-mention to bring a bot into a thread | GPTs | Exists today | Keep; avatar added in Phase 2 |
| 11 | One menu for edit, duplicate, export, delete | GPTs | In the design | Build as designed |
| 12 | Prompt-visibility switch on public bots | Poe | Not applicable | Not built: there are no public bots |
| 13 | Stateful orb whose state survives an emoji or picture override | ChatGPT voice, OpenClaw | In the design | Build as designed |

Not built, and to be stated plainly in the final report: Grok's animated 3D companions with voice; a public store, ratings and share links.

## What to add

### A. Describe your bot (pattern 1)

At the Start step of the create flow, beside templates and blank: a field "Describe your bot" taking a sentence or two. Submitting it makes one model call that returns a draft: name, tagline, role, instructions, greeting, starters. The draft fills the same form state the manual steps edit, and the live preview updates. Every field stays editable. Nothing is saved until Create.

- Must degrade honestly: with no model available, or when the call fails or returns something unusable, show a plain message and leave the form as it was. The manual path never depends on it.
- The returned draft goes through the same validation and limits as typed input. Never trust its shape.
- A second description replaces only fields the person has not edited by hand, or asks first.
- Tests use a stubbed model: success, failure, malformed reply, over-limit values.

### B. Write the instructions for me (pattern 7)

Beside the instructions field, in the create flow and in the Studio's Behaviour tab: an action that expands the role or a one-line goal into full instructions. Same call path and the same failure rules as A. It replaces the field only after showing the result with Keep and Discard.

### Constraint on A and B

Use the app's existing way of making a one-off model call. Do not edit the files the plan lists under "Stay off these files". If no one-off call is possible without editing them, do not work around it: stop, record exactly what is missing, build the interface against a small adapter with a clear "not connected" state, and say so in the report.

### C. Version history (pattern 3)

Each save of a bot's settings or identity keeps a snapshot: when, and the settings as they were. Keep the last ten, under a KV key of its own registered in `convKeys` so it is deleted with the bot, and size-capped so it can never push a write over the host's limit. The Studio's Profile tab gets a History list (when, and which parts changed in plain words) with Restore. Restoring is itself a new version, so it can be undone. The picture is not versioned. History does not travel in packs.

### D. Pick a bot when starting a chat (pattern 9, first half)

The screen shown when no conversation is open (the hero) gets a "Your bots" row: each bot's avatar in its live state with its name, most recently active first, opening that bot's chat. It is absent when there are no bots. This is in addition to the Bots home.

### E. Many chats per bot (pattern 9, second half): assess, do not build

In the reference products a bot is something you start many chats with. Here a bot is one conversation, and its triggers, memory, ledger and mail address hang off that conversation's id. Changing that touches the engine, which the design rules out.

Do not build it. In the final report give the owner what he needs to decide: what is keyed by the conversation id today, the smallest honest version (for example a "Start fresh" that keeps the bot and its memory but begins a new transcript, if that is cheap), what a full version would take, and your recommendation.

## Where these go in the plan

- A, B and D: with Phase 4 (creating a bot) and Phase 5 (Bots home). B's Studio half goes with Phase 6b.
- C: with Phase 6, as its own sub-phase.
- E: written up in Phase 8.

## Added to "done" in Phase 8

The final report includes the parity table above with a last column filled in for every row: built, partly built or not built, and the evidence (which test, which screenshot) or the reason.
