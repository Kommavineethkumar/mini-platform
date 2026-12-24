# People: your own contacts

People keeps the person's own contacts on their device: names, ways to reach them, what the person wants to remember, and the
days that matter. It is not the member list of an organisation (Portal keeps that) and not the Agent's memory.

## Rules it is held to

1. **On this device, in every workspace of the person's.** Contacts are kept in `storage.person`, one key per contact
   (`p/<id>`). They are never sent to a portal, a site or a model. People declares no `net.fetch`, no `model` and no `portal.api`.
2. **Nothing is guessed or gathered.** People never looks anyone up, never fills a card from mail, messages or the web, and never
   works out how close two people are. Every value was typed, pasted or imported by the person.
3. **The Agent has no standing access.** Every action refuses a caller that is an agent, or any app but People itself (and the
   person, and Mini drawing People's own widget and launcher screen). Letting the Agent read contacts is the person's decision
   and is not built. The widget with the coming days is read by Mini, People and the person's Dashboard only: an app marked
   `audience: "person"` does not show its widgets to other apps (widgetrt.rs `person_gate`).
4. **Every change can be taken back.** An import, a merge, a removal or an edit is one change with one Undo. The last ten are
   kept for 30 days under More, Recent changes; after that a removed card is gone for good.
5. **A look before a write.** An import and a merge show what will be kept before anything is written.
6. **Every "same person" says why.** Same email, same phone number, or same name. No scores.

## The screens

- **List and page.** People on the left by letter, the open person on the right. One column in a narrow pane.
- **Add someone** is the one main button. It opens one box: type or paste what you know ("Asha Rao, asha@example.com, 4 May"),
  or a whole email signature, and each piece is marked as what it was read as before it is saved.
- **Add to People, from anywhere in Mini.** Text selected on a page, in a mail, a note or a PDF can be sent here (`share.text`),
  and so can a contacts file (`share.file`, for `.vcf` and `.csv` only, so it does not stand on every file). Text opens in the Add
  box, a file in the look before an import. Both go to the view, never to an action: nothing is kept before the person presses
  the button there, and an agent gains nothing. What arrives is another app's word, so `core/handed.ts` checks it first.
  Something half done stays: text that arrives while the Add box or its form is filled in waits above it with three answers
  (add it to this person, start over with it, leave it out), and an import being looked over is finished first. A file must come with what is
  in it: People cannot read the workspace, so for a path alone it asks the person to choose the file. The shell drops the
  hand-off from the pane once People has it (`ui/shell/src/state/agentHandoff.ts`), so it is not opened again after a restart.
- **Same person?** Two cards lean against each other on a tray; pressing Merge settles them into one, with Undo.
  The idea of the tray and the leaning sheets is from "Document Merge Interaction" by Divyansh, seen on vibrant.design.
- **Together.** On a person's page: the next meeting, past meetings, the notes that name them and the open tasks, read from
  Schedule, Notes and Board when the page is open. Each row says why it is there. Nothing of it is stored.

## Turning it on

People is in the Library and is not one of the apps a new Mini starts with, so it is off until the person gets it.

## The parts and what they promise each other

`src/types.ts` holds the shapes. Everything under `src/core/` is pure: no SDK, no DOM, no clock of its own (the day and the
time come in as arguments).

| File | Exports |
| --- | --- |
| `core/vcard.ts` | `readVcard(text, fileName): FileRead`; `writeVcard(people: Contact[]): string` (3.0, which Apple, Google and Outlook all read; folded, one file) |
| `core/csv.ts` | `readCsv(text, fileName): FileRead` (Google, Outlook and Apple exports, and any file with plain headings) |
| `core/file.ts` | `readContactsFile(bytes: Uint8Array, fileName): FileRead` (finds the text encoding, then which kind it is) |
| `core/clean.ts` | `cleanDraft(value: unknown): Draft` (checks every field, throws a plain sentence); `emptyDraft(name?): Draft`; `newId(random: () => number): string` |
| `core/keys.ts` | `emailKey(s)`, `phoneKey(s)`, `nameKey(s)`: what two cards are compared by; `initialOf(contact)` for the list's letters |
| `core/same.ts` | `samePairs(people, notSame: string[]): SamePair[]`; `pairKey(a, b): string`; `mergeOf(keep: Contact, drop: Contact): Draft`; `planImport(drafts, people): ImportPlan` |
| `core/typed.ts` | `readTyped(text, today: string): TypedRead` |
| `core/handed.ts` | `readHanded(intent, data): Handed \| null` (what another app sent: text, a file already read, or why not) |
| `core/days.ts` | `coming(people, today: string, within: number): Coming[]`; `dayWords(day: YearDay): string`; `whenWords(c: Coming): string` |
| `core/find.ts` | `findPeople(people, query): Contact[]` (names, nicknames, companies, tags, numbers and addresses; every word must match) |
| `core/together.ts` | `gather(contact, sources, now): Together` from what the three apps answered |
| `client.ts` | the view's typed calls to the worker, and `loadTogether(contact)` |
| `worker.ts` | the actions in `types.ts` |
