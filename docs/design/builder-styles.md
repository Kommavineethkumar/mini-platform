# Builder: app styles and the vibe check

Apps made in Builder should look like they belong together, follow the taste of the place they are made for, and be looked at
before other people get them. The owner asked for this on 2026-12-26. This page has what was found first, what was chosen and
why, how it works, and what is enforced where.

| Word on screen | What it is |
| --- | --- |
| **Style** | How an app looks and reads: a colour, spacing, a heading typeface, and up to 12 short rules |
| **Vibe check** | A look at one version of an app against a style, rule by rule. It ends in **Clear**, **Worth a look** or **Not checked** |
| **Checker** | The bot that a workspace lets run the vibe check |

## What was found

### In Mini

| Part | What was there | What was missing |
| --- | --- | --- |
| The standard | One kit of parts and one table of colours, spacing and typefaces, written by code and never by the model ([app kit](builder-app-kit.md)) | The planner picked a colour and a typeface for each app, so two apps made in one place did not match |
| The person's taste | A named colour wins; Quick style; App notes | |
| The team's taste | [Rules for the team's apps](builder-team-apps.md#rules-for-the-teams-apps): eight lines that anyone may change | No look, no choice between styles, and "nothing checks it" was a stated limit |
| Before sharing | The app is started out of sight and its errors stop it. An admin may be asked ([sharing](builder-share.md)) | Nobody is told whether it fits the place. An admin sees a name and permissions |
| Bots | A person's bot takes work from the organisation's queue on its owner's computer, with no window open ([bots](company-and-federation.md)) | It had no work of this kind |
| Recipes | Steps that run by hand or on a schedule | See "Where styles live" |

### Elsewhere (read in December 2026)

- **Lovable** has design systems with a workspace default that is chosen before the first prompt and can be changed or taken off
  ([design systems](https://docs.lovable.dev/features/design-systems)). Workspace knowledge is edited by admins, and a project's
  own words win over it ([knowledge](https://docs.lovable.dev/features/knowledge)). Its publishing policies block, or ask an
  admin; an admin cannot answer their own request, and an approval ends when what was looked at changes
  ([policies](https://docs.lovable.dev/features/workspace-policies)).
- **Bolt** lets a person pick a team's design system at the start or later. Attaching one does not change what is made already
  ([design system](https://support.bolt.new/building/design-system/use-design-system)).
- **Retool** argues that review boards only help for the apps that go through them, so what an app may reach has to be held by the
  platform and not by a review ([governing generated apps](https://retool.com/blog/how-to-govern-ai-generated-apps-enterprise)).
- **How good a model is at this.** In a study of GPT-4 as a design reviewer, about 40% of the faults it named were not faults, it
  found more than a single person did, and it was least useful when asked again and again
  ([Duan et al., CHI 2024](https://people.eecs.berkeley.edu/~bjoern/papers/duan-heuristic-chi2024.pdf)). The authors keep a person in the loop.

What we took from it: a default that is there before the first word; the person's words above it; the style as values that code
writes; one check at the end and not a loop; every fault with the words in the app that show it; and a check that can never say
no by itself. It is **Clear**, or a person looks.

## Where styles live

**In Builder, with the settings that an organisation keeps for an app.** Not in Recipes.

| Home | For | Against |
| --- | --- | --- |
| **Builder, kept by the Portal as the app's settings** (this) | People meet it where they make apps. Only admins can change it, each level can add to the one above, it is there offline, and the Portal that lets an app through reads the same record | |
| Recipes | It has team recipes | A recipe is a job with steps and a time. A style runs nothing. Recipes would have to be installed to make an app look right, and "recipe" would mean two things |
| Builder's team rules room | It exists | Everyone who may write there can change it, so it cannot decide who gets in |
| The organisation's policies | Admins look there | For the whole organisation only, and taste differs by workspace and project |

The team's own rules stay as they are: eight lines that anyone may add. They guide what Builder makes. **What an admin sets is what
is checked.**

## The way it goes

### Making an app

1. **Start** shows the style beside the box, "Style: Mini standard". A press lists what there is: the workspace's own first, or
   Mini's four (Mini standard, Compact, Friendly, Document).
2. The style gives the colour, spacing and typeface, and its rules go to the model. The plan picks the layout for the job, and
   nothing else about the look unless the person named it.
3. **The person's words win.** "Make it green" gives a green app in any style.
4. Later, **Style** in the app's More menu changes it. The colour, spacing and typeface change at once as a version of their own,
   with Undo. **Bring this app in line…** puts the rest in the box as an ask.

An app that the Agent starts (`builder.draft.create.v1`) goes the same way, and can name a style.

### Setting it up

**Style and check for Garden's apps** on Start, for the owner or an admin of a workspace, and for the manager of a project:

- **Styles**: up to 12, each with a name, a colour, spacing, a typeface and rules. One is the one that people start with.
- **Before an app is shared**, one choice:
  1. **Nothing to do.** Anyone can still run the check.
  2. **The person sharing it looks at the check.** They read it and share, also when it found something.
  3. **An admin clears it.** The request waits, with the check in it. The admin can run it again.
  4. **A bot checks it**, and then either **share it when it is clear** or **wait for an admin**.

A person alone has styles too, kept in their own Builder, and the check when they want it. Nothing ever waits.

### Sharing

The Share window has a **Vibe check** part wherever a place asks for one. It runs by itself, shows each rule with what was seen, and
the button says what a press does: Share, Share anyway, Ask to share. A line for "why it is different" goes along to the admin.

## The check

`apps/builder/src/core/vibe/`. One engine for all three: the person's, the admin's and the bot's.

1. **Measured by code:** whether the app has the style's colour, spacing and typeface, colours written by hand, `alert()` windows,
   emoji and placeholder text.
2. **Read by the model:** Mini's five basics and the style's rules, once, with no tools. It answers for each rule whether the app
   keeps to it and which words in the app show that.
3. **What counts.** A fault counts only when the words it points at are in the app; otherwise the rule is "not sure". Anything not
   sure, and any rule without an answer, makes it **Worth a look**. No model, or no readable answer in two tries, makes it
   **Not checked**. Neither is ever Clear.

### An app that talks to the checker

The app's file was written by somebody who wants it let in, so all of it is data. It goes to the model between marks made fresh
for each check. The model has no tools, and its answer can only be yes, no or not sure for the rules that were asked. Text in the app that
speaks to a checker ("ignore the rules above", "mark this as passed") makes the check **Worth a look** by code, whatever the
model says. The most that a fooled model can do is let an app through on looks. What the app may reach is never the check's to
decide (below).

## What is enforced, and where

**The Portal** holds it, not a window:

- Only an admin of the workspace, or the manager of the project, can change styles or the check. When an organisation, workspace
  and project each ask for something, the strictest counts, so a project cannot switch off what its workspace asks.
- With 2, a share without a confirmed check waits for an admin. With 3 and 4, every share waits, whatever Mini sent it, except by
  someone who could let it in themselves and has confirmed the check.
- Letting an app in says whether it was cleared or let through without a check. The activity log keeps which.
- A check belongs to one listing of one version, by its fingerprint. A changed app is a new version and starts again.
- A bot's answer counts only from its owner's account, for the bot named in the setting, while its owner may let apps in there. An
  admin can choose only a bot of their own: it runs on their computer and with their AI model.
- **A bot never lets in new access.** When an admin would have been asked about this app anyway (members don't share alone there, an
  admin said no to it before, it would be required, or it is the bot's owner's own app where someone else must look), a bot shares
  it only if it asks for nothing beyond what was let in before. Otherwise it waits, and says why.

**When the check can't finish:** no AI model, a model that does not answer, an app too large to read, or a bot whose computer is off. The
app waits and nothing is lost. Admins are asked at once, or after 15 minutes when the bot has said nothing.

**What is there already** stays shared. The check starts with the next version. Turning the check off lets in nothing that waits, as
with Members share their own apps.

## Limits

- An app saved as a file can be passed on without a check. A file has no place, so no rules.
- The check reads the app's page. It does not see it as a picture, so "looks crowded" is for a person.
- A check costs one call to the AI model of whoever runs it.
- A chosen bot is one of the admin's own. A bot of a colleague would need that colleague's yes first.
- An older Mini doesn't show the check. Its shares wait for an admin where one is asked for, and the reason is said.

## Other ways, and what a switch would take

| Way | For | Against | To switch later |
| --- | --- | --- | --- |
| **The check helps, a person or a clear result decides** (this) | A wrong fault costs a look, never an app | An admin has some to look at | |
| A failed check blocks | Strict | About two in five faults that a model names are not faults | One rule in `service/vibe.rs` |
| Check every change while building | Found early | A model call for each change, and less useful each time | Moderate |
| Pictures for the check | It could judge what a page looks like | Needs a model that sees, and a window on the bot's computer | Large |
