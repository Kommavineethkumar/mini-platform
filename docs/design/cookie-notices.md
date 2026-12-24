# Say no to cookie notices

Nearly every site opens with a box that asks to allow tracking. With this on, Mini presses the site's own "Reject all" or "Only necessary" for the person, and a small hand at the top says so.

Labs switch: **Say no to cookie notices** (the Browser's own setting `labsNotices`, off by default). It works in the desktop app, on web pages.

## What a person sees

| Where | What |
|---|---|
| The page | The notice shows for a moment, or not at all, and closes |
| The top bar | A hand, "Mini said no to cookies here", until the next page |
| Site information | The same words, **Show the notice again**, **Say no to cookies here** (a switch for this site, remembered), and how many notices were answered so far |
| The first time | One line that says what happened. Never again after that. |

When Mini leaves a notice, Site information says why: the site offers no plain way to say no, the notice didn't close, or its settings weren't clear.

## Which button

1. The site's "no": Reject all, Only necessary, Continue without accepting.
2. If there is none, the notice's own settings: the optional switches are turned off, checked, and saved.
3. If there is neither (only Accept, or pay or accept), nothing. The box stays for the person.

It finds the notice in two ways:

- **By the tool's own marks** (`core/noticeTools.page.js`): OneTrust, Cookiebot, Usercentrics, Didomi, Quantcast, TrustArc, Sourcepoint, CookieYes, Complianz, Osano, Cookie Consent, iubenda, Klaro, Borlabs, Google's consent page, consentmanager, Cookie Script, HubSpot, Shopify, tarteaucitron and Termly. The marks only say where to look. The label is still read: a "reject" button that a site renamed to "Subscribe to refuse" is left.
- **By its words** (`core/noticeWords.page.js`), when no tool is known: a box that lies over the page, says it is about cookies, and holds a button whose whole label means no, in English, German, French, Spanish, Italian, Portuguese, Dutch, Polish, Swedish, Danish, Norwegian, Hindi, Japanese, Chinese, Russian or Turkish.

A box that also speaks of age, terms to agree to, a newsletter, a discount or an app is not taken for a cookie notice.

## How it works

1. `noticesLab.ts` is the small part that is always there. `notices.ts` loads with the switch.
2. The Browser puts one script into the page in front (`core/notices.page.js`), under a random name. It looks when the page changes, for ten seconds, and then stops for good. A page that finishes loading, or that the person comes back to before the time was up, gets ten seconds more, four times at most. Under a menu or dialog of Mini's own the watch waits.
3. The Browser asks the script how it stands, up to 13 times in those seconds, and checks every answer (`core/notices.ts`).
4. After a press the script checks that the box went. After two tries it leaves it, and that site is not tried again until Mini restarts. A site that loads again after every "no" is left alone after five in a minute.

**Only the page in front.** A page in the background is not drawn, so a hidden box can't be told from one on screen, and Mini would press buttons in pages the person never opened. It starts when the tab is looked at.

**The page still works.** Mini removes and hides nothing. If the notice locked scrolling, the site unlocks it when its own button is pressed.

## Private tabs

They are answered too: that is where people least want tracking. Nothing about them is stored or counted, no line is shown, and a site turned off in one is off for private tabs only, until the Browser closes.

## What it can never do

- Press a button that says accept, agree, continue, subscribe, pay or sign in, or turn a switch on. ("Accept only necessary cookies" is a no, and counts as one.)
- Follow a link to another page, start a download, open a window, or send a form that goes to another site or has something to fill in.
- Press while the person types a password, a card number or a one-time code, or while the keyboard is in a frame it can't see into.
- Press a button that something else covers, that is see-through, or whose spoken name says the opposite.
- Go on once the person presses in the notice themselves. It is theirs.
- Work in an Agent's tab: it would be answering for the Agent. No action was added, so agents and other apps can't ask for it.
- Send anything anywhere. Kept on this device, per workspace: the count, the sites turned off, and that it explained itself.

A page could dress up a button as "Reject all". The press isn't a trusted one, so the page gains little from it, and while the button's code runs, windows, leaving links and downloads are off.

## What it can't do yet

- **Notices in a frame of another site.** The Browser's scripts reach only the page itself. Most Sourcepoint notices and TrustArc's settings are in such a frame, so they stay.
- **Notices in a closed shadow root**, or in an open one that is not right under the page's body and not a known tool's.
- **A window opened later.** WebKit lets a page open a window for a few seconds after the Browser runs any script in it. The press itself is guarded, but a page that waits and opens one afterwards can. This was so before, for every feature that reads a page.
- **Settings left open.** When the settings turn out not to be clear (a switch for "Do not sell my data"), they are already open. Nothing in them is saved.
- **Show the notice again** needs a way back on the site, like "Cookie settings" at the foot of the page. Without one, a line says so and points to Forget this site.

## To try it

`tools/e2e/fixtures/notices/` has a page for each tool and each hard case; its README says what each one should do.
