#!/usr/bin/env python3
"""Generate build-data.js and BUILD.md: every vision flow against shipped Mini.

Reads the 640 flows in flows-data.js (itself generated from FLOWS.md) and the
vision-vs-shipped reports in ../mini-vision-gap/*.md, gives every flow one ship
status, and ranks the next build queue. Run from anywhere, no arguments:

    python3 docs/design/mini-vision/gen-build-data.py

Nothing here judges the code itself: every status is copied from a report, and
the report (and its own evidence label) travels with the row.
"""
import json, os, re, sys
from collections import Counter, OrderedDict

HERE = os.path.dirname(os.path.abspath(__file__))
GAP = os.path.normpath(os.path.join(HERE, '..', 'mini-vision-gap'))
BRANCH = 'claude/project-thread-95n8c5'
LABS_BRANCH = 'claude/project-thread-ho08o6'
BUILDING = ('Merged to main (PR 7, from branch %s): shipped on the TypeScript side, opt-in. '
            'The Rust host half of Trust is being built separately on its own branch.' % BRANCH)
LABS = 'Built behind Labs on %s (first step)' % LABS_BRANCH

# --------------------------------------------------------------------------
# Flows
# --------------------------------------------------------------------------
src = open(os.path.join(HERE, 'flows-data.js'), encoding='utf-8').read()
FLOWS = json.loads(src[src.index('['):src.rindex(']') + 1])
IDS = {f['id'] for f in FLOWS}
assert len(FLOWS) == len(IDS) == 640, len(FLOWS)

PAGES = OrderedDict([
    ('shell.html', 'Shell'), ('sidebar.html', 'Sidebar'), ('start.html', 'Start'),
    ('agent.html', 'Agent'), ('command.html', 'Command'), ('browse.html', 'Browse'),
    ('apps.html', 'Apps'), ('portal.html', 'Portal'), ('settings.html', 'Settings'),
])

# --------------------------------------------------------------------------
# Reports, in precedence order: the first report that gives a flow a real
# status wins. The two shallow first passes come last, as fallbacks.
# 'light' marks a report that says, in its own read-first note, that its
# evidence is thin; 'quote' is that note, verbatim.
# --------------------------------------------------------------------------
SOURCES = [
    dict(file='agent-flows-01-40.md', title='Agent flows 1 to 40, behaviour check', scope='AGT-01 to AGT-40',
         light=False, quote='Evidence "read" = I read the vision frames and the shipped function.',
         remark='AGT-31 to AGT-40 are marked "not checked" here, so those ten fall back to agent-trust.md.'),
    dict(file='agent-flows-41-79.md', title='Agent flows 41 to 79, behaviour check', scope='AGT-41 to AGT-79',
         light=False, quote='read (shallow) = I confirmed the component and its main controls by grep and a short read, but did not compare each state, label or step against the vision.',
         remark='8 rows are "read (shallow)".'),
    dict(file='apps.md', title='Apps slice', scope='apps.html (91 flows)',
         light=True, quote='"Shipped" means the flow\'s headline steps were found. I did not run the app or check every sub-step, copy string or edge state. Shipped is therefore an upper bound.',
         remark='Steps were located by targeted grep with file:line, not read end to end. Rows the report itself calls "Low confidence" are counted as Shipped (unverified) here.'),
    dict(file='browse.md', title='Browse: engines, browser and work apps', scope='browse.html (107 flows)',
         light=False, quote='Nothing was run. Status is from reading code only.',
         remark='After its third pass all 107 flow rows carry [evidence: read]. Its screen rows are thinner (string literals only).'),
    dict(file='portal-flows-checked.md', title='Portal flows, code-checked', scope='92 of the 99 portal.html flows',
         light=False, quote='"read (shallow)" means only the component header and key handlers were read.',
         remark='Leaves out LIB-12, LIB-18, LIB-25, PTL-18, PTL-23, PTL-37 and PTL-39; those come from portal.md.'),
    dict(file='settings-looks.md', title='Settings, looks, themes and customisation', scope='settings.html (104 flows)',
         light=False, quote='Evidence: read = I opened the code and read the logic; name-only = I only matched names/headers.',
         remark='17 rows are name-only, and none of those is marked Shipped.'),
    dict(file='shell-sidebar.md', title='Shell and sidebar (third pass)', scope='shell.html and sidebar.html (67 flows)',
         light=False, quote='V = I opened the shipped file and confirmed the behaviour named.',
         remark='Third pass: all 67 rows read; the four Missing rows rest on behaviour searches.'),
    dict(file='start-command.md', title='Start and Command', scope='start.html and command.html (93 flows)',
         light=False, quote='A name-only row is never called Shipped.',
         remark='Does not draw NTF-08, NTF-11, VOI-08, VOI-17 or VOI-18; settings-looks.md and the portal reports cover them.'),
    dict(file='agent-trust.md', title='Agent and trust (first pass)', scope='agent.html (79 flows), fallback only',
         light=True, quote='Shipped* means "a component exists at the vision\'s own named path and does the same job by name"; I did not confirm each state, key and motion. Treat every Shipped* as INFERENCE, not VERIFIED.',
         remark='Used only for AGT-31 to AGT-40, which the behaviour check did not reach.'),
    dict(file='portal.md', title='Portal, Library, Builder (first pass)', scope='portal.html (99 flows), fallback only',
         light=True, quote='Only 7 of the 99 flows were checked by reading code (rows marked "(read)").',
         remark='Used only for the 7 rows portal-flows-checked.md leaves out; LIB-25 stays Undetermined.'),
]
SRC_INDEX = {s['file']: i for i, s in enumerate(SOURCES)}

APP_PREFIX = ('NOTES', 'TEAM', 'SCHED', 'CHECK', 'FOCUS', 'DASH', 'CAP', 'CANVAS', 'CREATE', 'MOLD', 'SYSMON')
ID_RE = re.compile(r'^(?:\*\*)?([A-Z][A-Z0-9]*(?:-[A-Z]+)?-\d{2})\b')

def clean(text, limit):
    t = text.replace('\\|', '|').replace('**', '').replace('`', '')
    t = re.sub(r'\s+', ' ', t).strip()
    if t in ('—', '-', '–'):
        t = ''
    if len(t) > limit:
        cut = t[:limit].rsplit(' ', 1)[0].rstrip(',;:(')
        t = cut + '…'
    return t

def ids_in_first_cell(cell, fname):
    c = cell.strip()
    m = re.match(r'^(?:\*\*)?APP-REMOTE-01 to -11', c)
    if m:
        return ['APP-REMOTE-%02d' % n for n in range(1, 12)]
    if fname == 'agent-flows-41-79.md':
        m = re.match(r'^(\d{2})\b', c)
        if m:
            return ['AGT-' + m.group(1)]
    m = ID_RE.match(c)
    if not m:
        return []
    fid = m.group(1)
    if fid.split('-')[0] in APP_PREFIX:
        fid = 'APP-' + fid
    return [fid] if fid in IDS else []

def norm_status(raw):
    r = raw.replace('**', '').strip().lower()
    if r.startswith('shipped*') or r.startswith('likely shipped') or r.startswith('present?'):
        return 'unverified'
    if r.startswith('shipped (read, keyboard only)'):
        return 'unverified'
    if r.startswith('shipped') or r == 's' or r.startswith('s (') or r.startswith('s '):
        return 'shipped'
    if r.startswith('partial') or r == 'p' or r.startswith('p (') or r.startswith('p '):
        return 'partial'
    if r.startswith('missing') or r == 'm' or r.startswith('m (') or r.startswith('m '):
        return 'missing'
    return 'none'   # not checked, undetermined, possible gap, …

def norm_evidence(fname, ev_cell, raw, note, status):
    e = (ev_cell or '').strip().lower()
    if e:
        if e.startswith('read (shallow)'):
            return 'shallow'
        if e.startswith('read'):
            return 'read'
        if e.startswith('name'):
            return 'name'
        return 'none'
    rl, nl = raw.lower(), note.lower()
    if fname == 'apps.md':
        return 'grep'
    if fname == 'browse.md':
        # pass 3 tagged all 107 flow rows [evidence: read]
        m = re.search(r'\[evidence: ([^\]]+)\]', note)
        return 'read' if (m is None or m.group(1).startswith('read')) else 'grep'
    if fname == 'shell-sidebar.md':
        if status == 'missing':
            return 'search'
        return 'read'
    if fname == 'agent-trust.md':
        return 'name' if status == 'unverified' else 'grep'
    if fname == 'portal.md':
        if 'keyboard only' in rl:
            return 'shallow'
        return 'read' if '(read' in rl else 'name'
    return 'none'

def parse_report(fname):
    path = os.path.join(GAP, fname)
    lines = open(path, encoding='utf-8').read().splitlines()
    rows = OrderedDict()
    hdr = None
    for i, line in enumerate(lines):
        if not line.startswith('|'):
            if line.startswith('#'):
                hdr = None        # a new section; blank lines inside a table keep its header
            continue
        if line.startswith('|---') or line.startswith('| ---'):
            continue
        cells = [c.strip() for c in line.replace('\\|', '\x00').strip().strip('|').split('|')]
        cells = [c.replace('\x00', '\\|') for c in cells]
        if i + 1 < len(lines) and re.match(r'^\|\s*:?-{3}', lines[i + 1]):
            hdr = [c.lower() for c in cells]
            continue
        if not hdr:
            continue
        fids = ids_in_first_cell(cells[0], fname)
        if not fids:
            continue
        col = lambda pred: next((j for j, h in enumerate(hdr) if pred(h)), None)
        si = col(lambda h: 'status' in h)
        if si is None or si >= len(cells):
            continue
        ni = col(lambda h: 'missing' in h or 'note' in h)
        fi = col(lambda h: 'file' in h)
        ei = col(lambda h: h == 'evidence')
        raw = clean(cells[si], 70)
        note = cells[ni] if ni is not None and ni < len(cells) else ''
        refs = cells[fi] if fi is not None and fi < len(cells) else ''
        ev_cell = cells[ei] if ei is not None and ei < len(cells) else ''
        status = norm_status(cells[si])
        if fname == 'apps.md' and status == 'shipped' and 'low confidence' in (note + refs).lower():
            status = 'unverified'
        ev = norm_evidence(fname, ev_cell, cells[si], note, status)
        if status == 'shipped' and ev == 'name':
            status = 'unverified'
        note = re.sub(r'\s*\[evidence: [^\]]+\]\s*', ' ', note)
        for fid in fids:
            if fid in rows:
                continue          # first table wins (the flow table comes first)
            rows[fid] = dict(s=status, raw=raw, ev=ev, note=clean(note, 260), refs=clean(refs, 190), src=SRC_INDEX[fname])
    return rows

REPORT_ROWS = {s['file']: parse_report(s['file']) for s in SOURCES}

# --------------------------------------------------------------------------
# Closest full-window screen for a flow (curated; screens/ has no flow ids).
# --------------------------------------------------------------------------
SCREEN_PREFIX = [
    ('APP-NOTES', '18-notes'), ('APP-FILES', '19-files'), ('APP-TERM', '20-terminal'), ('APP-TEAM', '21-teamboard'),
    ('APP-SCHED', '22-schedule'), ('APP-DASH', '23-dashboard'), ('APP-SYSMON', '24-sysmon'), ('APP-CAP', '25-capital'),
    ('APP-EDIT', '26-editor'), ('APP-VAULT', '35-vault'), ('APP-CANVAS', '39-canvas'), ('APP-CHECK', '40-checkin'),
    ('APP-MOLD', '43-moldable'), ('APP-READER', '11-reader'), ('APP-FOCUS', '16-shutter'), ('SYN-0', '49-relay'),
    ('SYN-10', '49-relay'), ('SYN-11', '49-relay'), ('A11Y', '89-access'),
]
SCREEN_IDS = {
    '27-first-run': 'ONB-01', '51-onboarding': 'ONB-02 ONB-03 ONB-04 ONB-05 ONB-06 ONB-07 ONB-08 ONB-09 ONB-10 ONB-11 ONB-12 ONB-13 ONB-14 ONB-15 ONB-16 ONB-17',
    '60-door': 'ACC-03 ACC-04 ACC-06', '59-seasons': 'ACC-22 ACC-23',
    '10-browser': 'BRW-01 BRW-02 BRW-04 BRW-12 BRW-15', '11-reader': 'BRW-07', '42-history': 'BRW-18',
    '76-extensions': 'BRW-19', '75-xray': 'BRW-20', '74-engine-lens': 'ENG-05 ENG-06 ENG-07',
    '02-rooms': 'TAB-18', '84-lanes': 'TAB-19', '58-journal-tape': 'TAB-11 TAB-20 TAB-21', '57-gravity': 'TAB-04',
    '01-home': 'SHL-02 SHL-03 SHL-04 TAB-16 TAB-17', '52-widgets': 'TAB-26 LIB-20 LIB-21 LIB-22',
    '44-layout-picker': 'SHL-13 SHL-14 SHL-15', '45-share-layout': 'SHL-17 SHL-18 SHL-19', '54-rewind-desk': 'SHL-22',
    '28-lock': 'SHL-29', '07-palette': 'SRC-01 SRC-02 SRC-03 SRC-05 SRC-06 SRC-07',
    '32-inbox': 'NTF-02 NTF-10', '50-requests': 'NTF-03 NTF-04', '36-voice': 'VOI-01 VOI-02 VOI-03 VOI-04 VOI-06 VOI-07',
    '53-menubar': 'VOI-12 VOI-13', '61-glance-lock': 'VOI-16', '86-one-glance': 'VOI-15',
    '06-agent-chat': 'AGT-01 AGT-02 AGT-03', '03-approval': 'AGT-13', '04-trust-ledger': 'AGT-15 AGT-16', '64-leash': 'AGT-12',
    '05-visible-hands': 'AGT-68', '65-replay': 'AGT-22', '68-notebook': 'AGT-26 AGT-27 AGT-28', '67-guests': 'AGT-53 AGT-54 AGT-55',
    '37-recipes': 'AGT-62 AGT-63 AGT-64 AGT-65 AGT-67', '66-recipes-by-doing': 'AGT-66', '31-activity': 'AGT-56 AGT-72',
    '69-channels': 'AGT-76', '77-copilot-terminal': 'APP-TERM-09',
    '46-library': 'LIB-01 LIB-02', '47-install-flow': 'LIB-03 LIB-04 LIB-05 LIB-09', '29-launcher': 'LIB-17 LIB-18',
    '38-builder': 'BLD-01 BLD-03 BLD-06', '15-dryrun': 'PTL-32', '34-portal-store': 'PTL-36',
    '41-settings-general': 'SET-01 SET-02', '17-settings-look': 'SET-06 SET-10 SET-11', '33-quick-style': 'SET-13 SET-14 SET-15 SET-16 SET-17',
    '83-hyper': 'SET-04 SET-05', '98-rehearsed-update': 'UPD-04 UPD-06',
    '12-premended': 'STA-02 STA-03 STA-04 STA-05 STA-06 STA-07 STA-08 STA-09 STA-10 STA-11 STA-12 STA-14 STA-16 STA-17 STA-18 STA-20',
}
SCREEN_OF = {}
for scr, ids in SCREEN_IDS.items():
    for fid in ids.split():
        assert fid in IDS, fid
        SCREEN_OF.setdefault(fid, scr)
def screen_for(fid):
    if fid in SCREEN_OF:
        return SCREEN_OF[fid]
    for pre, scr in SCREEN_PREFIX:
        if fid.startswith(pre + '-') or (pre.endswith('-0') and fid.startswith(pre)):
            return scr
    return ''
SCREEN_FILES = {os.path.splitext(n)[0] for n in os.listdir(os.path.join(HERE, 'screens')) if re.match(r'\d\d-', n)}
SCREEN_TITLES = {}
for m in re.finditer(r'href="screens/(\d\d-[^".]+)\.html"><span class="n">\d+</span><b>(.*?)</b>',
                     open(os.path.join(HERE, 'screens.html'), encoding='utf-8').read()):
    SCREEN_TITLES[m.group(1)] = re.sub(r'<[^>]+>', '', m.group(2)).replace('&amp;', '&')

# --------------------------------------------------------------------------
# One status per flow
# --------------------------------------------------------------------------
STATUS_ORDER = ['shipped', 'unverified', 'partial', 'missing', 'none']
LABEL = {'shipped': 'Shipped', 'unverified': 'Shipped (unverified)', 'partial': 'Partial', 'missing': 'Missing', 'none': 'Not assessed'}
out_flows = OrderedDict()
for f in FLOWS:
    pick = None
    for s in SOURCES:
        r = REPORT_ROWS[s['file']].get(f['id'])
        if not r:
            continue
        if pick is None:
            pick = r
        if r['s'] != 'none':
            if pick is not r:
                r = dict(r, fell=SOURCES[pick['src']]['file'])
            pick = r
            break
    if pick is None:
        pick = dict(s='none', raw='', ev='none', note='No report has a row for this flow.', refs='', src=-1)
    row = dict(s=pick['s'], raw=pick['raw'], ev=pick['ev'], note=pick['note'], refs=pick['refs'], src=pick['src'])
    if pick.get('fell'):
        row['fell'] = pick['fell']
    scr = screen_for(f['id'])
    if scr:
        assert scr in SCREEN_FILES, scr
        row['scr'] = scr
    out_flows[f['id']] = row

PAGE_OF = {f['id']: f['page'] for f in FLOWS}
def tally(ids):
    c = Counter(out_flows[i]['s'] for i in ids)
    return {k: c.get(k, 0) for k in STATUS_ORDER}
TOTAL = tally(IDS)
BY_PAGE = OrderedDict((p, tally([f['id'] for f in FLOWS if f['page'] == p])) for p in PAGES)
NEW_IDS = [f['id'] for f in FLOWS if f['isNew']]
EV_SHIPPED = Counter(out_flows[i]['ev'] for i in IDS if out_flows[i]['s'] == 'shipped')
SRC_USED = Counter(out_flows[i]['src'] for i in IDS)
assert sum(TOTAL.values()) == 640

# --------------------------------------------------------------------------
# Concepts: the build-first five and the next build queue.
# Scores are CRITIQUE.md's (S surprise, U usefulness, F feasibility).
# Each concept carries its own status in the reports ('ev'), cited, and the
# flows that are its own surface. Gap = the concept's own status (Missing 1,
# Partial 0.6, Shipped but unverified 0.2, Shipped 0), averaged with its
# linked flows when it has them, the concept counting double.
# --------------------------------------------------------------------------
FACTOR = {'missing': 1.0, 'partial': 0.6, 'unverified': 0.2, 'shipped': 0.0}

def concept_gap(c):
    ce = [FACTOR[e[0]] for e in c.get('ev', []) if e[0] in FACTOR]
    fl = [FACTOR[out_flows[i]['s']] for i in c.get('flows', []) if out_flows[i]['s'] in FACTOR]
    cm = sum(ce) / len(ce) if ce else None
    fm = sum(fl) / len(fl) if fl else None
    if cm is not None and fm is not None:
        return (2 * cm + fm) / 3
    return cm if cm is not None else (fm if fm is not None else 0.0)

FIRST = [
    dict(n='Rooms, with Kin', href='rooms-spec.html', cost='M', building=True,
         status='Merged to main (PR 7, from branch %s): shipped on the TypeScript side, opt-in; see ROOMS-BUILT.md' % BRANCH,
         spec='ROOMS-SPEC.md (13 PR-sized steps)', flows=['TAB-18'],
         ev=[('missing', 'Rooms: 0 of 26 spec requirements are covered by Rooms code; 7 have building blocks the spec reuses.', 'shell-sidebar.md §11'),
             ('missing', 'Screen 02, Rooms and Kin: no rooms module, no Miniature, no kinOf, no Hallway.', 'shell-sidebar.md §8')]),
    dict(n='One approval card + Trust ledger, with Earned leash', href='trust-spec.html', cost='M', building=True,
         status='Merged to main (PR 7, from branch %s): shipped on the TypeScript side, opt-in; see TRUST-BUILT.md. The Rust host half of Trust is being built separately on its own branch' % BRANCH,
         spec='TRUST-SPEC.md (15 PR-sized steps)', flows=['AGT-13', 'AGT-15', 'AGT-16', 'AGT-54', 'AGT-59'],
         ev=[('partial', 'The card exists as RequestCard and the Requests page, without the four cells What / Where / Cost / Undo.', 'agent-trust.md §8'),
             ('partial', 'Rules carry expiresAt in the host, but there is no ledger view of uses, last use or source, and no Strike.', 'agent-trust.md §8'),
             ('missing', 'Earned leash: no clean-use counter, proposal card or ceilings (searches for cleanStreak, proposeRule, widen leash: no hits).', 'agent-trust.md §8')]),
    dict(n='The bar knows the pane, with Pointer tail', href='command.html#bar', cost='L', building=False,
         spec='command.html#bar, #pointer-tail', flows=['SRC-01', 'SRC-02', 'SRC-05', 'SRC-06', 'SRC-15', 'SRC-16', 'SRC-17', 'SRC-18'],
         ev=[('partial', 'Screen 07: the palette is centred in the window, not anchored to the pane, and shows no preview of a verb\'s result.', 'start-command.md §3')]),
    dict(n='Pre-mended', href='settings.html#premended', cost='M', building=False,
         spec='settings.html#premended; settings-looks.md §7 slice 2',
         flows=['STA-02', 'STA-03', 'STA-05', 'STA-07', 'STA-10', 'STA-11', 'STA-12', 'STA-14', 'STA-16', 'STA-17', 'STA-18', 'STA-20'],
         ev=[('missing', 'No three-part error card in ui/kit; the shipped ErrorState is an icon, a title, one sentence and Try again. Nothing stages a fix.', 'settings-looks.md §3')]),
    dict(n='What it can touch, with Dry-run the past', href='portal.html#touch', cost='M', building=False,
         spec='portal.html#touch, #dryrun', flows=['LIB-03', 'LIB-04', 'LIB-05', 'LIB-09', 'BLD-02', 'PTL-32'],
         ev=[('partial', 'capabilityInfo gives one sentence per capability, shown as a list: no lit map, no press-to-revoke.', 'portal.md §2b'),
             ('partial', 'Policies have draft, diff and restore; the impact preview runs synthetic work orders, not 30 days of real history.', 'portal.md §2b')]),
]

QUEUE = [
    dict(n='Stain: wash a stained recipient', href='moonshots.html#stain', S=4, U=5, F=3, top=1, size='L',
         spec='moonshots.html#stain; CRITIQUE.md §8.2',
         ev=[('missing', 'Screen 09: no origin tag on data; the agent has only a per-turn tainted boolean that picks a memory scope.', 'browse.md §8'),
             ('missing', 'No stain on values, no wash with a contact, no Vouch step.', 'agent-trust.md §8 (name-only)')],
         pr='Carry an origin on values: strings the browser wraps as untrusted (apps/browser/src/core/injection.ts) keep a tag through the agent guard (apps/agent/src/core/guard.ts) onto tool arguments, and a call that would send one raises a "stained" flag on the request. Tests only; the hatching on the approval card (merged) comes next.',
         built=LABS + "agent-side origin tracking (apps/agent/src/core/stain.ts) flags calls that send page text out of Mini, and since round five the flag travels on actions.invoke to the host, which always asks; the approval card shows the host's stain line with only Allow once and Don't allow. Round eight feeds the wash a team workspace's own address and members, and remembers approved clean recipients on the device with Forget. Round seven added wash and Vouch on the Agent's own request card: an exact-match washable value (an approved earlier recipient, a value from the person's own message) can be washed or vouched for by the person's press, which changes what the card says and never the host's ask. Round twelve keeps those presses on this device for a day, for the same run only, with Take back in the memory sheet. Round nineteen makes a vouch need the value's page text open on the card and its exact words ticked there; round twenty-two marks page text from earlier turns in the same chat too; round twenty-five marks money amounts, matched by what they say. Round twenty-seven: pasted or handed-in text can\'t be washed as typed. Round twenty-nine: a shelf of the person's clean addresses on the request card, dropped on a marked copy to ask the host the same swap as Swap for. Round thirty-two: a marked value keeps its mark when a later run reads it back from a note or another Mini app (\"by way of Notes\"). Round thirty-five: a value's mark survives the agent's memory. Round thirty-eight: where else the run put a marked value. Round forty: swap in the note too. Round forty-three: swap in every place. Off by default: a routine that quotes a page would stop on every run."),
    dict(n='Kin: pull a thread', href='sidebar.html#kin', S=4, U=4, F=3, top=3, size='M',
         spec='ROOMS-SPEC.md §3.8, open question 11', after='Rooms (merged)', flows=['TAB-18'],
         ev=[('missing', 'SbEntry has no kin field and no app publishes one; needs a contract change in packages/types.', 'shell-sidebar.md §11 (3.8)')],
         pr='Add an optional from: KinLink[] to SbEntry in packages/types and have the Browser publish "opened" from a tab\'s opener (the default in DECISIONS.md R11), with a contract test. "Show kin" in the sidebar is the next PR.',
         built=LABS + ': from: KinLink[] on sidebar entries (sdk/types/sidebar.ts, contract cases in sdk/js/contract/sidebar-kin.cases.json); the Browser publishes "opened" from a tab\'s opener, and Rooms shows the kin mark and "Show kin". The Rust host keeps from since Trust PR 14 and runs the same shared cases, so the links reach the shell and survive a reload; "Show kin" now pulls the whole thread (the chain a tab was opened from and what was opened from it), and since round nine an open Browser relative on the thread has "Open beside", which puts it and the row in two panes with Undo, and the miniature rings panes showing a relative. Round twelve adds found links from the Agent\'s runs and cites links between pinned notes, both checked by the host; found rows show only with the switch on; round seventeen adds real sources from hand-offs (a Browser download opened in the Reader names its tab, an Agent diff or file opened in the Editor names the chat, stamped by the shell so an app can name only itself), and the Editor and Reader publish opened from them on pinned items. Round twenty adds Make a stack: a pulled thread\'s Browser tabs gathered into one group on a press, with Undo; round twenty-two brings Kin to the default Thread + Lens sidebar; round twenty-five lets a page saved to Notes cite its tab. Round twenty-seven links a tab the Agent opened to the chat that found it. Round twenty-nine: loose tabs that came from one another get one line offering Stack them (with Undo) or Not now, and Tidy keeps each such set in one pile. Round thirty-two: a tab opened from a link in a Terminal session, a pinned PDF or a pinned file says "Opened from" that row. Round thirty-four: Open beside for another app\'s row on a thread. Round thirty-seven: links followed from pinned notes. Round forty-one: reopen a closed tab on a thread. On by default since round five: nothing waits on the host and it changes no permissions. Flow TAB-18 keeps its reported status.'),
    dict(n='Change it by pointing', href='settings.html#point', S=4, U=4, F=3, top=4, size='L',
         spec='settings.html#point; settings-looks.md §7 slice 10',
         ev=[('missing', 'Shape by pointing: Missing; the layout editor\'s Inspector is numeric geometry.', 'settings-looks.md §5')],
         pr='A part registry: each region in ui/shell/src/frame/layoutEdit/shellRegions.ts names the settings ids that style it, with a test that every id resolves in Settings search. The pointing overlay reads it in the next PR.',
         built=LABS + ': the part registry (ui/shell/src/frame/layoutEdit/partRegistry.ts, with a test that every id resolves in Settings search) and the pointing overlay, opened from the palette command "Change it by pointing". Round seven opens a small panel by the pointed part with its plain settings as live controls (same setters as Settings) and Undo, and round ten opens it with ⌘, over a part or a two-finger long press on touch, leaving ⌘, as Settings everywhere else. Round thirteen reaches parts inside an app frame: an app that names its parts (Notes first) answers where the pointer is, and the panel opens that app\'s settings at the matching row; round fourteen reaches those parts with Tab and the arrows and names parts in the Editor and the Browser; round fifteen names parts in the Agent (message box, conversation, run details, tasks, stream) and Canvas (comments, inspect), and round seventeen the Terminal screen (Font size), each opening a setting that already exists; Files and the Reader have no settings to point at yet. Round thirty-one: a two-finger hold over an app pane opens that part panel, reported by each app SDK. Round thirty-four: an app part can name up to five settings. Round thirty-seven: Voice and System Monitor name their parts. Round forty-one: a map of every part. Round forty-four: Change this… from the palette. Round forty-seven: the Island\'s own settings. Round forty-nine: Remote\'s own settings. Round fifty-one: Recipes and the Dashboard. Round fifty-three: only that part\'s settings. Round fifty-five: parts inside an app\'s settings. Round fifty-seven: the part\'s rows marked. Round fifty-nine: marks on an app\'s settings page. Round sixty-one: Undo after the panel closes. Round sixty-three: Command-Z after the panel closes. Round sixty-five: the top bar\'s own rows. Round sixty-seven: numbers change in place. Round sixty-nine: type a number in the panel. Round seventy-one: the whole Top bar\'s rows and pane names. Round seventy-three: the Split line. Round seventy-five: the settings count. On by default since round three. Round twenty changes an app part\'s plain on/off or list setting in the panel, with Undo, behind its own switch labs.pointlive, off until seen in a running Mini. Round twenty-three makes the gesture reach into apps: ⌘, over Notes\' list opens its panel at once. Round twenty-five makes in-place Undo check what is saved now and keeps guard-like settings to their page. Round twenty-eight adds a one-time hint the first time ⌘, opens all of Settings.'),
    dict(n='Earned leash', href='agent.html#probation', S=4, U=4, F=3, top=5, size='M',
         spec='TRUST-SPEC.md §6.12, steps 9b and 9c', after='the Trust ledger (merged on the TypeScript side; the Rust host half is being built)', flows=['AGT-12', 'AGT-15'],
         ev=[('missing', 'None found: no clean-use counter, rewind-aware reset, proposal card or ceilings.', 'agent-trust.md §8')],
         pr='The pure half of TRUST-SPEC step 9b on the TypeScript side: leashProposal and maxLeash in ui/shell/src/state/trustModel.ts with the spec\'s table (streak 2 gives none, 3 gives level 2, send and delete never pass 2, pay and install never propose).',
         built=LABS + ': the pure model in ui/shell/src/state/leash.ts (streak per kind and place, maxLeash read off the Trust matrix, leashProposal, accept, decline and rewind) and the proposal card frame/LeashProposal.tsx. Kept out of trustModel.ts because the Trust branch is changing it. The Trust lane has since wired it: the host offers proposals behind the Labs switch Earned leash (labs.leash), the Trust ledger shows them in a leash strip, and pane headers show the leash mark (Trust PRs 34 and 64).'),
    dict(n='Visible hands: grab to steer', href='agent.html#hands', S=4, U=4, F=3, top=2, size='M',
         spec='agent.html#hands; screen 05', flows=['AGT-68', 'AGT-09'],
         ev=[('partial', 'Browser only: an agent cursor, highlight and label, and a control bar with Pause and Take over. No named cursor per agent, no trail, no grab to take over.', 'agent-trust.md §8 (read)')],
         pr='Grab to pause: a press on the agent cursor in apps/browser/src/overlay.ts pauses the run through the existing ControlBar pause, and the cursor keeps a short trail of its last three targets (none under reduced motion).',
         built=LABS + ': grab to pause and a trail of the last three targets, in the Browser for off-screen engine pages (the Chromium pack). Native pages need engine-side overlay work in crates/.'),
    dict(n='Passing paper: lend, give, copy', href='frontier.html#passing-paper', S=4, U=4, F=2, top=6, size='L',
         spec='frontier.html#passing-paper; screen 92', after='Rooms and the approval card (merged)',
         ev=[('missing', 'Screen 92: no symbols for it anywhere in ui/shell, ui/kit or apps.', 'portal.md §2b')],
         pr='Pure model: a pane-share record {mode lend | give | copy, holder, canEdit, revokedAt} and a "What crossed" log entry in ui/shell/src/state, with tests that revoking ends a lend and never touches a copy. No network yet.',
         built=LABS + ': the model and a local store (ui/shell/src/state/passingPaper.ts), "Pass this pane…" and "What crossed" in a pane\'s View options, with Lend / Give / Copy and End lend. Round eight makes a pass to another Room on this device real: Lend shows the pane there view-only (or editable) with a band and Give it back, End lend takes it back at once, Give moves it with Undo, Copy adds an unlinked pane. Round ten adds the owner\'s dashed Lent to strip, Ask for it back (the holder answers with their own press), and lends to a window in no Room. Round twelve gives or copies to such a window too, keeps a lend across a tab\'s reload and lets a pass that hasn\'t opened be called off. Round fourteen makes Copy ask the app for a real duplicate (Notes first), and round fifteen adds the Editor (a "name copy" file beside the original, never overwriting) and Canvas (a board kept only on this device); round sixteen adds the Browser (the page again in a new tab of its own, never for mail, sign-in, bank, payment or health pages), and round seventeen the Agent (a new chat with the thread so far, with no run started and no lasting yes, approvals or goal carried over). Round nineteen makes Keep a copy on a Give keep a real duplicate. Round twenty-two lets a pane lent view only be scrolled, while clicks and typing still never reach it; round twenty-five lets a pane be dragged onto another Room to pass it. Round twenty-eight lets the person pick where the pane lands. To a person it is still a preview: nothing leaves the device. Round thirty: a pane handed to a room or window opens where the person was reading (view.position). Round thirty-three: a lent pane can follow its owner\'s scroll.'),
    dict(n='Customs: a wall for what it remembers', href='moonshots.html#customs', S=4, U=4, F=2, top=7, size='L',
         spec='moonshots.html#customs; CRITIQUE.md §8.1', after='Rooms (merged)',
         ev=[('missing', 'No report searched for Customs; it stands on Rooms, which have 0 of 26 requirements shipped.', 'shell-sidebar.md §11; CRITIQUE.md §8.1')],
         pr='Tag each agent memory write with the room it was made in (apps/agent/src/core/memory) so a later run can be limited to one room; no wall yet, only the tag and a test that a run in room A cannot read room B\'s tagged items.',
         built=LABS + 'Agent notes carry the room they were written in, a run in a room reads only shared notes and its own room\'s, and the shell tells only the Agent its room through a room bridge message (CONTRACT §5). Round four adds the wall: when another room\'s note would answer better, the run gets a customs note naming that room and never the content, and the step shows "Bring it into this room", which only the person can press and which copies that one note. Round seven makes the crossing real: the Agent asks the shell with room.ask, the shell shows its own card, and only the person\'s press switches Room and leaves the question as an unsent draft there. Round six added "Ask in <room> instead", a short note with the question to edit and copy into that room; it moves nothing, because no bridge call lets an app switch Room. Round eleven walls tool results too: a result read in one Room is kept there, and a run in another Room gets a customs note instead unless the person presses Bring them into this room. Round thirteen walls the assistant\'s own replies the same way and adds Send them back, with Undo. Round fifteen puts the stop rule on a table of 23 tested questions: it now compares how much of the question each note holds (a 0.15 margin and at least two shared words), and a test shows no word of the other Room reaches the model. Round sixteen matches words across their forms for Customs only ("renewal" and "renews", "payment" and "paid"), leaving everyday memory search on its plain stem, with 34 table rows. Round nineteen lets the person read and edit a note before it crosses; an edited note crosses as their words only. Round twenty-one walls the person\'s own messages too: what they type in a Room stays there, and a run in another Room reads only that it stays. Round twenty-four walls the hallway: a run outside every Room reads only what belongs to no Room. Round twenty-six walls runs that no Agent window starts (schedules, bot turns, the bar\'s asks, sub-tasks) the same way. Round twenty-nine: the run page shows what a run carries, in counts by where each thing is kept, and what stayed at the border. Round thirty-two: the record counts tool results read as the run works, and the chat shows it in one line. Round thirty-five: walls on notes a run writes into Notes. Round thirty-eight: walls on workspace files. Round forty: instruction files written in another Room stay at the border. Round forty-two: walls on panes. Round forty-five: calls that name no tab. Round forty-seven: walls on the Terminal. Round forty-nine: commands that reach files unnamed. Round fifty-one: Terminal and Editor panes in a Room. Round fifty-three: walls on other apps\' stores. Round fifty-five: companions and handoffs keep the Room. Round fifty-seven: walls on MCP tools. Round fifty-nine: the far side of the crossing, and Start fresh. Round sixty-one: a wall on a bot\'s memory. Round sixty-three: a value per Room. Round sixty-five: a wall on the side chat. Round sixty-seven: helpers report what they read. Round sixty-nine: send a memory note back. Round seventy-one: a paste with another Room\'s words. Round seventy-three: a paste from another Room\'s pane. Round seventy-five: the paste check in the side chat. Off by default: not checked in a running Mini.'),
    dict(n='What it can touch', href='portal.html#touch', S=3, U=5, F=4, top=8, size='M', first=5,
         spec='portal.html#touch; screens 14 and 47', flows=['LIB-03', 'LIB-04', 'LIB-05', 'LIB-09', 'BLD-02'],
         ev=[('partial', 'capabilityInfo gives one sentence per capability, shown as a list: no lit map, no press-to-revoke, no new access lit on update.', 'portal.md §2b')],
         pr='A CapabilityMap component over ui/shell/src/pages/common/capabilities.ts (lit tiles, amber for sensitive, each tile also a sentence for screen readers), shown in InstallFlow\'s permission review in place of the list.',
         built=LABS + "CapabilityMap in the install, update and incoming reviews, and press-to-revoke on an app's Library page; since round five a revoke of a grant made from a request can be undone for 10 seconds (install grants have no re-grant path, and the tile says so), and lit tiles show when an agent last used them. Round eleven adds an In plain words list beside the map and a compact two-column form. Round nine tells an update's new access from wider access and what it no longer asks for, offers Keep current, Update without new access or Accept and update, and ends an install on a ready screen; a package from a file says its publisher is not verified; round eighteen marks each tile with how often agents used it in 30 days and sums up used versus allowed, without any bulk action; round twenty-one puts every installed app on one map in Settings, Privacy and data, with Revoke and Undo per app, and no Revoke where an install grant could not be undone; round twenty-four shows the map on the Library\'s app page, with what an update changes. Round twenty-seven maps what agents may reach without asking, with Revoke and Undo. Round thirty: the access map on Publish, with what is new since the copy on this computer. Round thirty-two: the same map in Portal approvals, with what a new version adds. Round thirty-five: the same map in Builder, with what the code uses. Round thirty-seven: Ask me first for all of it, with Undo. Round forty: agents in this app on its Library page. Round forty-three: four cells on install reviews. Round forty-five: four cells on the Installed page. Round forty-seven: Ask me first for what went unused. Round forty-nine: Don't allow any of it. Round fifty-one: Ask me first in an app. Round fifty-three: tick it again for 10 minutes. Round fifty-five: one put-back shared with Settings. Round fifty-seven: agent yeses in Don't allow any of it. Round fifty-nine: Allow again per area. Round sixty-one: what an update added, on trial. Round sixty-three: the map in the pane. Round sixty-five: Ask me first from the pane sheet. Round sixty-seven: the trial note and what went unused. Round sixty-nine: the app is told it lost access. Round seventy-one: every window's views are told. Round seventy-three: a revoked microphone stops at once. Round seventy-five: Files reacts to a taken-back folder. On by default."),
    dict(n='The bar knows the pane', href='command.html#bar', S=3, U=5, F=3, top=10, size='L', first=3,
         spec='command.html#bar; start-command.md §7 item 18',
         flows=['SRC-01', 'SRC-02', 'SRC-05', 'SRC-06', 'SRC-15', 'SRC-16', 'SRC-17', 'SRC-18'],
         ev=[('partial', 'Screen 07: the palette is centred in the window, not anchored to the pane; no previews.', 'start-command.md §3')],
         pr='Anchor ⌘K to the focused pane: Palette.tsx reads the focused pane\'s rect from Panes.tsx, opens over it and lists that app\'s own verbs first. Previews of a verb\'s result are the next PR.',
         built=LABS + '⌘K opens over the focused pane (panes 420px wide or more) with a tab pointing at it, and the app\'s own commands lead under "In <app>" with a small boost while typing. Round four adds previews for the shell\'s own layout commands: a ghost outline of where the pane will go, drawn over the panes; nothing changes until Return. Since round six an app\'s action can declare a preview (sdk/types/actionPreview.ts, CONTRACT "Action previews"), shown under its row; Notes declares three, but the Rust host drops the field until crates\' manifest types carry it. Round eleven dims only the other panes, moves the bar to the next pane with Tab and opens it for the whole window with ⇧⌘K. Round nine adds the window bar\'s remaining search flows: ⌘1 to ⌘9 run a numbered row, a web search when nothing in Mini matches, a confirm step for actions that send data out or delete, pins, selected text as a chip, and opening an app from the launcher strip brings the workspace back; round eighteen offers what selected text can become (the pane\'s own local actions with one free-text input, open the address, find in Mini, search the web), each run only on a press; round twenty-one keeps an action\'s answer under the app\'s commands for half an hour, in memory only, behind its own switch, off; round twenty-four adds one undo for 10 minutes, run only on a press. Round twenty-seven says why the selected row is there. Round thirty: a dry run drawn in the pane before Return (bar.preview; Notes draws searches, new notes and changes). Round thirty-two: Terminal draws dry runs for typing, clearing and opening a session. Round thirty-five: Files draws dry runs. Round thirty-seven: the Browser draws dry runs. Round forty-one: the Editor\'s dry run. Round forty-four: Focus dry runs. Round forty-seven: Recipes dry runs. Round forty-nine: Reader dry runs. Round fifty-one: Agent dry runs. Round fifty-three: one undo for Files. Round fifty-five: one undo for Focus. Round fifty-seven: one undo for the Editor\'s write. Round fifty-nine: one undo for Recipes. Round sixty-one: Undo\'s preview. Round sixty-three: the Editor\'s Undo preview. Round sixty-five: Capital\'s dry run. Round sixty-seven: filled in from the pane. Round sixty-nine: Files, Editor and Browser fill the form. Round seventy-one: plain words fill the pane\'s verb. Round seventy-three: numbers and times in plain words. Round seventy-five: a number and words fill two fields. On by default since round three.'),
    dict(n='Ask from where it asked', href='browse.html#ask-where', S=3, U=5, F=3, top=None, size='S',
         spec='browse.html#ask-where; browse.md §12 item 9', flows=['BRW-12', 'BRW-15'],
         ev=[('partial', 'Screen 10: a permission bar with Allow / Block and a remember box, not anchored to the asking element.', 'browse.md screens')],
         pr='Three answers in apps/browser/src/ui/Prompts.tsx: PermissionBar offers Allow once, Allow for this task and Don\'t allow in place of Allow / Block plus a remember box, drawn under the address it came from.',
         built=LABS + "PermissionBar becomes a card under the address with Allow once, Allow for this task and Don't allow; it names an embedded frame from another site that asked, waits 600 ms before allowing, and a task yes covers exactly the permissions asked. Round nine points the card at the frame or control that asked, when the page can say so, outlines it on the page, leaves a small mark per permission in the address, and site information can turn a task yes into a lasting allow. Round thirteen marks a background tab or pane whose card is waiting, naming the site, and keeps the outline on the page\'s own button for as long as the request waits; round fourteen leaves a quiet mark on that button after a yes, for as long as the yes lasts; round eighteen keeps where each answer was asked from in site information, lists Allow once until the tab navigates, and adds Forget this site; round twenty gives the card four cells: What, Where, Cost and Undo; round twenty-three leaves a site\'s lasting answers as a mark in the address and says \"as before\" when one settles a request. Round twenty-six dims the page behind a waiting card and keeps the card from pulling focus out of another pane. Round twenty-nine: on the person's own tab the page's pointer input waits behind the veil while a request waits; what asked stays clickable and the page still scrolls. Round thirty-one: a lasting answer leaves a small mark on the button that asked. Round thirty-four: the control that asked is found when the request arrives. Round thirty-seven: the page's keys wait behind the card. Round thirty-nine: the file chooser gets the anchored card. Round forty-one: what the agent said no to. Round forty-three: a struck chip on the control. Round forty-six: the mark on the tab strip. Round forty-eight: a pointer to an asking tab off screen. Round fifty: a Don't allow leaves a mark. Round fifty-two: pop-ups name what opened them. Round fifty-four: a mark in the pop-up's address. Round fifty-six: a mark on the control that opened a pop-up. Round fifty-eight: a download says where it came from. Round sixty: a from line in Downloads. Round sixty-two: a mark on the download button. Round sixty-four: the from line on the shelf. Round sixty-six: a pop-up's mark follows a redirect. Round sixty-eight: chips find a control that moved. Round seventy: a note on macOS's own prompt. Round seventy-two: a page dialog names what the agent used. Round seventy-four: a sign-in dialog says where it asked. Round seventy-six: a sign-in says if a link, form or frame asked. Off by default: it needs a check in a running Mini."),
    dict(n='Replay', href='agent.html#replay', S=3, U=5, F=3, top=None, size='M',
         spec='agent.html#replay; screen 65', flows=['AGT-22', 'AGT-08', 'AGT-24'],
         ev=[('partial', 'RewindScrubber exists in the kit (used by Notes) and the agent has per-run file rewind; no scrubber over runs, no "world at this step".', 'agent-trust.md §8')],
         pr='A turn picker: "Rewind to here" on a message in apps/agent/src/ui/Chat.tsx, using the per-run file rewind in core/rewind-files.ts, with an "Undo rewind" toast.',
         built=LABS + 'a turn picker: "Rewind to here" on a message checks what it will take back (later messages, file changes from their kept checkpoints, and a "Can\'t be taken back" list for sends and web steps), sets the later turns aside as a branch, reverts files through the existing checked restore, and offers "Undo rewind" until the next message. Round six adds a scrubber over the turns that shows what rewinding to each point would take back before you choose, and round eight shows the world at a step there: files as they were then, with a diff to now, read only. Round ten opens either from a step in the run view and keeps Undo across a reload until the next message. Round twelve opens them from a step of the run inspector\'s trace too, and adds Read the file now, which checks a file on disk against how the chat left it; round eighteen lets the person untick a file to keep it as it is while the turns go back; round twenty-one takes back one step\'s file changes and leaves the chat and every other step as they are, on a second press, with Undo; round twenty-three shows a box per app the chat changed and marks each step as can or can\'t be taken back. Round twenty-six takes back a note step through its app\'s own undo, on two presses. Round twenty-eight rewinds files to after any picked step. Round thirty-one: Rewind files to here also takes later steps back through their own apps, with Undo. Round thirty-four: Rewind to here also takes steps back through their apps, with Undo after a reload. Round thirty-six: the scrubber\'s Rewind also goes through apps. Round thirty-nine: one step timeline across turns. Round forty-two: a rewind shown beside in the Editor. Round forty-four: what this chat keeps. Round forty-six: let go before a turn. Round forty-eight: step Undo stays with the chat. Round fifty: the agent hears what a take-back changed. Round fifty-two: an undo ladder. Round fifty-four: rewinds tell Trust. Round fifty-six: a rewind drawn over the code. Round fifty-eight: the note opens the Trust ledger. Round sixty: ways back through Capital. Round sixty-two: routines taken back through Recipes. Round sixty-four: from the Trust ledger to Replay. Round sixty-six: deleted and saved-over recipes. Round sixty-eight: look at a set-aside branch. Round seventy: a set-aside step\'s files. Round seventy-two: the rewind follows an edited file. Round seventy-four: a note\'s take-back drawn over the note. Round seventy-six: Show in Capital. Off by default: it changes files and has not been tried in a running Mini.'),
    dict(n='Pre-mended', href='settings.html#premended', S=3, U=4, F=3, top=None, size='M', first=4,
         spec='settings.html#premended; settings-looks.md §7 slice 2',
         flows=['STA-02', 'STA-03', 'STA-05', 'STA-07', 'STA-10', 'STA-11', 'STA-12', 'STA-14', 'STA-16', 'STA-17', 'STA-18', 'STA-20'],
         ev=[('missing', 'No three-part error card in ui/kit; nothing stages a fix.', 'settings-looks.md §3')],
         pr='A three-part ErrorCard in ui/kit (What happened, What is safe, One thing to do) and ErrorState in ui/shell/src/pages/common/ui.tsx switched to it. The staged fix with its diff and undo is the next PR.',
         built=LABS + ': ErrorCard in the kit (a slim version of the kit\'s existing FailureCard) and ErrorState drawing it, with a "What is safe" line only where the caller can say it truthfully. Later rounds stage fixes on settings pages (Fix it, then Undo); round six plans a task routed to a provider with no key onto one that is set up, and a host Mini cannot reach gets a card that tries again by itself (waiting while the window is hidden), at once on Try again, and when back online. Round ten lets a fix with several route changes be cut down with ticks and tried on a copy first, and says how long Undo stays. Round nine words a portal 429 with its wait and counts it down, gives an app frame that cannot start the three-part card, and makes every page\'s failed read say what is safe instead of drawing Loading or Off. Round thirteen keeps a fix\'s Undo on this device after you leave the page, until its horizon, and adds a planner that connects a local model when none is connected. Round sixteen adds STA-04: an Offline chip in the top band whose card says what happened, what is safe and when an organisation was last synced, and a Back online notice. Round seventeen adds STA-07: a refused action names the rule that stopped it, whose it is and when it was set, and opens that line in the Trust ledger; a declined or expired request offers Ask again. Round nineteen adds STA-08: a refusal by an organisation\'s policy names whose policy and which area, and a refusal in Read mode says who chose Read. Round twenty-two adds STA-11, This app stopped, with Reload as its one fix; round twenty-four adds STA-10, a full-window card when a window can\'t reach Mini\'s host. Round twenty-seven explains a failed action in Activity and opens the page that fixes it. Round thirty: the Portal app\'s failed reads get the three-part card (STA-05, STA-14, STA-18). Round thirty-three: the Portal says when the organisation\'s portal is older, and its load errors get the card. Round thirty-six: the Browser\'s page failures as three-part cards. Round thirty-eight: the page the organisation blocks. Round forty-one: a failed Editor save gets the card. Round forty-four: a failed note save. Round forty-six: a failed save in Files. On by default.'),
    dict(n='Dry-run the past', href='portal.html#dryrun', S=3, U=4, F=3, top=None, size='L', first=5,
         spec='portal.html#dryrun; portal.md §6 item 4', flows=['PTL-32', 'PTL-37', 'PTL-39'],
         ev=[('partial', 'Draft, diff and restore exist; the impact preview evaluates synthetic work orders, not real history.', 'portal.md §2b')],
         pr='A pure replay in crates/mini-portal: evaluate a draft policy against the last 30 days of audit rows and return counts with the affected rows ("would have blocked 14 installs"), tested on fixtures, no UI.'),
    dict(n='Look again', href='browse.html#look-again', S=3, U=4, F=4, top=None, size='L',
         spec='browse.html#look-again; screen 08; start-command.md §7 item 20',
         ev=[('missing', 'Screen 08: no retained page text and no "changed since you looked".', 'start-command.md §3; agent-trust.md §8')],
         pr='Opt-in page text snapshots: apps/browser keeps the reader-extracted text of visited pages for 30 days on this device, with "Forget what Mini saw". The diff in the address bar is the next PR.',
         built=LABS + 'the Browser keeps the reader text of http(s) pages you visit on this device for 30 days; a chip by the address bar opens what changed since you looked, with a noise filter that keeps price, fare and percentage changes ("€22 → €24") and drops timestamps and counters, a never-store list for mail, sign-in, bank, payment and health sites, and "Never keep this site". Round seven marks the added and changed passages in the page itself, stepped with [ and ]. Round ten turns Reload into Look again when a reading is kept, and reads and marks text in open shadow roots and same-origin frames. Round twelve does the same on the shell\'s top-band Reload through an optional toolbar field, and round fourteen draws the change chip there too; round seventeen says on the way back to a pinned tab\'s place whether the page changed since you were there, with Show changes; round twenty shows change counts on the address bar\'s suggestions and opens at the change; round twenty-three shows the same chips in History. Round twenty-six lists linked pages that changed in a chip by the address bar. Round twenty-nine: a change counts as seen only once its row or mark has been on screen, and the kept version moves only when every change is seen. Round thirty-one: marks the person put up stay, quietly, until every change is seen. Round thirty-four: a toggle shows what a marked passage said before. Round thirty-six: removed paragraphs are stops. Round thirty-nine: pages whose only changes are removals. Round forty-two: marks left up survive a restart. Round forty-four: removal stops come back. Round forty-six: a mixed page\'s quiet count. Round forty-eight: forget a copy the page asks not to keep. Round fifty: kept text goes with its history. Round fifty-two: a partial clear forgets the text. Round fifty-four: chips on the new tab and Bookmarks. Round fifty-six: read again on leaving. Round fifty-eight: one last reading on leaving. Round sixty: sites signed in through Mini are not kept. Round sixty-two: a sign-in on the page\'s own form. Round sixty-four: sign-in forms in web components. Round sixty-six: a Settings clear reaches the Browser at once. Round sixty-eight: a forget reaches every Browser view. Round seventy: a clear reaches other windows. Round seventy-two: Forget this page. Round seventy-four: Forget on each History row. Round seventy-six: Forget on Bookmarks rows. Off by default: it keeps page text, and spotting signed-in pages is a guess.'),
    dict(n='Tide', href='command.html#tide', S=4, U=3, F=3, top=None, size='M',
         spec='command.html#tide; start-command.md §7 items 3 and 10', flows=['NTF-01', 'NTF-02', 'NTF-09', 'NTF-10'],
         ev=[],
         pr='The toast timer in the kit: pause on hover and focus, a countdown bar and an undo window (start-command.md §7 item 3), the first piece Tide\'s rising line is built from.',
         built=LABS + 'the kit toast stack can time its own toasts: they pause while pointed at or focused, show a thin countdown bar (still under reduced motion), and a toast with an action such as Undo stays at least 8 seconds. Approval requests are never timed. Since round six notices also pause while the window is hidden. Round thirty-three: a request that lapses unanswered leaves a notice; the island row shows the expiry. Round thirty-six: Tell the agent on a lapsed request (needs Requests wait for an answer). Round thirty-nine: answered from your phone. Round forty-two: one window tells. Round forty-five: Go to the pane from a notice. Round forty-eight: Open beside on a live notice. Round fifty: where a request was settled. Round fifty-two: the Island app. Round fifty-four: a draft for a run that has ended. Round fifty-six: the island card answers in place. Round fifty-eight: requests in the tide. Round sixty: Approve in the Island app. Round sixty-two: the Island app answers the oldest of several. Round sixty-four: the wait shown in the Island app. Round sixty-six: settled lines survive a reload. Round sixty-eight: the longest-waiting request toast in front. Round seventy: Go to on a request\'s toast. Round seventy-two: Go to on the island card and tray. Round seventy-four: Go to on the Island app\'s entry. Round seventy-six: a full toast stack keeps a live Undo. On by default: it only makes notices easier to catch. The rising line (notices that ran out while you were away, in a thin line at the bottom) has its own switch, Missed notices. Round seven finishes the line: an Undo stays usable in it for its own window, it moves clear of native pages and lifts them while open, and repeated notices fold into one row with Keep and Done; round eight adds Open on a notice to focus the pane that raised it, and sorts notices that need you first; round eighteen adds swiping a row to Done or Keep, Bring back after Done, and the focused app\'s notices first; round twenty adds Open beside when a notice\'s pane is gone; round twenty-two lets a request only be answered or snoozed, behind its own switch, off; round twenty-four shows the card\'s four cells on a request\'s toast and offers Approve in place only then. Round twenty-seven names the app that sent a notice, with its colour. Round thirty: a request\'s toast says when it expires, and a snooze never outlasts the request. Still off: not seen in a running Mini.'),
    dict(n='Half-remembered', href='command.html#recall', S=3, U=4, F=3, top=None, size='M-L',
         spec='command.html#recall; screen 71', flows=[],
         ev=[('missing', 'Screen 71: no clue form, no fuzzy ranking; only a 20-step layout undo, no stored layout history.', 'browse.md §8')],
         pr='Keep pane-layout history: ui/shell/src/state/layoutHistory.ts grows from a 20-step undo into a dated, on-device record (90 days) that search can read.',
         built=LABS + 'a dated record of pane layouts kept on this device for 90 days (no page text), searched from the palette as "Layouts I had", with a clue form (apps, roughly when, room) and "Not it" since round five, misspellings, kinds of thing and loose time words since round nine, and a partial restore of only the panes you pick; round eleven marks each clue sure (filters) or maybe (only ranks) and opens the clue form from the floating palette; round thirteen reads typed words like definitely or I think as sure or maybe, and when nothing is left offers to loosen the clue that ruled out the most; restores through the undoable layout path, "Forget layout history" in Privacy; round eighteen adds Things I had, which finds one view by what stood beside it and when, and opens it beside the focused pane with Undo; round twenty-one lets the person sketch where it was (the spot, the apps beside it, what it was and when) instead of typing; round twenty-four can keep titles too, behind its own Privacy switch, off. Round twenty-six checks that a kept note, file or folder is still there before it opens, and says why when it isn\'t. Round twenty-nine: Shift+Return or Open here puts a found thing in place of the focused pane, with Undo. Round thirty-two: how-sure words on a beside search, and a row naming the clue to loosen. Round thirty-five: Who as a clue. Round thirty-eight: kept things in the sketch. Round forty: words in its name. Round forty-two: loosen one word at a time. Round forty-five: the loosen row names the word. Round forty-seven: Not it loosens a clue. Round forty-nine: Not it loosens a clue in Layouts I had. Round fifty-one: Forget this layout. Round fifty-three: Forget this thing. Round fifty-five: Forget on typed rows. Round fifty-seven: the clue to loosen when nothing fits. Round fifty-nine: Not it on typed rows. Round sixty-one: the sentence saying why. Round sixty-three: Not it on typed Things I had. Round sixty-five: Not it remembered between searches. Round sixty-seven: take back a Not it. Round sixty-nine: Undo on the palette\'s typed rows. Round seventy-one: a browsing clear reaches layout history. Round seventy-three: Search this workspace finds what you had. Round seventy-five: the clue form keeps to one workspace. Off by default: it keeps a record of what you had open.'),
    dict(n='Copy as call', href='frontier.html#copy-as-call', S=3, U=4, F=3, top=None, size='M',
         spec='frontier.html#copy-as-call; screen 72', flows=['SET-40'],
         ev=[('partial', 'Screen 72: the mini CLI and mini serve exist; no per-control call view or copy.', 'browse.md §8')],
         pr='Hold ⌥ in the palette to show each action row\'s `mini call` line with Copy, read from the action catalog the palette already lists.',
         built=LABS + "holding Option in ⌘K shows each action's real `mini call` line (placeholders from its input schema, never typed values) with Copy, and Option+C copies the selected one. Round eight shows the same line under the top bar\'s action buttons and More actions items while Option is held, and round eleven under sidebar widgets\' action buttons. Round fifteen adds Show calls in the palette footer (⇧⌘. or Ctrl+Shift+.), and on Windows and Linux the palette no longer listens for a lone Alt. Round sixteen shares one Show calls toggle across the palette, top-bar actions, More actions and sidebar widget buttons, and nothing listens for a lone Alt off a Mac. Round nineteen shows the line on an Agent run step\'s tool call, with placeholders only; round twenty-two takes a pasted line back in the bar and always asks before it runs; round twenty-five names the control that sends the same call and points to it after the run. Round twenty-eight shows each call\'s line and where it came from in Activity. Round thirty: the Dashboard's own tiles show their mini call line. Round thirty-three: a mini call line in the Agent opens in the bar, shown and not run. Round thirty-six: Type in Terminal. Round thirty-nine: the hand presses the real button. Round forty-two: the Dashboard's pinned tiles. Round forty-five: open a line from the Terminal. Off by default: not checked on a real Windows or Linux desktop build."),
    dict(n='Gravity, with Pins as places', href='sidebar.html#gravity', S=3, U=4, F=4, top=None, size='M',
         spec='sidebar.html#gravity, #places; screen 57', flows=['TAB-04'],
         ev=[('missing', 'Screen 57: no tab gravity (name grep, so "no hit", not proof).', 'shell-sidebar.md §8')],
         pr='Tab weight from visits and dwell in ui/shell/src/state/sidebarModel.ts, and a Tabs-lens sort by weight behind a toggle; floating back comes next.',
         built=LABS + 'tab weight from visits and dwell with a 2-day half-life and "Sort tabs: Recent / By weight" in the Tabs lens; in By weight, unvisited light tabs sink into Later and come back when opened, and a tab you keep returning to floats up. Round thirty-one: a pinned note keeps up to three more places, each with its own way back. Round thirty-three: tabs that sank to Later are named once, with the reason and Bring back. Round thirty-six: more places in an Editor file, with Undo. Round thirty-eight: more places in a pinned PDF. Round forty: more places in a pinned Agent chat. Round forty-three: pin a place from the page\'s menu. Round forty-six: an open note as the signal. Round forty-eight: a meeting soon as a signal. Round fifty: the pinned paragraph, lit. Round fifty-two: the paragraph lit in Notes. Round fifty-four: the line lit in the Editor. Round fifty-six: the Reader lights the place. Round fifty-eight: a place opens in the right pane. Round sixty: Pin this place in the toolbar. Round sixty-two: a note open beside you. Round sixty-four: an Editor file as a reason. Round sixty-six: the spot marked in Places. Round sixty-eight: the kept spot on the favourite tiles. Round seventy: Editor and Reader spots. Round seventy-two: pinned notes mark their spot. Round seventy-four: pinned Agent chats mark their spot. Round seventy-six: a pinned Agent chat opens where it shows. On by default; the sort stays Recent until you pick By weight. Round seven adds Pins as places: a pinned tab keeps the page it was pinned on, shows "Away from …" when it follows a link elsewhere, and goes back in one press from the corner of its tile. Round ten keeps the spot on the page (passage, top block, scroll) when you pin or press Remember this spot, brings you back to it, says when it moved, and lists places in a Places section of the Browser sidebar. Round thirteen makes pinned notes places too, returning to the heading and words you were at, and round fourteen does the same for files pinned in the Editor; round fifteen makes a pinned Canvas board a place, keeping the view, zoom and selection and following the shape you were on if it moved, without ever editing the board; round sixteen does the same for PDFs pinned in the Reader (page, point and zoom, and the page that still holds your words if the document changed), and round seventeen for chats pinned in the Agent (the message you were reading). Round twenty offers related sunk tabs back on a press, with Undo. Round twenty-three keeps up to three more places on one pinned page, each with its own way back. Round twenty-five keeps a place given up by unpinning for a minute, with Undo. Round twenty-eight keeps a tab on screen in a pane from losing weight.'),
    dict(n='X-ray, with content blocking', href='browse.html#xray', S=4, U=3, F=2, top=None, size='L',
         spec='browse.html#xray; screen 75; PRODUCT.md decision 6', flows=['BRW-20'],
         ev=[('missing', 'Screen 75: only the global third-party cookie policy; needs native request observation.', 'browse.md §8')],
         pr='Native request observation: crates/mini-desktop reports each page\'s third-party origins to apps/browser as counts, behind a setting. Blocking (BRW-20) and the hold-to-see view build on it.'),
    dict(n='Living seams', href='shell.html#living-seams', S=4, U=3, F=2, top=None, size='L',
         spec='shell.html#living-seams, #demo-nobody; screen 56',
         ev=[('missing', 'Screen 56: no seam or quote-selection code found (name grep).', 'shell-sidebar.md §8')],
         pr='A seam log: when a value is pasted or dropped from one pane into another, ui/shell records {from, to, kind, at} for the session, with a test. The drawn seam reads it next.',
         built=LABS + 'a session-only seam log of intents, Browser tab moves and Lasso sends between panes (kinds only, never content), drawn on the divider between two panes as a quiet line with a count, and a ledger on hover or focus. Round six lifts native pages out of the way while the badge or ledger is open and lets apps report what crossed with mini.seam.crossed. Round eight wires Notes, the Editor and the Browser to report pastes and drops by kind, counted only when another Mini pane made the copy or drag (each SDK frame now says seam.lifted when it copies or drags). Round eleven adds the Agent\'s and Canvas\'s message boxes and reports drops between panes from every SDK frame. Round fifteen turns the ledger into a panel with the latest crossings, Go to where it came from (and the note it came from, for Notes), a session total and Clear seams, and quiets a seam after five idle minutes. Round sixteen has the Editor (file and line), the Browser (tab) and Canvas (shape) say where a crossing came from, ids only, and open it when handed back. Round nineteen adds Undo one item: Notes takes a paste or drop back out on a press in the ledger. Round twenty-one makes the source living: when copied text changes where it came from, the ledger says so and offers Take the change, which swaps it in only on a press and only if the paste is unchanged; round twenty-three does both sides in the Editor too. Round twenty-six makes the dock\'s top edge a seam and tells screen readers of new crossings. Round twenty-eight adds the bead and the drag glow. Round thirty-one: the ledger says what the Agent changed or read in the pane beside it, in action names only. Round thirty-four: a popped-out pane keeps its crossings when it comes back. Round thirty-seven: quote a selection into Notes across a seam. Round thirty-nine: quote into the Agent\'s message box. Round forty-one: quote onto a Canvas board. Round forty-three: what the Agent carried between panes. Round forty-six: Undo a cable\'s crossing. Round forty-eight: crossings on far seams. Round fifty: the Canvas on both sides. Round fifty-two: the Reader as a source. Round fifty-four: the Terminal on both sides of a seam. Round fifty-six: Quote into the Editor. Round fifty-eight: earlier crossings to act on. Round sixty: a quote leads back to its place. Round sixty-two: a send leads back to where it was made. Round sixty-four: a web page\'s passage. Round sixty-six: the drag glow on far seams. Round sixty-eight: crossings over an empty slot. Round seventy: back to the Agent message a passage came from. Round seventy-two: a PDF quote names paper and page. Round seventy-four: Notes and Editor quotes name their source. Round seventy-six: Editor quotes cover a range of lines. Off by default: not watched in a running Mini.'),
]
for c in FIRST + QUEUE:
    for fid in c.get('flows', []):
        assert fid in IDS, fid

def concept_out(c):
    o = dict(c)
    o['ev'] = [dict(s=e[0], t=e[1], cite=e[2]) for e in c.get('ev', [])]
    o['flows'] = c.get('flows', [])
    o['ft'] = tally(o['flows']) if o['flows'] else None
    o['gap'] = round(concept_gap(c), 3)
    # An item waits only on work that is not merged yet. Everything it stood on
    # (Rooms, the approval card, the TypeScript Trust ledger) is on main now.
    o['waits'] = bool(c.get('after')) and '(merged' not in c['after']
    o['built'] = c.get('built', '')
    if 'S' in c:
        o['su'] = c['S'] * c['U']
        o['score'] = round(o['su'] * o['gap'], 1)
    return o

first_out = [concept_out(c) for c in FIRST]
queue_out = sorted((concept_out(c) for c in QUEUE),
                   key=lambda c: (-c['score'], -c['F'], c['top'] or 99))
for i, c in enumerate(queue_out):
    c['rank'] = i + 1

# --------------------------------------------------------------------------
# build-data.js
# --------------------------------------------------------------------------
data = OrderedDict(
    generated='by gen-build-data.py from flows-data.js and ../mini-vision-gap/*.md',
    branch=BRANCH, building=BUILDING, labsBranch=LABS_BRANCH, labs=LABS,
    labels=LABEL, order=STATUS_ORDER,
    sources=[dict(file=s['file'], title=s['title'], scope=s['scope'], light=s['light'], quote=s['quote'],
                  remark=s['remark'], used=SRC_USED.get(i, 0)) for i, s in enumerate(SOURCES)],
    total=TOTAL, byPage=BY_PAGE, pages=PAGES,
    shippedEvidence=dict(EV_SHIPPED),
    newTotal=tally(NEW_IDS),
    screens={k: SCREEN_TITLES.get(k, k) for k in sorted({r['scr'] for r in out_flows.values() if r.get('scr')})},
    first=first_out, queue=queue_out, flows=out_flows,
)
js = '/* Generated by gen-build-data.py. Do not edit by hand. */\nwindow.MINI_BUILD = ' + \
     json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n'
open(os.path.join(HERE, 'build-data.js'), 'w', encoding='utf-8').write(js)

# --------------------------------------------------------------------------
# BUILD.md
# --------------------------------------------------------------------------
def pct(n, d):
    return '%d%%' % round(100.0 * n / d) if d else '0%'
def fmt_t(t):
    return ' · '.join('%s %d' % (LABEL[k], t[k]) for k in STATUS_ORDER if t[k])

md = []
w = md.append
w('# From vision to shipped Mini')
w('')
w('Generated by `gen-build-data.py` from `flows-data.js` and the reports in `../mini-vision-gap/`. Do not edit by hand; edit the script or the reports and run it again. The page version, with filters and every flow one click from its player, is `build.html`.')
w('')
w('Every one of the 640 flows in `FLOWS.md` gets one ship status, copied from the report that checked it most closely. Nothing here re-checks the code. Defaults the builders are taking until Vinny decides are in `DECISIONS.md`.')
w('')
w('## Headline')
w('')
t = TOTAL
w('| | Shipped | Shipped (unverified) | Partial | Missing | Not assessed | Total |')
w('|---|---:|---:|---:|---:|---:|---:|')
for p, name in PAGES.items():
    b = BY_PAGE[p]
    w('| %s (`%s`) | %d | %d | %d | %d | %d | %d |' % (name, p, b['shipped'], b['unverified'], b['partial'], b['missing'], b['none'], sum(b.values())))
w('| **All flows** | **%d** | **%d** | **%d** | **%d** | **%d** | **640** |' % (t['shipped'], t['unverified'], t['partial'], t['missing'], t['none']))
nt = data['newTotal']
w('| New in the vision only (%d) | %d | %d | %d | %d | %d | %d |' % (len(NEW_IDS), nt['shipped'], nt['unverified'], nt['partial'], nt['missing'], nt['none'], len(NEW_IDS)))
w('')
w('Read it honestly:')
w('')
w('- **%s of flows are Shipped** (%d), but most of those flows describe behaviour that already existed when `FLOWS.md` was written: the inventory was built from the repo. The vision\'s new ideas mostly have **no flow id** (Rooms, Kin, Stain, Visible hands, the four-cell card…), so the flow count flatters Mini. The concept table below is where the real gap sits.' % (pct(t['shipped'], 640), t['shipped']))
ev = EV_SHIPPED
w('- Of the %d Shipped flows, %d were read in code, %d read shallowly (component header and key handlers), and %d located by grep only (the Apps report, which calls its own Shipped "an upper bound").' % (t['shipped'], ev.get('read', 0), ev.get('shallow', 0), ev.get('grep', 0)))
w('- **Shipped (unverified)** (%d) means a report said shipped on name or file evidence only, or flagged the row itself as low confidence.' % t['unverified'])
w('- **Not assessed** (%d): rows a report did not check, or marked undetermined.' % t['none'])
w('- Nothing was run. Every report read code; none drove the app.')
w('')
w('## The build-first five')
w('')
w('| # | Pick | Status in the reports | Linked flows |')
w('|---|---|---|---|')
for i, c in enumerate(first_out):
    st = c['status'] if c['building'] else ('; '.join('%s: %s (%s)' % (LABEL[e['s']], e['t'], e['cite']) for e in c['ev']))
    if c['building']:
        st += '. The reports, written before the merge: ' + '; '.join('%s (%s)' % (LABEL[e['s']], e['cite']) for e in c['ev'])
    w('| %d | [%s](%s) (%s) | %s | %s |' % (i + 1, c['n'], c['href'], c['cost'], st, fmt_t(c['ft']) if c['ft'] else '—'))
w('')
w('## Next build queue')
w('')
w('Ranked by value times gap. **Value** is Surprise x Usefulness from `CRITIQUE.md` (§2, §7.1, §8.1; the top ten of §8.3 is marked). **Gap** is the concept\'s own status in the reports (Missing 1, Partial 0.6, Shipped but unverified 0.2, Shipped 0), averaged with its linked flows when it has them, the concept counting double. Ties go to the more feasible. Rooms and the approval card + Trust ledger are not in the queue: they are merged to main (PR 7, from `%s`), shipped on the TypeScript side and opt-in, and the Rust host half of Trust is being built separately on its own branch. Items that stood on them say so in the After column and can start now.' % BRANCH)
w('')
w('%d items have a first step built on `%s`, each behind its own switch in Settings › Labs (Earned leash through the Trust lane, which wired it into the Trust ledger). Seven are on by default because they work fully and never let the Agent do more without asking (Kin, Change it by pointing, What it can touch, The bar knows the pane, Pre-mended, Gravity, Tide); the rest are off, each for the reason in its row (see [LABS-BUILT.md](LABS-BUILT.md)): %s. Their gap and score are unchanged, because nothing was run in a live Mini and the reports have not checked them again.' % (
    sum(1 for c in queue_out if c['built']), LABS_BRANCH, ', '.join('%d %s' % (c['rank'], c['n']) for c in queue_out if c['built'])))
w('')
w('| # | Concept | S x U | Gap | Score | Size | Comes from | After | First PR-sized step | Built so far |')
w('|---|---|---:|---:|---:|:-:|---|---|---|---|')
for c in queue_out:
    tag = ' (top ten #%d)' % c['top'] if c['top'] else ''
    pick = ' (build-first #%d)' % c['first'] if c.get('first') else ''
    w('| %d | [%s](%s)%s%s | %d | %.2f | %.1f | %s | %s | %s | %s | %s |' % (
        c['rank'], c['n'], c['href'], tag, pick, c['su'], c['gap'], c['score'], c['size'], c['spec'],
        c.get('after') or '—', c['pr'].replace('|', '/'), c['built'].replace('|', '/') or '—'))
w('')
w('Evidence behind each gap:')
w('')
for c in queue_out:
    parts = ['%s: %s (%s)' % (LABEL[e['s']], e['t'], e['cite']) for e in c['ev']]
    if c['ft']:
        parts.append('flows %s → %s' % (', '.join(c['flows']), fmt_t(c['ft'])))
    if not parts:
        parts = ['no report assessed it']
    w('%d. **%s**: %s' % (c['rank'], c['n'], ' '.join(p if p.endswith('.') else p + '.' for p in parts)))
w('')
now = [c for c in queue_out if not c['waits']]
if len(now) == len(QUEUE):
    w('Can start now: all %d. Nothing in the queue waits on unmerged work.' % len(QUEUE))
else:
    w('Can start now, without waiting on unmerged work (%d of %d, in queue order): %s.' % (len(now), len(QUEUE), ', '.join('%d %s' % (c['rank'], c['n']) for c in now)))
w('')
w('Not in the queue: Pointer tail, Shutter, Mise en place, Cue sheet and the other wave-two and wave-three ideas in `PRODUCT.md`, because no report assessed them. Add a row to the script with its evidence once one does.')
w('')
w('## Where the numbers come from')
w('')
w('Precedence: for each flow the first report in this list that gives it a real status wins. The two first-pass reports come last and fill only what the behaviour checks did not reach.')
w('')
w('| Report | Covers | Flows taken from it | Evidence-light? | In its own words |')
w('|---|---|---:|:-:|---|')
for i, s in enumerate(SOURCES):
    w('| `%s` | %s | %d | %s | "%s" %s |' % (s['file'], s['scope'], SRC_USED.get(i, 0), 'yes' if s['light'] else 'no', s['quote'], s['remark']))
w('')
w('Normalising the labels:')
w('')
w('- **Shipped**: "Shipped", "S", "Shipped (V)", "Shipped (read)", and "S (was P)" style corrections from later passes.')
w('- **Shipped (unverified)**: "Shipped\\*" (agent-trust.md), "Likely shipped (…)", "Shipped (read, keyboard only)", and an Apps row the report marks "Low confidence".')
w('- **Partial**: "Partial", "P", "Partial (V)", "Partial (read)". **Missing**: "Missing", "M". **Not assessed**: "not checked", "Undetermined", or no row.')
w('- Evidence per row: `read` (code read), `shallow` (header and key handlers), `grep` (steps located by search), `name` (file or symbol name only), `search` (a behaviour search found nothing).')
w('- The screen beside a flow is curated in `gen-build-data.py` (the screens carry no flow ids): the full-window mock that draws that flow or its area.')
w('')
w('## Every flow')
w('')
for p, name in PAGES.items():
    b = BY_PAGE[p]
    w('### %s (`%s`): %s' % (name, p, fmt_t(b)))
    w('')
    w('| Flow | Status | Missing or different | Evidence | Report |')
    w('|---|---|---|---|---|')
    for f in FLOWS:
        if f['page'] != p:
            continue
        r = out_flows[f['id']]
        srcf = SOURCES[r['src']]['file'] if r['src'] >= 0 else '—'
        name_cell = '[%s](%s#flow=%s) %s%s' % (f['id'], p, f['id'], f['name'], ' (new)' if f['isNew'] else '')
        note = r['note'].replace('|', '/') or '—'
        w('| %s | %s | %s | %s | %s |' % (name_cell, LABEL[r['s']], note, r['ev'], srcf))
    w('')
open(os.path.join(HERE, 'BUILD.md'), 'w', encoding='utf-8').write('\n'.join(md))

print('flows', sum(TOTAL.values()), dict(TOTAL))
for p in PAGES:
    print(' ', p, dict(BY_PAGE[p]))
print('new', data['newTotal'])
print('shipped evidence', dict(EV_SHIPPED))
print('sources used', {SOURCES[i]['file']: n for i, n in SRC_USED.items() if i >= 0})
print('queue', [(c['rank'], c['n'], c['score']) for c in queue_out])
