# Set up by talking (Labs)

After a design post: devlooper's "Set up with Agent", where a new project is set up in a short conversation while a card beside it fills in field by field, every field stays editable, and the project then opens on its config with a note that it was set up in the conversation.

## In Mini

Builder, behind the Builder setting `labsSetupTalk` (Settings › Labs › "Set up by talking"), off by default.

- With the switch on, the "Describe what to build" bar gets a **Set up by talking** button.
- The conversation asks one thing at a time, with suggested answers as chips: what the app should do, its name, where it shows up, which sites it may reach (only for a blueprint that reaches the network) and who publishes it.
- The **Your app** card beside it fills in as each answer lands and counts them ("3 of 5"). Every row has a change button; a change on the card counts as that question's answer, and the conversation moves on.
- **Running now**: from the first answer, the app the talk is making already runs in Builder's live preview under the card, and changes with each answer (a new name, another surface, another blueprint). This is Mini's own turn on the reference: Builder never shows an empty state, so the app is alive before it exists. It runs in the same sandboxed preview as Compose, and nothing is saved.
- **Create app** applies the draft the same way an accepted "Draft with Agent" proposal does (the project that was open stays saved under its own blueprint). Nothing touches the project before that. The project opens in Compose with a "Set up in the conversation" note and a **Looks right** button.
- **Cancel** and **Use the form instead** leave the project as it was.

## Limits

- The first answer is read by `planFromPrompt`, or by Mini's agent through the same read-only, dry-run `agent.ask.v1` call "Draft with Agent" already makes, and checked by `parseAgentPlan`. The agent only picks among Builder's blueprints and words. It never writes code or permissions: the app asks for exactly its blueprint's permissions, which the card lists.
- Later answers are read by Builder itself, not the agent.

Code: `apps/builder/src/core/setupTalk.ts` (pure), `apps/builder/src/ui/SetupTalk.tsx`.
