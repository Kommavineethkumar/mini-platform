# People: your own contacts

People keeps the person's own contacts on their device: names, ways to reach them, what the person wants to remember, and the
days that matter. It is not the member list of an organisation (Portal keeps that) and not the Agent's memory, and it does not
say when to talk again: Keep in touch does ("How it lives beside Keep in touch").

## Rules it is held to

1. **On this device, in every workspace of the person's.** Contacts are kept in `storage.person`, one key per contact
   (`p/<id>`). They are never sent to a portal or a site, and to a model only when the person asks Mini's Agent something that
   needs a contact: then the asked fields of that one person (rule 3). People declares no `net.fetch`, no `model` and no
   `portal.api`. While a person's page is open, other apps on the device are asked about them by name or email (Together, Keep in
   touch); the only thing given to another app to keep is who the person adds to Keep in touch, on their press and after the page
   has said what goes.
2. **Nothing is guessed or gathered.** People never looks anyone up, never fills a card from mail, messages or the web, and never
   works out how close two people are. Every value was typed, pasted or imported by the person.
   A photo is one too: it is never looked up by name or email, and a link to one in a file is not opened.
3. **The Agent looks one person up when it is asked, and that is all.** Mini's owner decided this: only when the person asks, and
   what is found goes to their AI model for that question. It is one action, `people.lookup.v1`: in the person's own chat, one
   contact, only the asked fields, which can be what Keep in touch and Schedule have on that same person. Not by itself, not in the background, no writing, no list of everyone, and no other agent or
   app. Every other action refuses a caller that is an agent, or any app but People itself (and the person, and Mini drawing
   People's launcher screen and its list of people, which gets names and which details exist, and one
   detail on a press). See "Asked by the Agent".
4. **Every change can be taken back.** An import, a merge, a removal, an edit or a tag on several people is one change with one Undo. The last ten are
   kept for 30 days under More, Recent changes; after that a removed card is gone for good.
5. **A look before a write.** An import and a merge show what will be kept before anything is written.
6. **Handing on a card is the person's own act, on the screen.** A code holds only what is ticked under it. Nothing is sent
   and there is no link. What the person wrote under About, tags, nicknames and named days can never go in, and are not offered;
   an address and a birthday are offered and start off.
7. **Every "same person" says why.** Same email, same phone number, or same name. No scores.
8. **Another app gets one name, when the person picks it.** Mini's owner decided this for Schedule and Shared costs, and for no other app:
   they may use a contact the person picks and get only that person's name. They can't list, search or keep the rest. See "Picked from
   another app". A third app is a new decision.

## The screens

- **List and page.** People on the left by letter, the open person on the right. One column in a narrow pane.
- **Order.** Under the list's More: first name, last name, company, or added last, kept on this device. See "The orders of the list".
- **Cards to complete.** "Find cards to complete…" under the same More opens a page with what is missing and how often: a phone or
  email, a birthday, more than a first name, a country code on a number. A line narrows the list to those cards, with one chip
  above it that says so and an x that ends it. Saving a card so that it no longer belongs opens the next, with "3 left", and the
  end is said in the list. It never shows by itself: no badge, no score, no percent. Only what is missing is said, never what it
  might be.
- **Everyone from one company.** Pressing the company under a name shows them in the list with the same chip, when there are
  two or more.
- **Coming up.** One quiet line above the list names the next birthday or other yearly day on the cards in the next two weeks;
  it opens the days of the next month, which is also what stands beside the list while no one is open.
- **Add someone** is the one main button. It opens one box: type or paste what you know ("Asha Rao, asha@example.com, 4 May"),
  or a whole email signature, and each piece is marked as what it was read as before it is saved.
  A picture pasted or dropped there, or chosen from the round preview, is kept with the card as one change with one Undo. A paste
  that has words too (cells of a spreadsheet) is taken as words.
- **Several people at once.** When what is in the box is plainly a list, a line under it says "This looks like 6 people." with "Look
  at all 6", which opens the look of an import. It is an offer: Save still makes one card. See "Pasted lists".
- **Add to People, from anywhere in Mini.** Text selected on a page, in a mail, a note or a PDF can be sent here (`share.text`),
  and so can a contacts file (`share.file`, for `.vcf` and `.csv` only, so it does not stand on every file). Text opens in the Add
  box, a file in the look before an import. Both go to the view, never to an action: nothing is kept before the person presses
  the button there, and an agent gains nothing. The card of shortcuts beside a selection offers it by name when the text holds an
  email address or a phone number (`ui/shell/src/state/lassoPeople.ts`). What arrives is another app's word, so `core/handed.ts` checks it first.
  Something half done stays: text that arrives while the Add box or its form is filled in waits above it with three answers
  (add it to this person, start over with it, leave it out), and an import being looked over is finished first. A file must come with what is
  in it: People cannot read the workspace, so for a path alone it asks the person to choose the file. The shell drops the
  hand-off from the pane once People has it (`ui/shell/src/state/agentHandoff.ts`), so it is not opened again after a restart.
- **Same person?** Two cards lean against each other on a tray; pressing Merge settles them into one, with Undo.
  The idea of the tray and the leaning sheets is from "Document Merge Interaction" by Divyansh, seen on vibrant.design.
- **Several people.** Cmd or Ctrl and a press, Shift and a press or an arrow, Cmd or Ctrl+A in the list, or "Select people" under
  More. Every row then is a checkbox, and the page's place (in one column, a bar under the list) says how many and who, with Add a
  tag, Copy email addresses, Save as a contacts file and Remove; the rest is under its More. The selection stays while the person
  searches or shows one tag, and says how many it holds that the list leaves out; "all" means what the list shows. A page that was
  open waits behind it with what was being written there. Nothing is sent: addresses are copied, one per person.
- **Show as a code.** Under More on a person's page: a dialog with the card as a code that a phone's camera reads (a short
  vCard, always dark on light), the details in it as tick boxes, "Copy as text" and "Save as a file" with the same details.
  One code holds 271 bytes, the kit's largest and about as dense as a phone reads from a screen; past that a sentence says
  what to leave out. It starts with what fits.
- **This is me.** Under More on a page: marks one card as the person's own. The list's More then has "Show my card", as does
  Mini's launcher; with no card marked, that asks the person to pick or add theirs. The mark and the last ticked details are
  one key (`me`) in `storage.person`, not part of the card, so an edit or an export never touches them. A merge moves the mark
  to the kept card, a removal takes it along, and Undo puts it back unless another card was marked since. A detail that is new
  or has changed since is off until it is ticked.
- **Connected.** On a person's page, a chip for each person who belongs with them and what they are ("Dev Rao, partner"); a press
  opens that person. "Connect someone" is under More until there is one, and then "Add" at the end of the row: find someone here or
  write a name, choose a word, type one, or leave it out. Someone who is only a name has a small menu with "Add Mira as a person".
  See "People who belong together".
- **Their time.** A card can hold where someone is, as a time zone the person chose under Edit, More details, by typing a city or a
  country. Their page then has one line under the name, "10:45 PM there, 3 h 30 min behind you", which says in words when it is
  another day or night there (22:00 to 7:00). With several people selected whose clocks differ, their times stand together with
  an hour that suits everyone: 9:00 to 18:00 at each place and at the person's own, today, or tomorrow when today's is over.
  Never read off a phone number. A city in the card's own address is offered as "Stockholm time?" while editing, and nothing
  is kept before that press. All of it comes from this device's clock and the zones the engine has. It goes into a contacts file, and
  never into a code or to Keep in touch.
- **Your people**, a widget. The people with a star and what time it is for them, the ones it is a good time to call (9:00 to 18:00
  there) first; then one or two added this week, each with "Star". A box adds someone by name, kept exactly as typed, with Undo.
  Every row is private, with no number, email or anything from About; its actions refuse everyone the others refuse.
- **A photo.** The round initials on a page take one: press them (or More, "Add a photo…"), paste a picture while the page is open, or
  drop one. "Change photo…" and "Remove photo" are there after. It then stands wherever the initials did. See "Photos".
- **Reaching them.** A row copies what is on it. Beside a number stand Text and Call, beside an email Write to: plain links
  (`sms:`, `tel:`, `mailto:`) that the device's own apps take, and those ask before anything is sent or dialled. A fax, a code
  such as `*21#` and a number with letters get neither (`dialled` in `ui/device.ts`).
- **Together.** On a person's page: the next meeting, past meetings, the notes that name them and the open tasks, read from
  Schedule, Notes and Board when the page is open. A row says why it is there unless its own line shows the name. An app that is not installed
  is said only under "Where this comes from", and with none of the three the section is not on the page. Nothing of it is stored.
  Events only the person can see are there too: Mini's owner decided this, for that page alone. Schedule finds the ones that name
  the contact itself (`schedule.with.person.v1`, `apps/schedule/src/withPerson.ts`) and gives title, times, host and people, never
  notes or links. It answers People and refuses every other app, the Agent, recipes, bots and guests before it reads anything. People
  asks only while the page is on screen, does not put the answer with the ones it keeps in memory for a minute (`ask.ts`), writes it
  nowhere, and the Agent's lookup never asks for it. With Schedule's setting "Show my event titles in Focus, Capital, Check-ins,
  People and the Dashboard" off, the page says only how many private events it could not match.
- **Keep in touch.** One quiet strip above Together, only while that app is installed and on, and not on the person's own card.

## Picked from another app

In Schedule (People, on an event and on "Ask which time suits") and Shared costs (a new group, and adding a person), the box for names ends in
a small button, "Choose from People". It opens a list over the app: a box to search, up to 40 people, and the line "Schedule gets only the
name you pick." Pressing someone closes it and puts their name in the box.

- **The list is Mini's, not the app's.** The shell draws it (`ui/shell/src/frame/ContactPick.tsx`) and asks `people.pick.v1` as the person, which
  refuses an agent and every app. The app hears one message with one name. It does not hear what was typed, how many people there are, or
  that the list was closed.
- **Who may ask** is `MAY_PICK_CONTACT` in `ui/shell/src/frame/contactPickFrames.ts`, matched with the frame the message came from. The list opens only right after
  a press in that frame.
- **When it is not there:** without People, while presenting or locked, or with someone beside the person, the button is not drawn.
- **The name is a copy.** Changing the card later changes nothing in the other app, and an event or group that is shared shows the name to
  the others there, as a typed one does.

## The orders of the list

Starred people stay on top in each. Selecting, ranges, the keys, search and tags work on the rows as they stand.

- **Last name** is the last word of the name. Titles after it (Jr., PhD), brackets and signs do not count, and "Rao, Asha" is
  under R. Small words go with it: "Maria de la Cruz" is under D, "Anna van der Berg" under V. The name is still shown as it was
  written, and typing a letter in the list looks for a last name first.
- **When there is no telling, the whole name counts**, as it does by first name: one word ("Asha"), an initial at the end
  ("Priya S"), a comma followed by something else, a name that is the card's own company, Vietnamese spelling (family name first), and
  every name with a Tamil, Chinese, Japanese or Korean letter outside brackets, or in another script where the last word is not
  reliably the family name. So 山田 太郎 is under 山 and ப. செல்வம் under ப. It is wrong for a second surname ("Gabriela García
  Márquez" is under M), a Hungarian name, and a Vietnamese one typed without its accents.
- **Company** has a heading for each, by name and not by size: a list by size moves whenever someone is added, and most companies
  have one person. "No company" is last. Case, accents, points and a word for the kind of company at the end (Inc., Ltd, GmbH, Pvt)
  do not make another one, and the heading is written as most cards write it. "Spa" or "Labs" can be the name, so they do. A
  press on a heading selects everyone from there whom the list shows, starred ones too, and a second press lets them go. The
  word "Select" shows on hover and focus; by keyboard it is Shift+Tab from any row of that company.
- **Added last** has the last 7 days, the last 30 days and earlier. "This week" would be one day long on a Monday.
- Only headings and rows in sight are drawn, so 5,000 people with a company each cost what twenty do.

## Pasted lists

- **What is a list.** The To or Cc line of a mail; one person per line, with bullets, numbers, tabs or commas; rows of a spreadsheet, with
  or without headings; signatures with an empty line between them; a contacts file as text. Three lines or more that are nothing
  but whole names count too.
- **When it is unclear, it is one person**, and nothing is said. Each part has to name someone and say how to reach them. So two numbers
  and two emails in a signature, offices by city ("London +44 20..."), "Sales" and "Support", two addresses without a name, and a
  person with their company under them all stay one. Two people with nothing to tell them from that are missed: that costs a
  press, and the other mistake would tear someone apart.
- **Read like a typed line**, by the same code, and never more than the line says. A name stays as written ("Rao, Asha"). First and last
  name in two columns are joined only when the email says so ("asha.rao@"); otherwise the second word goes to About, where it is seen.
- **Nothing goes missing in silence.** The look opens with everyone new in sight, each with what was read, and a check box to leave them
  out. Lines that name no one ("Choir committee:") are quoted there. Closing it goes back to the box with the text still in it.
- **Limits.** The box takes 200,000 characters, a few thousand people, and says so when it is full. One card still reads the first 10,000.
  Text sent from another app may be longer than 10,000 only when it is a list.

## People who belong together

- **Only what the person said.** A connection is chosen, typed, or named in a file they bring in. None is ever suggested, not from
  a surname, an address or a meeting. A name in a file becomes a link to a card only when exactly one person in the file or here
  has that name (and, for a single word, when it is part of nobody else's); otherwise it stays a name.
- **One link, two pages.** It is one record, `link/<id>`, and the id is made of the two people, so there is one at most and the two
  pages cannot drift apart. The other page turns the word round: parent and child; manager and "reports to them"; assistant and
  "assisted by them"; the rest are the same from both sides. The person's own words show only where they were written, and the other
  page has the name alone in its Connected row.
- **Beside the cards, not on them.** Connecting two people writes neither card, so it is never in the way of an edit, and the list
  is read without waiting for links. Since the id says who it is between, one person's links are found from the keys alone.
- **It follows its people.** A merge moves the links to the kept card, whose own word wins; doubles and a link between the two go. A
  removal takes them along and Undo brings them back; if the other person was removed too, the link comes back with the second.
- **Files.** Read from Apple, Google, Outlook, Android and vCard 4.0; written in the contacts file in Apple's form, names only. Never
  in a code to scan or the file saved beside it, and never given to Keep in touch.
- **Search** finds someone by a name on their page that has no card, last, like what is written under About. It does not find people
  through other cards: the row could not say why it is there.

## Photos

- **Made here, small and square.** A PNG, JPEG, WebP, GIF (its first frame) or, where the window can open it, HEIC is known by its bytes,
  never by its name; an SVG is refused. It is drawn again at 256 by 256 pixels at most and 40 KB, as WebP or, where the window cannot
  write that, JPEG, so the place and the camera in the file are left behind. The worker checks kind, size and square again.
- **Cut without asking.** The middle of a wide picture, a bit toward the top of an upright one. There is no step to move or
  zoom it: that would stand in the way each time, and Undo or another picture is one press.
- **A card holds an id, never the picture.** The photo is `photo/<its own id>` and never changes; another photo is another key. So the
  list is read as fast as without photos, and an edit, a merge, a removal and each Undo move an id and copy nothing. A merge
  keeps the kept card's photo, else the other's.
- **Gone when nobody needs it.** A change notes the photos it took off a card (`before/<change>/photos`). Once it can no longer be undone,
  those that no card has are erased with it.
- **Read when seen.** The view asks for the rows in sight and the open page, 40 at most in one call, and keeps the last 300. A
  photo that is missing or cannot be drawn is the initials again.
- **Contacts files.** The reader notes only where a photo stands in the file. The look before an import makes the small ones, two at a time, and
  says how many come and how many could not be read. The button sends them ahead in calls of about 1 MB (`people.photos.keep.v1`),
  since one request holds 8, and the import names them by id: one change, one Undo. Photos that no import took are erased with a
  later change, an hour after. Someone here who has a photo keeps it. A contacts file is written with JPEG, which every
  contacts app reads.
- **Not handed on** in a code or the file saved beside it, to Keep in touch or in the launcher.

## How it lives beside Keep in touch

Two apps know people, and each thing has one home. **People** is who someone is and how to reach them: everyone, their details,
the birthday as a detail of the card, imports, two cards for one person, tags, the code, Together. **Keep in touch** is when to
talk again: how often, the talks, what to remember, gift ideas, what the person promised, the morning reminder. So People has no reminder, no "last
talked" and no widget of days, and Keep in touch knows nothing of People. What joins them is in People, in
`keepintouch-client.ts` and `core/keepintouch.ts`, and needs five actions of Keep in touch.

- **On a person's page** People searches Keep in touch for their name, while the page is on screen, and stores nothing. It is the
  same person when the whole name is the same, whatever the case and accents. With several of that name the birthday tells; when
  it does not, or when the only one has another birthday, the strip says so and offers only Open.
  - *There:* "Last talked 5 December. Say hello every month.", with "We talked today" and "Open".
  - *Not there:* one button, "Add them", beside a line that says what goes: the name, the birthday and the
    other days on the card, and that the Agent can read Keep in touch. A phone number, an email, an address, what is written
    under About and tags never go. A card that has only an email or a number for a name is not offered.
  - *Two of that name here:* when another card in People has the same whole name, the one there may be either's, so it is theirs only
    when the birthday is the same. Else the strip says that it is not clear who is meant, and offers only Open.
  - *Not readable:* it says so with "Try again", and never that the person is not there.
- **Taking it back.** "We talked today" has an Undo. Keep in touch names the way back in its answer, and People follows it only when it is
  exactly `keepintouch.undo.v1`, for this person and with a change; any other action named there is never run. The way back from an
  add is `keepintouch.person.delete.v1`, which can delete anyone there, so People does not ask for it: after "Add them" there is
  "Open", where the person can be taken away, and no Undo.
- **Bring in from Keep in touch**, under More above the list and on the empty page, only while someone is there. On that press
  it reads everyone (200 at most, a few at a time) and opens the look of an import: people are matched with the cards that are
  here, nothing is written before the button, and one Undo takes all of it back. Name, birthday, yearly days, phone number, email,
  address and circles (as tags) come; notes, gift ideas, talks, how the person knows them and dates of one day only stay. Past 200
  the look says how many came, and that the rest can come through Keep in touch's own export.
- **The link is the name.** Nothing is kept about who is who, so someone renamed in one of the two apps is no longer found from
  the other. That is accepted: a kept link would be one more thing to go stale, and Keep in touch would have to know of People.
- Keep in touch keeps a list for each workspace and People one for all, so the strip shows the list of the workspace that is open.

## Asked by the Agent

"What is Asha's number?", "where does Ravi live?", "what time is it for Mei?", "whose number is this?". The step reads "Look someone
up in People · Asha Rao" in the run, and is in Activity like every action.

**How People's worker gets to the cards.** `storage.person` answers only the app whose store it is (`owner` in
`crates/mini-host/src/personscope.rs`), and while People's worker runs an action for the Agent, the Agent is the caller. For this one
action the host lends the store: see "What the host lends".

**What is said** (`core/lookup.ts`)

- *One fits:* the name and the asked fields, and which of them the card has not. With no field: where they work and which kinds
  of detail there are. Photos, the star, named days, the nickname and where a card came from are never said.
- *Several fit:* how many, and the names and work of five, to ask the person which. For one or two letters only how many.
- *Who fits:* by name, nickname, or name and company, whole words before beginnings of words. Not by a company alone, a tag or what
  is written under About. A whole phone number or email address finds its card, a part of one nobody. No sign stands for anyone and there
  is no next page. Someone set on it could still try name after name, five at a time, each one a step in sight of the person.
- *Marked:* `untrusted`, so the Agent fences the words off as data, scans them for text aimed at agents, and with the Stain lab on
  notices when they are about to leave; and `private`, so the chat is left out of what is shared with other chats and Rooms.
- *Beside the card* (`core/beside.ts`, `beside-client.ts`): three fields that other apps answer, asked only when they are named and only
  once it is one person. People's worker asks them as the Agent's own run, so what those apps keep from an agent stays kept.
  - `keepintouch`: the last talk and what was said, the rhythm, gift ideas not given, promises not done, and notes. Only when it is
    this person by the rule of their page. Otherwise nothing of what is kept there is given: `maybe` has the names, the first name or
    nickname of this card among them, and `say` asks the person first. **Two people of one name are never made one without their word.**
  - `meetings`: the coming month's, named by the rule of Together. Never an Only me event, also when Chat may read those in Schedule:
    those of the person's page (`schedule.with.person.v1`) are never asked for here.
  - `calltimes`: up to five open half hours of the next seven days, weekend and evening too, from 9:00 to 20:00 on both clocks. That is
    wider than the widget's 9:00 to 18:00, which says when to ring someone now without asking. Nothing is booked. Without a zone on the
    card only the person's own clock counts, and the answer says so.
  An app that is not there or says no is named in `unread`; the rest of the answer stands. Who has a birthday next is not among this:
  that would be a list of everyone, and Keep in touch answers it (`keepintouch.coming.v1`) for the people the person put there.
- *For that question only* (`apps/agent/src/core/one-question.ts`): what was found goes to the model while the run that asked goes
  on. When it is over, and when a goal goes on by itself, the chat's history keeps "[Contact details were looked up here for an earlier
  question and are not repeated. Look them up again if they are needed.]" in its place, and the model's reasoning after it is left
  out. So a later message, a branch or a copy of the chat does not have it, and a summary never takes it in.
- *What stays:* **what the Agent wrote stays in the chat**, and goes to the model with each later message there, as every answer does.
  If it wrote a phone number, the number is in the chat. The step stays too, with what was found, on this device and for the person: the
  model is not shown it again. The name that was asked for stays in the call. The chat is not searched or brought into other chats,
  and nothing of the run is kept in memory by itself. The notice asks the Agent not to keep it there either; that rests on the model.

**Who is let in** (`access.ts` `agentAsks`): a caller that the host says is a run of `dev.mini.agent`, with its own run as the task, and
with `unattended: false`. That word comes from the Agent's loop (`apps/agent/src/core/asked.ts`); what the model writes there is dropped.
It is true in a run nobody is in, false in the person's own chat, and left out in between, and People takes only the false.

| Who asks | What refuses it |
| --- | --- |
| Another app, a recipe or routine that Recipes runs, an app made in Builder | the caller, which the host names |
| Another agent app; an outside agent (MCP, or `mini call --as-agent`) | the caller, which the host names |
| A routine's or an app's "ask the Agent" step, digests, connected chats (WhatsApp and the like), a bot's triggers, mail and tasks run without a window | the Agent's word: `unattended: true` |
| A message on a schedule, new mail, a task from the team, the night crew, a bot's chat (also when the person writes in it), a sub-agent, a goal the run goes on with by itself: all run in the window | the Agent's word: left out |
| A call that a recipe, another app or the Agent's own worker passes on while a run of the Agent is behind it, also when it writes `unattended: false` itself | the host, which lends the store only to a call the Agent's own window made |
| Anything, once "Let the Agent look people up" is off | People |

**What rests on the Agent's own word:** every row that says so, and that the person's message, not a page or a mail, is why it asks. The
description and the notice say it, and nothing checks it. The person's own chat also counts as theirs when they are away by the
time it answers, and when another app opened it with a question already sent (`send: true` from Recipes, Dashboard, Canvas, Voice, Remote).
A program the Agent runs in the Terminal can use Mini's command line as the person, for this and every other action of People;
that was so before, and is held only by what the run may do in the Terminal.

**Turning it off.** One row under the list's More, on until it is pressed, kept as `agent` in `storage.person`. Mini's own "Agents in this
app" does not do this job: it lists the yeses an agent was given to change something, and a look needs none, so there is
nothing to take away there.

**What the host lends** (`lend` in `crates/mini-host/src/personscope.rs`, called where `dispatch.rs` runs an action). People's worker may
`get`, `getMany` and `list` in People's own store, for that one run of the action and not a moment longer, when all of this holds:

- the action is on a short list in the host, which holds `people.lookup.v1` alone; People is Mini's own copy (or a folder linked in
  developer mode); and the manifest says that the action changes nothing;
- the Agent's own open window made the call, with its own token, and Mini's own copy of the Agent is what is in that window. A worker,
  the Agent's too, a recipe, another app, a surface, an outside agent and the command line come another way. A linked Agent does not count;
- the call is a run of the Agent (`actor` and `task` name the same run), and `unattended` is `false`: the host reads that word itself too.

`set`, `delete` and `contexts` stay refused in it, and so does everything else that was refused before.

**What is kept of it.** The host keeps one Activity row for the action and one for each read ("Agent (run) used storage.person.getMany"):
which action, which run, when, never the name, a key or what was found. Nothing is cached, and there is no receipt, because the action changes
nothing. If the person made a rule that asks first, the request holds the name that was asked for. The Agent's run record holds the step
with the name and what was found, for the person to see, until the chat is deleted; the full text of an answer too long for the step is
kept beside it.

## Turning it on

People is in the Library and is not one of the apps a new Mini starts with, so it is off until the person gets it.

## The parts and what they promise each other

`src/types.ts` holds the shapes. Everything under `src/core/` is pure: no SDK, no DOM, no clock of its own (the day and the
time come in as arguments).

| File | Exports |
| --- | --- |
| `core/vcard.ts` | `readVcard(text, fileName): FileRead`; `writeVcard(people: Contact[], short?, relatedTo?, photoOf?): string` (3.0, which Apple, Google and Outlook all read; folded, one file; `short` for a code) |
| `core/photo.ts` | `kindOf`, `readHead(bytes)`: what a picture is by its bytes; `cleanPhoto(value)`: the check before one is kept; `squareOf`; `pictureIn(raw)`: the photo of a contacts file |
| `core/card.ts` | `partsOf(contact)`: what can be ticked; `startWith`, `pickCard`, `codeText`, `cardText`, `tooMuch`: the first choice, the card with only what is ticked, that card for a code and as text, and the sentence when it is too much |
| `core/csv.ts` | `readCsv(text, fileName): FileRead` (Google, Outlook and Apple exports, and any file with plain headings) |
| `core/file.ts` | `readContactsFile(bytes: Uint8Array, fileName): FileRead` (finds the text encoding, then which kind it is) |
| `core/clean.ts` | `cleanDraft(value: unknown): Draft` (checks every field, throws a plain sentence); `emptyDraft(name?): Draft`; `newId(random: () => number): string` |
| `core/keys.ts` | `emailKey(s)`, `phoneKey(s)`, `nameKey(s)`: what two cards are compared by; `initialOf(contact)` for the list's letters; `byName(people, textOf?)` |
| `core/same.ts` | `samePairs(people, notSame: string[]): SamePair[]`; `pairKey(a, b): string`; `mergeOf(keep: Contact, drop: Contact): Draft`; `planImport(drafts, people, connected?): ImportPlan` |
| `core/links.ts` | `connectionsOf(id, links, nameOf): Connection[]` as one page says them; `connect` and `moveLinks`: what a change does to the links; `whoIsNamed(people)`; `cleanWord`, `turned`, `WORDS` |
| `core/typed.ts` | `readTyped(text, today: string): TypedRead` |
| `core/list.ts` | `readList(text, today): ListRead \| null`: the people of a pasted text, or null when it is not plainly a list; `LIST_TEXT`, the most the box takes |
| `core/handed.ts` | `readHanded(intent, data): Handed \| null` (what another app sent: text, a file already read, or why not) |
| `core/order.ts` | `groupPeople(people, order, { today, companies }): Group[]`: the list under its headings; `lastPart(name)`; `companyKey(company)` and `companiesOf(people)`: which companies are one, and how it is written |
| `core/lacks.ts` | `lacksOf(people)`: what cards are without, counted; `lacks(contact, what)`; `fits(contact, only)`: whether a card belongs in the narrowed list |
| `core/days.ts` | `coming(people, today: string, within: number): Coming[]`; `dayWords(day: YearDay): string` |
| `core/find.ts` | `findPeople(people, query, named?): Contact[]` (names, nicknames, companies, tags, numbers and addresses; every word must match) |
| `core/lookup.ts` | `lookUp(people, asked, connected): Promise<Lookup>`: what the Agent is told; `whoFits`; `cleanAsked`, `cleanFields`; `FIELDS`, `NOTICE` |
| `core/together.ts` | `gather(contact, sources, now): Together` from what the three apps answered |
| `core/keepintouch.ts` | `whoIs(contact, answer): Meant`; `sentFor(contact, today): Sent` and `sentWords(sent)`: all that goes there, and the line that says it; `backOf(undo, id)`: the way back from a talk, when it is the one that is known; `cardsFrom(people): FileRead` |
| `core/zones.ts` | `zoneOf(value): string \| null` (a real zone, under the one name it is kept by), `zoneName(zone)`, `findPlaces(text)`, `placeInAddress(address)`; `timeThere(zone, here, now)` and `thereWords(...)`; `timesNow(...)`, `sharedHours(...)` for several people |
| `core/places.ts` | the small table of countries, their zones and big cities, and the zone ids that were renamed |
| `core/named.ts` | `nameOf(contact)`: what to call a card in a change, a message or a launcher row |
| `store.ts`, `photoStore.ts` | the worker's reads and writes; keeping, reading and erasing photos |
| `ui/drawPhoto.ts` | `drawPhoto(bytes)`: the small photo of a picture; `asJpeg(photo)` for a file |
| `ui/photos.ts`, `ui/filePhotos.ts`, `ui/Photo.tsx` | the photos on screen; those of a file being imported; a face, the one on a page, and the one being added |
| `ui/ListOffer.tsx` | "This looks like 6 people", in the Add box and above it for text from another app |
| `ask.ts` | asking another app once a minute, only while the view is on screen; `together-client.ts` and `keepintouch-client.ts` ask through it |
| `ui/usePicks.ts`, `ui/several.ts` | who is selected, and the words and copied values of a selection |
| `ui/OrderRows.tsx`, `ui/GroupHead.tsx`, `ui/ToComplete.tsx`, `ui/WorkLine.tsx` | the order menu, a company's heading, the cards to complete with their chip and end, the company on a page |
| `ui/AgentRow.tsx` | the row under More that lets the Agent look people up, or not |
| `client.ts` | the view's typed calls to the worker |
| `core/beside.ts`, `beside-client.ts` | what other apps have on the one person the Agent asked about, and when it is not surely them |
| `core/why.ts` | why another app did not answer |
| `together-client.ts` | `loadTogether(contact)` |
| `keepintouch-client.ts` | `loadInTouch(contact)` for the page; `addThere`, `talkedToday`, `takeBack` and `readEveryone`, each only on a press |
| `worker.ts` | the actions in `types.ts` |
