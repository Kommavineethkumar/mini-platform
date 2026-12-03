# Mini design hub: a design critique

Reviewer's brief: Vinny said of the earlier sidebar, "looks good, but not unique. I want something unique and should be better, and something that should surprise people." This holds every concept to that bar. Read: index, language, story, frontier, mobile, and the concept sections and flows of the nine area pages. Scores are mine, 1 to 5, and deliberately stingy: 5 means "nothing like it ships anywhere", and nothing in the hub earns a 5.

> Historical note: sections 1 to 6 describe the hub before the revisions. Names there (Probation, One island, Hand-off) have since changed; see section 7 and PRODUCT.md.

## 1. Verdict

The hub as a whole is polished-but-familiar with a handful of genuinely strange ideas inside it. It has one strong, coherent thesis (Mini shows its work: you see what the agent touches, asks come from the thing that asked, every yes can be taken back), and the pages are unusually consistent in tone and craft. But the thesis is delivered mostly as visualisation of features other products already have. Of 75 concepts, 34 score 2 or lower on Surprise, only 9 score 4, none scores 5, and the mean is 2.6 (Usefulness 3.3, Feasibility 3.3). The hub's own "build these first" five average 2.6 too: Rooms 3, Trust ledger 2, The bar knows the pane 3, Kind failures 2, What it can touch 3. That is the sharpest finding: the recommended path is the sensible path, and the sensible path is not the surprising one. Every concept carries a "Why it surprises" paragraph, so the hub grades itself generously (Quiet focus, Pick up where you were and Rooms on a tablet all claim surprise for features macOS and iPadOS ship today; one "Slide Over" is named with Apple's own term).

Strongest: where Mini's real differences meet each other. Split panes plus an agent plus capability grants plus an org portal produce ideas no browser can copy cheaply: Living seams, Kin, Patch cables, Passing paper, Visible hands (grab to steer), Change it by pointing, X-ray, Tide. These work because they are about the relation between panes, people and agent, not about one pane. Weakest: the "make it a sentence/card/creature" skins over existing behaviour (Kind failures, Capital, Policy, The next thing, Dashboard, pond, street, floor plan), the Apple-feature restyles (Handoff, Focus, Live Activity, lock-screen approvals, Dynamic Island, Slide Over), and the entire mobile page (mean Surprise 1.9, the lowest of any page, by design: it is a companion that borrows OS surfaces). Sidebar, the page Vinny actually criticised, ends up the best-scoring of the nine area pages (mean 3.0) mostly because of Kin and Gravity; the lead pick, Rooms, is a good idea at 3: Arc Spaces plus Split View plus a Windows-Snap-style thumbnail. It earns its place on usefulness, not on surprise, so it does not yet answer Vinny's complaint on its own.

Second finding: the hub confuses "visible" with "new". Nearly every concept is "this invisible thing, now drawn". Drawing is a restyle unless the drawing is also a control that does something the old UI could not (grab the hand, cut the thread, drag the cable). The concepts that pass the bar are the ones that are controls. The ones that fail are drawings of a list.

## 2. Every concept

S = Surprise ("never seen a browser do that"), U = Usefulness, F = Feasibility (5 = ships on today's code). Closest product is the nearest thing I know of, named fairly; where a concept is stronger than its neighbour, the line says which part is new.

| Page | Concept | S | U | F | Closest existing thing |
| --- | --- | :-: | :-: | :-: | --- |
| shell | Intent tiling | 2 | 3 | 4 | Arc Split View + Raycast Window Management; "type what you want" is any AI command bar. The because line is the only new thing. |
| shell | Living seams | 4 | 3 | 2 | None I know of. Nearest: Notion/Figma paste provenance, but nothing shows traffic between panes. |
| shell | Rewind the desk | 3 | 3 | 4 | macOS Time Machine scrubber; Chrome "restore last session"; Windows Recall. |
| shell | Chrome on demand | 2 | 2 | 2 | Arc/Safari compact modes, Chrome fullscreen reveal-on-hover. Hub already lists it under "cut". |
| shell | Zoom out to the desk | 3 | 3 | 2 | macOS Mission Control and Stage Manager; Figma/Miro infinite canvas. |
| shell | Quiet focus | 1 | 3 | 5 | iA Writer focus mode, VS Code Zen mode, macOS Focus. Dimmed panes are a CSS opacity. |
| shell | Glance-safe lock | 3 | 3 | 4 | iOS "Show previews when unlocked", macOS Presenter-aware notifications. |
| sidebar | Rooms | 3 | 5 | 3 | Arc Spaces + Split View; Windows Snap Layouts thumbnails; Vivaldi workspaces. The miniature is the new part. |
| sidebar | Lanes | 3 | 2 | 3 | Vivaldi tiled tab stacks; Tree Style Tab. Zip animation is nice, value is thin. |
| sidebar | Journal | 3 | 3 | 2 | Edge Journeys, Rewind.ai daily recap, Notion AI summaries. |
| sidebar | Tape | 3 | 2 | 2 | Safari/Arc tab previews, Rewind.ai timeline. Hub already lists it under "cut". |
| sidebar | Gravity | 3 | 4 | 4 | Arc auto-archive, Chrome Memory Saver, Edge sleeping tabs. Resurfacing on relevance is the twist. |
| sidebar | Pins as places | 2 | 4 | 4 | Chrome scroll-to-text-fragment, Readwise highlights, Safari reading position. |
| sidebar | Kin: pull a thread | 4 | 4 | 3 | Tree Style Tab (opener only). Cross-app provenance (note, run, tab) has no equivalent. |
| start | Fifteen seconds | 2 | 3 | 5 | Mad-libs onboarding forms; Arc's first-run. |
| start | Moving day | 2 | 3 | 3 | Every browser's import wizard; the sealed-box skin is decoration. |
| start | Seasons | 3 | 4 | 4 | Chrome profiles, Arc Spaces, macOS Focus filters tied to a schedule. |
| start | The next thing | 2 | 3 | 4 | Edge/Chrome NTP cards, iOS Siri Suggestions, Google Now, Raycast suggestions. |
| start | The desk at this hour | 3 | 1 | 4 | macOS dynamic wallpaper, Momentum new-tab, iOS StandBy. |
| start | The door | 3 | 4 | 5 | MDM enrolment screens, Slack Connect invites, Android work-profile consent. |
| agent | Visible hands | 4 | 4 | 3 | Figma multiplayer cursors; Operator and Claude computer-use overlays. Grab-to-steer is the new part. |
| agent | Leash | 3 | 4 | 3 | Claude Code permission modes, iOS per-app permissions. |
| agent | Trust ledger | 2 | 5 | 5 | iOS Privacy settings, Google "apps with account access", GitHub authorised OAuth apps. |
| agent | Replay | 3 | 5 | 3 | Time Machine, Figma version history, Cursor/Replit checkpoints, Claude Code rewind. |
| agent | Recipes by doing | 2 | 4 | 2 | Chrome DevTools Recorder, macOS Automator record, Rabbit teach mode. |
| agent | Guests at the door | 3 | 4 | 4 | Claude Desktop MCP approvals, Zoom waiting room, OAuth consent. |
| agent | Memory as a notebook | 2 | 4 | 5 | ChatGPT/Claude memory manager. Injection hold is a good detail, not a new idea. |
| command | The bar knows the pane | 3 | 5 | 3 | Raycast per-app commands, Cursor inline edit with diff preview, VS Code palette context. |
| command | Tide | 4 | 3 | 3 | iOS notification summary, Mail swipe triage, Superhuman. The rising bottom-edge line is new. |
| command | One island | 2 | 3 | 3 | iPhone Dynamic Island; NotchNook, Boring Notch and Alcove on the Mac notch. |
| command | Say it, see it | 2 | 3 | 3 | Siri Shortcuts, ChatGPT voice transcript, Talon. |
| command | Ambient rim | 3 | 3 | 4 | iOS 18 Siri edge glow, Ambilight. Per-pane position is the new part. |
| command | One glance, four audiences | 2 | 3 | 4 | iOS notification previews, Presenter DND. Same idea as Glance-safe lock. |
| browse | Engine as a lens | 3 | 3 | 3 | Edge IE Mode already switches engine per site. The colour ring on the address is the new bit. |
| browse | Ask from where it asked | 3 | 5 | 3 | Chrome permission chip, Safari/Firefox anchored panels. Growing from the button is new. |
| browse | Downloads land | 3 | 4 | 3 | Safari drag-out downloads popover, Arc downloads, Dropover/Yoink shelves. |
| browse | Typeset Reader | 2 | 3 | 4 | Safari Reader, Instapaper, Readwise Reader margin notes, Tufte CSS. |
| browse | Co-pilot terminal | 2 | 4 | 3 | Warp AI, Amazon Q (Fig) ghost text, fish autosuggest, Copilot CLI. |
| browse | Vault without a vault | 2 | 4 | 3 | iCloud Keychain and 1Password inline autofill at the field. |
| browse | X-ray | 4 | 3 | 2 | Firefox Lightbeam (2012), Safari Privacy Report, Ghostery. In-page hold-to-see is new. |
| apps | One surface | 3 | 5 | 2 | Notion databases (one record, many views), Tana supertags, Obsidian Bases. |
| apps | Moldable by talking | 3 | 4 | 2 | Claude Artifacts, Replit/Lovable, Retool AI. Accept-per-hunk diff of a UI is new. |
| apps | The day as a river | 3 | 3 | 4 | Sunsama, Morgen, Fantastical timeline, Reclaim. River is a skin. |
| apps | Focus dims the world | 1 | 3 | 5 | macOS Focus, Forest, VS Code Zen. Duplicate of Quiet focus. |
| apps | Dashboard that writes itself | 2 | 3 | 4 | Windows Widgets suggestions, Android Smart Stack, Google Discover. |
| apps | System Monitor as a pond | 3 | 1 | 4 | Activity Monitor with a screensaver skin. Hub already lists it under "cut". |
| apps | Capital in plain sentences | 2 | 3 | 5 | Apple Screen Time summary text, Health summaries, Monarch AI recaps. |
| portal | What it can touch | 3 | 5 | 4 | iOS privacy nutrition labels, Android permission screens, Chrome extension permissions. |
| portal | A street, not a store | 3 | 1 | 2 | Animal Crossing and Gather.town skins over an app store. Nothing in a real product. |
| portal | From sentence to app | 2 | 4 | 3 | Replit Agent, Lovable, GPT builder, Shortcuts "describe". |
| portal | Policy you can read | 2 | 4 | 4 | Intune/Okta policy descriptions, Cedar natural-language, Google Workspace admin. |
| portal | The org at a glance | 3 | 2 | 2 | Gather.town, Microsoft Teams Org Insights, Datadog service map. Hub lists it under "cut". |
| portal | Apps that grow | 2 | 2 | 4 | iOS Offload Unused Apps, Tamagotchi mechanics, Forest. |
| settings | Change it by pointing | 4 | 4 | 3 | Chrome DevTools inspect-by-hover. Settings-by-hover has no equivalent. |
| settings | Materials, not themes | 2 | 2 | 3 | Android Material You (wallpaper to palette, 2021), Arc themes, Chrome theme from photo. |
| settings | Look: Classic, Dusk, Glass | 2 | 3 | 4 | Vivaldi UI layouts, Edge vertical tabs, Opera GX, Liquid Glass. |
| settings | Accessibility that previews | 3 | 4 | 5 | Chrome DevTools media emulation, macOS Accessibility display previews. |
| settings | Kind failures | 2 | 5 | 5 | Apple HIG error copy, Stripe/Mailchimp voice, Windows Copilot "fix it" buttons. |
| settings | The data receipt | 3 | 4 | 3 | Apple App Privacy Report, Firefox Privacy Dashboard, Google My Activity. Receipt framing is memorable. |
| settings | Hand-off: a visible thread | 2 | 4 | 2 | Apple Handoff/Continuity, Windows Phone Link, Chrome tabs from other devices. |
| frontier | Passing paper | 4 | 4 | 2 | Figma multiplayer, Google Docs sharing. Lend/give/copy as three promises has no equivalent. |
| frontier | Mini over everything | 3 | 5 | 2 | Claude computer use, Operator, Copilot Vision. Per-window lending is the difference. |
| frontier | The web, rewritten for you | 3 | 4 | 3 | Arc Boosts, Safari Reader, Perplexity Pages. Span-grounded rewrite with a dropped-diff is new. |
| frontier | Fork the moment | 4 | 3 | 1 | git branches, Time Machine, ChatGPT conversation branching, Replit checkpoints. |
| frontier | The night crew | 2 | 3 | 3 | Devin, Cursor background agents, Manus, Copilot agent. |
| frontier | Quiet hour | 3 | 3 | 3 | iOS Focus + notification summary, Freedom. Honest account of what was withheld is new. |
| frontier | Standing in a Room | 2 | 1 | 1 | Vision Pro Safari windows, Horizon Workrooms, Immersed. |
| frontier | Patch cables | 4 | 3 | 3 | Yahoo Pipes, Node-RED, Quartz Composer, Shortcuts. No browser has done it. |
| mobile | Approvals on the lock screen | 2 | 5 | 4 | iOS actionable notifications, Duo Push, banking approve-in-app. |
| mobile | Pick up where you were | 1 | 3 | 3 | Apple Handoff, Windows Phone Link. Same idea as settings.html Hand-off. |
| mobile | The run as a Live Activity | 2 | 4 | 4 | iOS Live Activities (Uber, sports), Android ongoing notifications. |
| mobile | Rooms on a tablet | 1 | 3 | 3 | iPadOS Stage Manager, Split View and "Slide Over" (the hub uses Apple's own name). |
| mobile | Say it, land it | 2 | 3 | 3 | Siri/Google "note to self", Drafts, Apple Notes voice capture. |
| mobile | Phone as a remote hand | 3 | 1 | 2 | Apple Continuity Camera in reverse; QR pairing with extra steps. |
| mobile | Pocket Mini: one-thumb ⌘K | 2 | 2 | 4 | iOS AssistiveTouch, Material speed-dial FAB, Samsung Edge Panel. |

Reading the table: 9 concepts reach S4 (Living seams, Kin, Visible hands, Tide, X-ray, Change it by pointing, Passing paper, Fork the moment, Patch cables). All nine are marked Wild, and three of them sit on frontier.html, so the surprising material is mostly labelled "not now". The grounded set is almost uniformly 2s and 3s.

## 3. The eight weakest on Surprise, and bolder replacements

How chosen: lowest Surprise, one per area, duplicates merged (Quiet focus plus Focus dims the world are one entry; Hand-off plus Pick up where you were are one entry). None of the replacements repeats a concept already in the hub. Also weak but not replaced here: Typeset Reader, Co-pilot terminal, Vault without a vault, Capital in plain sentences, Fifteen seconds, Moving day, and "Theme from a photo" (Android Material You, 2021), which index.html lists among the "wildest ideas" and should not be.

### 3.1 Shutter (replaces Quiet focus + Focus dims the world, S1)
- Idea: Starting a focus block closes a shutter that other people can see. In a teammate's Mini your avatar and every message box to you say "Asha is heads-down until 11:40", and sending costs the sender one of a few daily knocks. Focus stops being a private dimmer and becomes a contract with the people who would interrupt you.
- Interaction: The sender types, sees the shutter, and either lets it wait (it lands in your end-of-block digest) or spends a knock; a knock lights your rim, never a banner. At block end the digest tells you what waited and who spent a knock.
- Fit: Light means attention (their light goes down for you, and shows why); Everything says why; asks come from where they are (the sender's composer, not your screen). Not Quiet hour (solo) or Tide (receiving side only).

### 3.2 Cairn (replaces Hand-off / Pick up where you were, S1)
- Idea: When you leave a pane (idle five minutes, lid closed, phone leaves Wi-Fi), Mini writes a two-line note-to-self at the exact stopping point: what you were deciding and the first move. It carries your state of mind, not the pane, and works after lunch on the same Mac as much as on a phone.
- Interaction: The pane greets you with the note as a small stone on its edge; tap it for the three things you last looked at; "Not what I was doing" corrects it and teaches. It dissolves when you act on it.
- Fit: Everything says why; plain sentences before numbers; show it first. Not Journal (a day diary in the sidebar); this is per pane, per departure.

### 3.3 Ink commands (replaces Rooms on a tablet, S1)
- Idea: The tablet's real advantage is the pencil, so strokes over any pane are commands: circle a paragraph and draw an arrow into the Notes pane to quote it with citation; strike through a task to finish it; underline and write "?" to ask the agent; scribble out to delete.
- Interaction: While the stroke is held, a ghost shows where the result will land; lifting commits, a flick back undoes. The arrow is read against the pane map, so it names its target pane.
- Fit: Show it first, then ask; the screen is the map; one undo. Different from Lasso region (BRW-22: ask or copy only): the vocabulary targets other panes and apps.

### 3.4 Pointer tail (replaces One island, S2)
- Idea: Status stops living in a notch far from your eyes and lives at your pointer or caret: an orange thread for a running agent, a thin ring for a timer, a drip for a download. Same on Windows and Linux; the pill stays as fallback and for voice.
- Interaction: Hold the pointer still 600 ms and the tail unfurls into a card with Stop and Steer; shake the pointer to dismiss. Several things at once braid into one tail with a count.
- Fit: Light means attention; asks come from where they are. Foveal where Ambient rim is peripheral; outside the page where Visible hands is inside it.

### 3.5 Mise en place (replaces The next thing, S2)
- Idea: A new tab does not offer cards, it shows the prepared result: at 8:40, with a call at 9:00, it opens the call page beside last week's notes with the agenda already in view, labelled "Because the call is in 20 minutes". Only read-only moves (open, arrange, scroll); nothing is sent or edited, so no approval is needed.
- Interaction: One press "Put it back" restores the previous tab and leaves a ghost of what Mini opened; swiping a prepared item aside is the teaching signal.
- Fit: Show it first; Everything says why; one undo. Different from Intent tiling (you state the job) and Dashboard that writes itself (widgets): this acts before you ask, within safe moves.

### 3.6 Probation (replaces Trust ledger, S2; the ledger stays as its list view)
- Idea: A yes is a line of credit with a visible record, not a switch. Each capability per app carries a row of ticks, one per use, red where you rewound it, and leash length is derived from the record: after 20 clean uses Mini proposes a longer leash ("Because 20 of 20 file moves stood"), after a rewind it shortens and says why.
- Interaction: Drag across ticks to open those runs in Replay; a new capability starts on probation, every use previewed first. Rewinds feed trust, so Replay and the ledger finally touch.
- Fit: One undo, everywhere; Everything says why. Different from Leash (set by hand) and Trust ledger (grants as a list): here grants earn and lose length.

### 3.7 Pre-mended (replaces Kind failures, S2; the three-sentence card stays)
- Idea: An error arrives with the repair already prepared in a sandbox. Disk full: three caches already sized, "Free 2.1 GB, nothing of yours", with a diff. Engine crashed: the relaunch is already warm. The card's single button is the staged fix.
- Interaction: "Show what this will do" reveals the diff and the undo horizon before you press; failures with no safe staged fix say so plainly instead of offering a guess.
- Fit: Show it first; one undo; plain sentences first.

### 3.8 Dry-run the past (replaces Policy you can read, S2)
- Idea: An admin drafts a policy sentence and Mini replays it against the last 30 days of real events before it exists: "This would have blocked 14 installs, asked 3 people and stopped Dana's Tuesday deploy."
- Interaction: Scrub a 30-day strip and watch each affected event light up; each opens the member's view of what they would have seen. Publish unlocks only after the top affected cases have been opened. Counts are checkable against the log.
- Fit: Show it first; Everything says why; plain sentences. Different from the floor plan (cut) and the current "who it affects" count: this is retrospective evidence.

## 4. Overlaps: same idea on different pages, and who should own it

| Same idea | Where it appears | Owner |
| --- | --- | --- |
| Time travel | Rewind the desk (shell), Replay (agent), Fork the moment (frontier), Tape (sidebar, cut), Living seams undo, Files checkpoints | Fork the moment owns the model: a moment is layout plus pane state plus an agent-log prefix. Rewind the desk and Replay become scopes of one scrubber (desk, run, everything). Rewind says "not a time machine for documents" while Fork says it reopens everything: pick one. |
| Focus / protected attention | Quiet focus (shell), Focus dims the world (apps), Quiet hour (frontier), Shutter proposed above | Focus dims the world owns it because it owns the notification hold; Quiet focus is its "one pane lit" setting; Quiet hour is the same block with the screen off. |
| Audience-aware redaction | Glance-safe lock (shell), One glance, four audiences (command), Presenting mode | One glance owns the model; the lock screen is one of its surfaces. Delete the separate shell concept. |
| Device continuity | Hand-off (settings), Pick up where you were (mobile), Phone as a remote hand, Passing paper (to yourself) | Pick up where you were, on mobile.html. Settings Hand-off is a duplicate and is already on the "cut" list. |
| Voice into chips | Say it, see it (command), Say it, land it (mobile), Pocket Mini fan | Say it, see it. Mobile is a platform variant, not a concept. |
| Natural-language entry | Intent tiling, The bar knows the pane, Moldable by talking, Fifteen seconds, From sentence to app | The bar knows the pane owns the input and the preview contract; the others are bars with different verbs. Also a monoculture: five of the grounded ideas are "type a sentence", which is what every AI product ships. |
| Start surfaces | The next thing, The desk at this hour, Dashboard that writes itself, Seasons | The next thing; the desk scene is a skin of it; the Dashboard shelf folds into it. |
| Use-based decay | Gravity (tabs), Apps that grow (library), BRW-29 tab sleep | Gravity owns one weight engine; apps and sleeping tabs reuse it. |
| Provenance | Kin, Living seams ledger, Passing paper ledger, Data receipt | Kin owns the provenance graph (opener, cites, run id); seams and ledgers are views onto it. |
| Pane-to-pane data | Living seams (watch), Patch cables (wire), One surface (identity) | Patch cables create the traffic; Living seams are the ledger of what the cables and agent moved. One surface is a separate, record-level idea. |
| Attention channel | Tide, Ambient rim, One island, Guests' knock, soft dot in Quiet focus | Tide owns asks and tail; the island owns only things that are running; the rim is Tide's low-urgency voice. |
| Agent's body | Visible hands, Mini over everything, guests' violet ring, Night crew | Visible hands is the primitive; the rest should reuse it, not redraw it. |
| Page reshaped | Typeset Reader, The web, rewritten for you | The web, rewritten for you owns it; Reader is one preset shape. |
| Sidebar identity | Rooms, Lanes, Dusk rail | Rooms. Lanes should be a Rooms state, and Dusk's rail should show Rooms, not a second sidebar. |

## 5. Gaps: parts of Mini with no surprising idea

Checked against FLOWS.md sections. Areas with no concept at all, largest first:

1. The address bar and navigation (BRW-01 to 04, 16 to 18, 30; 34 flows in Browsing). The omnibox is the most-used control in a browser and the hub never reimagines it. Bookmarks and history have only Pins as places and the cut Tape.
2. Search and recall (the Search and palette section, 28 flows). The bar knows the pane is about verbs. There is no idea for "find that thing I saw", which is where an agent-in-a-browser should be most surprising.
3. Collaborative apps: Team board (17 flows), Check-ins, Canvas, Creative sessions (about 40 flows together). Only One surface touches the board and canvas; Canvas workshops, check-ins and live sessions have nothing.
4. Notes, Editor and Files as work objects: [[links]] and revisions, reviewing an agent's proposed edit (APP-EDIT-09), checkpoints. Only Fork the moment gestures at checkpoints.
5. Developer and headless Mini: `mini serve`, `mini call`, Inspect Element, developer mode (SET-32 to 41). Nothing for the audience most likely to adopt Mini first.
6. Updating Mini and install (UPD, 7 flows), and Sync, Relay and remote environments beyond phone hand-off (Relay, headless host).
7. Empty, offline and crash-restore states beyond Kind failures; sign-in flows beyond The door; the Portal member side beyond the floor plan and policy.

These gaps are mostly where grounded, boring flows live. A browser's identity usually comes from its address bar and its search (Arc: sidebar and Command Bar; Opera: Aria; Edge: Copilot), and Mini has no answer in either.

## 6. Consistency: where pages contradict the language or each other

1. Agent colour. language.html and agent.html: blue is you, orange is the agent, violet is a guest. command.html defines `--c-agent` as violet (`#6a45e8`) and uses it for agent items in the Tide and the rim, while language.html's island shape draws the agent orange (`#ffa766`). Command contradicts the language.
2. Two focus modes with different dials. Quiet focus: dim to 38% or 10%, 25/50/90 min timer, "approval shows a soft dot". Focus dims the world: a scrim slider (20 to 90, default 62), a held-notification digest, @mention pass-through, 25 min. Different controls, different treatment of urgent items.
3. Two audience-redaction concepts (Glance-safe lock, One glance) built from the same model, presented as separate ideas.
4. "Room" means two things. Sidebar and mobile: Room is a saved arrangement of panes. Frontier: "Share a Room", "Standing in a Room", and the collab rooms already in the product: Room is a shared space. A user would hear them as one noun.
5. Undo horizons are not one undo. Principle 4 is "one undo, everywhere", yet language shows "Undoable for 30 days", Rewind the desk keeps 4 hours, mobile Stop says Rewind works for 10 minutes, Mini over everything says "Unsend for 30 seconds". Pick one vocabulary of horizons per risk class.
6. Approval cards fragment. The four-cell card (what, where, cost, undo) is claimed for the agent, guests, install and the shell dialog. Browse uses a different permission card (Allow once, Always, Don't allow) with no cost or undo cell; Guests have a knock; Tide lets "Release bot needs OK" be swiped to Done or Later; Moldable has per-part accept. Buttons read Approve/Deny (mobile), Send it/Not now (frontier), Allow/Don't allow (browse), Not now/Add (portal). A request that expires in 4:52 on a phone can be snoozed "back tonight" in the Tide.
7. Silent versus asking automation. Seasons: "auto-switching must always ask, never act silently". Gravity sinks tabs on its own, Apps that grow wilts silently, Dashboard that writes itself asks. Principle 2 says every decision carries a reason and a way out; Gravity and Apps that grow state it only in trade-offs.
8. Cut ideas are still on the live pages. language.html cuts Chrome on demand, Tape, Hand-off, the pond and the floor plan, but sidebar, shell, apps, portal and settings still present them as concepts, index.html's area list still counts them, and story scene 14 (Hand-off to the phone) is built on a cut concept while mobile.html grounds the same idea.
9. Glass. language.html says Glass is parked and appears only where supported, yet Materials offers a Glass swatch (with its own fallback table) and Look has a Glass option.
10. Sidebar identity. Index says Rooms is the lead sidebar; settings.html's Change it by pointing mock still draws the old Today/Favourites/Stacks list, and Dusk replaces the sidebar with a rail of the active stack, a second sidebar concept.
11. Colour meaning versus looks. Principle 5 makes colour mean who is asking, but Dusk's look is "warm plum and amber", and the pane-mark uses amber for "waiting for you". Looks need to promise they never repurpose the three signal colours.
12. Scoring honesty. The index "wildest ideas" list includes Theme from a photo and A street, not a store, while frontier.html's own ranking says Patch cables, The web rewritten and Quiet hour give the most surprise; the index should lead with those.

## Recommendation, in one line

Keep the grounded five for trust, but pair each with one of the S4 ideas on the same foundation so the first release is not only polite: Rooms plus Kin; Trust ledger plus Visible hands (grab to steer); the bar plus Change it by pointing; What it can touch plus X-ray; and use Living seams plus Patch cables as the single "nobody has this" demo.

## 7. Second pass (after the revisions)

Method: read sections 1 to 6, PRODUCT.md "What changed after the critique", the 14 concept sections and the JS behind each mock (traced by reading; no browser exists here either, so nothing was rendered or executed), both build specs, and grepped the changed pages. Scores use the section 2 scale, still stingy: nothing earns a 5.

### 7.1 The 14 new concepts

| Concept | S | U | F | Closest existing thing, honestly |
| --- | :-: | :-: | :-: | --- |
| shell#demo-nobody (Living seams + Patch cables) | 4 | 3 | 2 | Google Sheets IMPORTHTML and Excel web queries (live link, no pane gesture), Node-RED, Shortcuts. Not a new concept: a staging of two existing S4s, on a three-row fixture. |
| start#mise (Mise en place) | 3 | 4 | 4 | iOS Focus automations that open apps, Edge Workspaces, Siri Suggestions. New: it arranges panes and is one undo. |
| agent#probation | 4 | 4 | 3 | Android auto-reset of unused permissions (the reverse direction), Claude Code allow-lists. Nothing grows autonomy from a rewind record. F3, not 4: the ACP "Allow for this task" gap means Mini cannot bound those yeses. |
| command#pointer-tail | 4 | 3 | 3 | Windows and macOS busy cursors, Figma cursors (others only), Dynamic Island. New: a held, braided status that is a control. Cost is L, not M. |
| command#recall (Half-remembered) | 3 | 4 | 3 | Google Drive search chips (type, owner, date), Spotlight, Rewind.ai. New: per-clue confidence and "Not it" loosening. |
| browse#look-again | 3 | 4 | 4 | Chrome/Edge price-drop chip in the omnibox, Distill, Visualping. New: any page, in the bar, Enter opens at the change. |
| apps#shutter | 3 | 3 | 3 | iOS Focus status and Slack DND, both with a free "Notify anyway". New: a visible shutter in the sender's composer and a scarce daily knock. |
| apps#cue-sheet | 3 | 4 | 2 | Miro "Bring everyone to me" and Talktrack, Figma spotlight, Zoom agenda. New: whole-desk follow across apps plus a per-cue agent brief. |
| portal#dryrun | 3 | 4 | 3 | Entra Conditional Access report-only and What If, Okta policy simulation, AWS IAM Access Analyzer policy generation. New: plain-sentence draft replayed on 30 days, every count a button. |
| settings#premended | 3 | 4 | 3 | VS Code and IntelliJ Refactor Preview (checkbox per change), Windows 11 cleanup recommendations. New: applied to OS and app errors, with a success check. |
| mobile#cairn | 3 | 3 | 3 | Apple Handoff, send-tab-to-device, Pocket/Notes bookmarks. New: marks inside a pane, both directions, with a "since you left" line. |
| mobile#ink-commands | 3 | 3 | 2 | Google Circle to Search, iPadOS Scribble (scratch out to delete), Samsung Air Command. New: the arrow into another pane. |
| frontier#copy-as-call | 3 | 4 | 3 | Blender (tooltips show the Python), Emacs describe-key, Chrome Copy as cURL, Maya script echo. New: the approval card travels to the terminal and phone. |
| frontier#rehearsed-update | 4 | 3 | 2 | Shadow-traffic replay in server infra, Chrome Beta, Homebrew rollback. Nothing does it on a desktop user's own day. |

Mean of the 14: Surprise 3.3, Usefulness 3.6, Feasibility 2.9. Four reach S4 (demo, Probation, Pointer tail, Rehearsed update). The revisions mostly moved 1s and 2s to 3s; the hub is now "familiar with a strong second layer" rather than "surprising".

### 7.2 Did the replacements beat what they replaced?

- Shutter over Quiet focus and Focus dims (S1 to 3): yes, the contract is new. But a knock lights a rim and the message waits in the shore, so the receiver has nothing to do with a knock; it is a glow plus a quota.
- Cairn over Hand-off and Pick up (S1 to 3): partly. Manual stones are a better object but drop the part Vinny would notice: it no longer happens by itself ("Mini guesses nothing"), and four other pages still describe the old automatic note (see 7.5).
- Ink commands over Rooms on a tablet (S1 to 3): yes, but the mock's own classifier misreads the headline gesture (7.5).
- Pointer tail over One island (S2 to 4): yes on surprise; it costs L not M, and folds into the island after 3 s of stillness, which is when you are reading.
- Mise en place over The next thing (S2 to 3): yes, an arrangement beats a card list; the "read-only" claim leaks (opening a call page is a page load).
- Probation beside the Trust ledger (S2 to 4): yes as an addition, but as revised it breaks two rules of the trust spec (7.5).
- Pre-mended over Kind failures (S2 to 3): yes, the per-line tick with a working "Apply" is a real control; two of its three examples are wrong (7.5).
- Dry-run the past over Policy you can read (S2 to 3): yes, the strongest replacement for usefulness; "exact" counts only hold for rules that tighten.

Gaps from section 5: address bar (Look again) is filled only at the suggestion list, not URL entry or tab search; search and recall (Half-remembered, 9 fixture items), collaboration (Cue sheet, meetings only), developer (Copy as call) and updates (Rehearsed update) are filled. Gap 4 (Notes, Editor, Files as work objects: revisions, reviewing an agent's edit) is still empty.

### 7.3 For S3 or below: one sharp suggestion (a control, not a picture)

- Mise en place: make the because line the rule. Click "call in 12 min" and it unfolds into an editable rule; drag any pane you arranged by hand onto it to rewrite what that trigger opens. Rules are the same object as a Cue sheet cue.
- Half-remembered: make "Beside it" the primary clue and let people draw it: sketch two boxes (a table left, Atlas notes right) and match against recorded pane layouts. Only a split-pane product records adjacency.
- Look again: make every link a Look-again link. A visited link wears "2 changes since Tue"; Enter or a click opens it at the change. It is `:visited` rebuilt as a diff.
- Shutter: let the sender "Ask her desk" before spending a knock: the shutter's agent answers from docs Asha already shared, with citations, or says "she can answer after 11:40". Interrupting becomes the fallback.
- Cue sheet: make the minutes scrubbable. Drag along them and every desk replays its arrangement and the agent's brief as it was at that line (Fork the moment, scoped to a meeting).
- Dry-run the past: "Ask the people it would have hit". Each affected member gets a read-only preview of the card they would have seen and one tap, "this would have broken my work", which feeds the count before Publish.
- Pre-mended: add "Try it on a copy". Mini applies the staged fix to a clone, re-runs the thing that failed, and only then enables Apply, with pass or fail per line (reuse the Rehearsed update engine).
- Cairn: a stone with a trigger. "Wake me on the phone when the build finishes or Marco replies", then it carries "what changed" and a one-tap first move that stages the Mac pane read-only.
- Ink commands: an arrow between panes wires a live cable (Patch cables), not a one-time copy, and a scribble across the seam cuts it. Ink becomes the way to plug and cut.
- Copy as call: paste a line back and Mini performs it with Visible hands over the real controls, asking its own four-cell card. A shared line is then a demonstration, not a script.

### 7.4 What to put in front of a skeptical audience first

Look again. A skeptic can judge it in 20 seconds on pages they read daily ("2 changes since Tuesday", Enter opens there). It needs no agent, no org and no other Mini feature, it is cheap (M, a reader extract already exists in `apps/browser/src/core/reader.ts`), and its mock logic holds up on a believable fixture. Save the cable demo for the close: it is the stronger "huh", but a skeptic will ask which real app has typed ports. Caveat to say out loud: it stores page text on disk for 30 days.

### 7.5 Remaining contradictions and broken promises

1. Two Cairns. index.html "Close the laptop and Mini leaves a two-line note of where your head was"; story.html "Mini writes a two-line note at her exact stopping point"; settings.html and language.html still say "Cairn is a two-line note Mini writes at your ... stopping point". mobile.html: "A stone is a deliberate act" and "so Mini guesses nothing".
2. Send and Always. language.html "send, pay and delete never offer Always"; PRODUCT.md repeats it. TRUST-SPEC.md 5.4: `Send message | - | O T· A D | O D`, and trust-spec.html line 280 `send: { medium: 'O T· A D'`. Its own check (line 633) tests delete and share only. Mocks (Copy as call: "A send gets no 'for this task' or Always button") disagree with the spec.
3. Probation against the trust spec. agent.html: "Because the last N runs went clean ... it runs without asking", escalated silently with no card and no end. TRUST-SPEC.md rule 8 "Every lasting yes has an end", rule 6 "Only the person decides". Section 3.6 of this critique had Mini proposing a longer leash; the revision made it automatic. Neither spec mentions Probation or Kin (0 hits each) although index FIRST says "Build-ready spec included" for both pairs.
4. Undo horizons. language.html: "Undo for 10 seconds (an unsent message)", "10 min", "30 days". frontier.html still says "Undo for 30 seconds: unsend" (three places), "Undo for 7 days" (Rehearsed update), shell.html "Undo for 4 hours". "Undo for 30 days" on Files moves (settings.html Pre-mended, agent.html Probation) has nothing under it: PRODUCT.md says Files has no Trash.
5. Pre-mended examples. settings.html: "Move 3 old downloads to the Bin ... Undo for 30 days" and "Freed 2.4 GB". Files in a Bin that stays recoverable for 30 days do not free disk. The proxy example, "Go direct for this one site", has no org-policy check, against the hub's own "an org cap still wins".
6. Look again state. browse.html: "readable-text snapshot per page when you leave" against "only then takes the new version", and the mock clears the marks the instant Look again is pressed. Leaving would overwrite the baseline.
7. Half-remembered storage. command.html: "It keeps no page snapshots, which is exactly why it works where Tape was cut", yet browse.html keeps page text for 30 days. Its clues (shape: table or chart, who) are not in its listed metadata "(title, kind, time, which panes were beside it)".
8. Dry-run privacy. portal.html: "never a per-person history: events name the member only to the admin ..." while the mock lists "Dana O. · Installed ..." and "N of 58 members would have noticed". It also cannot replay a loosening rule: blocked attempts are not in the log.
9. Ink arrow. mobile.html `classify` tests strike (`h < 18 && w > 50`) before arrow, so a level arrow from Notes across into Browser is read as "Cut this line". Only the confirm step prevents damage.
10. Modifier hold. command.html "hold Alt for 0.5 s to unfurl" (Pointer tail), frontier.html "Call view (hold ⌥)", settings.html "macOS: ⌥" for pointing mode: three meanings for one hold.
11. Pointer tail's premise. command.html: status "lives where you are looking", then "folds into the island after 3 s of stillness".
12. Cue sheet mock. apps.html: "You are Maya, the host" yet the desks are Maya (host), Dev and "You".
13. Position capture is unconfirmed. ROOMS-SPEC.md G2: "whether the first-party apps already write scroll or position into params is not confirmed", while start.html Mise leans on "existing ... scroll-to-anchor moves" and Cairn on "the same per-pane position the sidebar saves for a Room".
14. Stale counts and names. index.html "Eight wild ideas" and PRODUCT.md "eight wild ideas ... Standing in a Room" against frontier.html "Ten bets" and "Standing in the Commons". "Room" leaks in story.html "The start page is a room with the light of the hour". Dusk is "rose" (language.html) and "plum with a sea-glass teal accent" (settings.html). FIRST costs understate: Pre-mended S (page says M), bar with Pointer tail M (tail is L), Trust with Probation S (Probation is M).
15. Smaller: FLOWS.md LIB-10 already names an app "Probation and rollback". Hub chrome `--wild` is the agent orange (`#b4480a`), so every Wild tag spends the agent's colour. Rehearsed update promises "Your data was not touched" on rollback without mentioning schema migrations. Tide says a request "can only be answered or snoozed", which is Later in another word. SHL-35 is proposed and not in FLOWS.md. Checked and fixed: the agent is orange in command.html; old verbs survive only in portal.html's admin Approve and Reject.

### 7.6 Hub scores after the revisions

Remove the 7 superseded concepts (Quiet focus, Focus dims, Pick up, Hand-off, The next thing, Policy you can read, Kind failures), add the 14: 82 concepts, Surprise 2.8 (was 2.6), Usefulness 3.4 (3.4), Feasibility 3.2 (3.3). Also dropping the 4 parked ones the index no longer lists (Chrome on demand, Tape, pond, org at a glance): 78 concepts, S 2.8, U 3.5, F 3.2. Concepts at S2 or lower fall from 34 to 27; at S4 rise from 9 to 13; still no 5. The build-first five, scored as pairs (sensible half plus the surprising half): Surprise 3.2 (was 2.6), Usefulness 4.3, Feasibility 3.3; the surprising halves alone average 3.6. Verdict: the pairings fix the surprise gap on paper, but the surprising halves are the ones the specs do not cover and the ones with the most contradictions above.

## 8. Moonshots and the final ranking

Method: read sections 1 to 7, moonshots.html (prose, the "what it needs" file paths and the four mocks' JS, traced by reading, nothing run) and listed the section ids of every page. Same scale as section 2, same stinginess. I re-scored; the page's own self-score is in the last column for comparison. Repo paths the page cites were not opened.

### 8.1 The four, scored

| Moonshot | S | U | F | Page said | Closest existing thing, honestly | Does "why nobody has this" hold? |
| --- | :-: | :-: | :-: | :-: | --- | --- |
| moonshots#stain | 4 | 5 | 3 | 4/5/4 | CaMeL (DeepMind, 2025: taint on values, blocked from tools), Perl taint mode, TaintDroid, Gmail look-alike warnings | Mostly. The mechanism is CaMeL's; the page names it. New and real: origin chips on the approval card and washing by dropping a clean value. F3 not 4: exact-match over address, URL and amount tokens is the easy half; "unplaceable counts as stained" will stain a lot, and the mock's vouch button is the warning-blindness hole the page itself fears. |
| moonshots#bait | 3 | 3 | 4 | 4/3/4 | Thinkst Canarytokens, AWS honeytokens, research on decoy prompts | Only partly. A person-planted decoy is a Canarytoken; the new bit is freezing the run at the egress door instead of alerting afterwards. That is a good detail and a weak S4. It catches the careless thief and the page says so. The mock's summary run is scripted to send the bait verbatim, so the demo proves the plumbing, not the catch rate. |
| moonshots#customs | 4 | 4 | 2 | 4/4/2 | Qubes OS domains, law-firm ethical walls, Claude and ChatGPT Projects, dual-LLM and quarantine patterns (the fresh run that sees only an approved string is a quarantined-context hand-off) | Holds on the interface, not on the idea. Nobody ships a wall around agent context drawn between Rooms with an edited customs note as the only crossing. But Rooms are specified and not built (ROOMS-SPEC), F2 is honest, and the same model provider serving both runs is the page's own hole. |
| moonshots#leave-out | 3 | 3 | 3 | 3/4/3 | ContextCite (MIT, 2024), NotebookLM source toggles, Perplexity citations | Holds as written (after the fact, per-sentence diff, Keep is the answer) but the page gives itself U4 for a control that may lie. Its noise-floor test is the right defence and also the reason U is 3 until someone measures it. The mock's "19 becomes 22" is a hand-written function per source, not a re-derivation. |

Mean of the four: S 3.5, U 3.75, F 3.0 (the 14 new concepts in 7.1: 3.3 / 3.6 / 2.9). Better than the second pass on Surprise, as intended.

### 8.2 Does any earn a 5?

No. Stain is the closest and is a 4 because its engine is published research; a 5 needs the part that is not. The one change that would earn it: make the stain a property of the value, not of the card. A stained address stays hatched when the agent writes it to a note, pastes it into another pane, or puts it in a draft, and a wash in any one place cleans every copy and rewrites the call that used it. That turns Stain from a better approval card into taint tracking you can see and handle across a whole desk, which only a host that owns panes, clipboard and dispatcher can do. (Customs earns it second, if the wall follows panes between Rooms and the second run is a separate provider session.)

### 8.3 Final top ten, whole hub

Ranked by Surprise x Usefulness, ties by Feasibility, using section 2 and 7.1 scores plus 8.1. Anchors checked against each page's section ids.

| # | Concept | S x U | F | Anchor |
| - | --- | :-: | :-: | --- |
| 1 | Stain: wash a stained recipient | 20 | 3 | moonshots.html#stain |
| 2 | Visible hands: grab to steer | 16 | 3 | agent.html#hands |
| 3 | Kin: pull a thread | 16 | 3 | sidebar.html#kin |
| 4 | Change it by pointing | 16 | 3 | settings.html#point |
| 5 | Probation (needs the TRUST-SPEC rule 8 end date first) | 16 | 3 | agent.html#probation |
| 6 | Passing paper: lend, give, copy | 16 | 2 | frontier.html#passing-paper |
| 7 | Customs: a wall for what it remembers | 16 | 2 | moonshots.html#customs |
| 8 | What it can touch | 15 | 4 | portal.html#touch |
| 9 | Rooms | 15 | 3 | sidebar.html#rooms |
| 10 | The bar knows the pane | 15 | 3 | command.html#bar |

Notes: four more concepts also score 15 at F3 (Ask from where it asked, Replay, and at F2 One surface and Mini over everything); I took Rooms and the bar because the hub already builds them first, so rank 9 and 10 are a coin flip. Next in line at 12: Patch cables (frontier.html#patch-cables), Living seams (shell.html#living-seams), Tide (command.html#tide), Pointer tail (command.html#pointer-tail), X-ray (browse.html#xray), Rehearsed update (frontier.html#rehearsed-update), Fork the moment (frontier.html#fork-moment, F1). Bait and Leave it out score 9 and miss. Trust-spec.html#card and #ledger are specs for ideas above (Trust ledger scores 10), so they are not ranked separately. Still no 5 anywhere: hub means stay near S 2.8, with the top ten averaging S 3.7.

### 8.4 The five-minute demo for a skeptic

Only hub ideas, in this order. Each step needs the one before it to be believed.

1. Look again (browse.html#look-again), 40 seconds. A page they read daily, "2 changes since Tuesday", Enter opens at the change. No agent, no setup, and it is the only step they can judge from their own habits. Say aloud that it stores page text for 30 days.
2. Stain (moonshots.html#stain), 2 minutes. Let the agent find an address on a page, show the hatched recipient with Allow switched off, drop the right contact on it, then show the same send with a clean value costing nothing. The skeptic's question, "what if the page lies to the agent", is answered by the host, not by a better prompt. Then press "vouch" yourself and admit it is the weak spot.
3. Visible hands, grab to steer (agent.html#hands), 2 minutes, closing on the Replay and undo ladder (agent.html#replay). Take the agent's hand mid-run, redirect it, then rewind the last step. It shows the same thesis from the other side: every yes can be taken back.

Leave out of the five minutes: Patch cables (a skeptic will ask which real app has typed ports), Bait (best told as a story, weakest as a demo) and Customs (needs Rooms, which do not exist yet).
