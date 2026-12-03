/* Mini design hub flow player. API: hub.flows.{mount,classify,coverage,list,genericScreen}. See FLOWPLAYER.md */
{
  const ALL = window.MINI_FLOWS || [];
  const hub = window.hub = window.hub || {};
  const LS = 'mini-hub-walked';
  const PAGE_NAMES = { 'shell.html': 'Shell', 'sidebar.html': 'Sidebar', 'start.html': 'Start', 'agent.html': 'Agent', 'command.html': 'Command', 'browse.html': 'Browse', 'apps.html': 'Apps', 'portal.html': 'Portal', 'settings.html': 'Settings' };
  const ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ENT[c]);
  const reduced = () => !!(hub && hub.reduced);
  const byId = {};
  ALL.forEach(f => { byId[f.id] = f; });

  // ---- walked state (localStorage, always guarded) ----
  const walked = new Set();
  try { JSON.parse(localStorage.getItem(LS) || '[]').forEach(id => walked.add(id)); } catch (e) {}
  const saveWalked = () => { try { localStorage.setItem(LS, JSON.stringify([...walked])); } catch (e) {} };

  // ---- renderer resolution & coverage ----
  function resolve(renderers, id) {
    const r = renderers || {};
    let spec = Object.prototype.hasOwnProperty.call(r, id) ? r[id] : undefined;
    if (spec == null) {
      let best = '';
      for (const k of Object.keys(r)) if (id.startsWith(k + '-') && k.length > best.length) best = k;
      if (best) spec = r[best];
    }
    if (typeof spec === 'function') return { fn: spec, kind: 'custom' };
    if (spec && typeof spec.render === 'function') return { fn: spec.render.bind(spec), kind: spec.partial ? 'partial' : 'custom' };
    return { fn: null, kind: 'generic' };
  }
  function classify(flows, renderers) {
    const out = { total: flows.length, custom: 0, partial: 0, generic: 0, ids: {} };
    flows.forEach(f => { const k = resolve(renderers, f.id).kind; out[k]++; out.ids[f.id] = k; });
    return out;
  }
  const list = page => page ? ALL.filter(f => f.page === page) : ALL.slice();
  const mounts = {};
  function coverage(page) { return mounts[page || '*'] || classify(list(page), {}); }

  // ---- generic renderer ----
  const RX = {
    error: /\b(error|errors|fails?|failed|failure|offline|blocked|denied|rejected|unreachable|times? out)\b/i,
    approve: /\b(approve|approval|allow|consent)\b/i,
    drag: /\b(drag|drags|dragged|dragging)\b/i,
    toast: /\b(toast|notification|banner)\b/i,
    btn: /\b(press|click|choose|pick|open|tap|select)\b/i,
    field: /\b(type|types|typing|name|search|enter|rename)\b/i
  };
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  function pickKind(step) {
    for (const k of ['error', 'approve', 'drag', 'toast']) if (RX[k].test(step)) return k;
    const b = step.search(RX.btn), f = step.search(RX.field);
    if (b >= 0 && (f < 0 || b <= f)) return 'btn';
    if (f >= 0) return 'field';
    return 'plain';
  }
  function btnLabel(step) {
    const m = /\b(press|click|choose|pick|open|tap|select)\b\s*([^,;.()]*)/i.exec(step);
    if (!m) return 'Continue';
    let s = (m[1] + ' ' + m[2]).trim();
    if (s.length > 38) s = s.slice(0, 37).replace(/\s+\S*$/, '') + '…';
    return cap(s);
  }
  const SIDE = ['Dashboard', 'Browse', 'Notes', 'Agent'];
  function genericScreen(ctx) {
    const f = ctx.flow, step = ctx.step, last = ctx.index === ctx.total - 1;
    const kind = last ? 'done' : pickKind(step);
    const pct = Math.round(((ctx.index + 1) / ctx.total) * 100);
    let el = '';
    if (kind === 'done') {
      el = `<div class="fpg-card ok" role="status"><span class="fpg-ico" aria-hidden="true">✓</span><div><strong>All set</strong><span>${esc(f.name)} is complete.</span></div></div>
        <div class="fpg-actions"><button type="button" class="btn primary" data-flow-next>Finish flow</button><button type="button" class="btn" data-flow-go="0">Replay</button></div>`;
    } else if (kind === 'btn') {
      el = `<div class="fpg-actions"><button type="button" class="btn primary" data-flow-next>${esc(btnLabel(step))}</button></div>`;
    } else if (kind === 'field') {
      const q = /["“]([^"”]+)["”]/.exec(step);
      el = `<div class="fpg-field"><input type="text" class="fpg-input" value="${esc(q ? q[1] : f.name)}" aria-label="Field for this step" data-flow-enter><button type="button" class="btn primary" data-flow-next>Continue</button></div>`;
    } else if (kind === 'toast') {
      el = `<div class="fpg-card toast" role="status"><span class="fpg-ico" aria-hidden="true">i</span><div><strong>Mini</strong><span>${esc(step)}</span></div><button type="button" class="btn ghost" data-flow-next>Dismiss</button></div>`;
    } else if (kind === 'error') {
      el = `<div class="fpg-card err" role="alert"><span class="fpg-ico" aria-hidden="true">!</span><div><strong>Something went wrong</strong><span>${esc(step)}</span></div><button type="button" class="btn primary" data-flow-next>Retry</button></div>`;
    } else if (kind === 'approve') {
      el = `<div class="fpg-sheet" role="dialog" aria-label="Approval"><strong>Allow this?</strong><span>${esc(step)}</span><div class="fpg-actions"><button type="button" class="btn" data-flow-next>Don’t allow</button><button type="button" class="btn primary" data-flow-next>Allow</button></div></div>`;
    } else if (kind === 'drag') {
      el = `<div class="fpg-drag"><button type="button" class="fpg-chip" draggable="true" data-flow-next aria-label="Drag into the drop zone, or press to place">⠿ Drag me</button><div class="fpg-drop" data-drop>Drop here</div></div>`;
      if (ctx.after) ctx.after(root => {
        const drop = root.querySelector && root.querySelector('[data-drop]');
        if (!drop) return;
        drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
        drop.addEventListener('dragleave', () => drop.classList.remove('over'));
        drop.addEventListener('drop', e => { e.preventDefault(); ctx.next(); });
      });
    } else {
      el = `<div class="fpg-card"><div><strong>${esc(f.name)}</strong><span>Step ${ctx.index + 1} of ${ctx.total}</span></div><button type="button" class="btn primary" data-flow-next>Continue</button></div>`;
    }
    const side = SIDE.map(n => `<div class="fpg-row"><i></i><span>${n}</span></div>`).join('');
    return `<div class="fpg"><aside class="fpg-side" aria-hidden="true"><div class="fpg-brand"><i></i>Mini</div>${side}<div class="fpg-row lit"><i></i><span>${esc(f.area)}</span></div></aside>
      <div class="fpg-main"><div class="fpg-crumb"><span class="pill accent">${esc(f.area)}</span><span class="mono">${esc(f.id)}</span></div>
      <h3 class="fpg-title">${esc(f.name)}</h3><p class="fpg-line">${esc(step)}</p>${el}
      <div class="fpg-bar" aria-hidden="true"><i style="width:${pct}%"></i></div></div></div>`;
  }

  // ---- DOM helpers ----
  function el(tag, cls, attrs, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (attrs) for (const k of Object.keys(attrs)) n.setAttribute(k, attrs[k]);
    if (text != null) n.textContent = text;
    return n;
  }
  const BADGE = { custom: 'Designed', partial: 'Partly designed', generic: 'Generic' };
  const isTyping = t => !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') || t.isContentEditable === true);

  // ---- hash ----
  function parseHash() {
    try {
      const p = new URLSearchParams((location.hash || '').replace(/^#/, ''));
      const id = p.get('flow');
      return id ? { id, step: parseInt(p.get('step') || '0', 10) || 0 } : null;
    } catch (e) { return null; }
  }

  // ---- player ----
  function mount(container, opts) {
    opts = opts || {};
    const page = opts.page || null, renderers = opts.renderers || {};
    const flows = list(page);
    const cls = mounts[page || '*'] = classify(flows, renderers);
    container.replaceChildren();
    const root = el('div', 'fp');
    // list column
    const listCol = el('div', 'fp-list');
    const count = el('p', 'fp-count');
    count.setAttribute('aria-live', 'polite');
    const toggle = el('button', 'fp-toggle btn', { type: 'button', 'aria-expanded': 'false' });
    const search = el('input', 'fp-search', { type: 'search', placeholder: 'Search ID, name or step', 'aria-label': 'Search flows' });
    const seg = el('div', 'seg fp-filters', { role: 'group', 'aria-label': 'Filter flows' });
    const rowsBox = el('div', 'fp-rows', { role: 'group', 'aria-label': 'Flows' });
    const head = el('div', 'fp-head');
    const body = el('div', 'fp-listbody');
    // stage column
    const stageCol = el('div', 'fp-stagecol', { tabindex: '0', role: 'group', 'aria-label': 'Flow stage. Use left and right arrow keys to move between steps.' });
    const xnote = el('p', 'fp-xnote card'); xnote.hidden = true;
    const stageBox = el('div', 'stage fp-stagebox');
    const win = el('div', 'win fp-win');
    const bar = el('div', 'win-bar');
    const lights = el('span', 'lights'); lights.append(el('i'), el('i'), el('i'));
    const title = el('span', 'title');
    bar.append(lights, title);
    const screenBox = el('div', 'fp-screen');
    win.append(bar, screenBox); stageBox.append(win);
    const strip = el('ol', 'fp-strip', { 'aria-label': 'Steps' });
    const caption = el('p', 'fp-cap'); caption.setAttribute('aria-live', 'polite');
    const links = el('p', 'fp-links'); links.hidden = true;
    const nav = el('div', 'fp-nav');
    const backBtn = el('button', 'btn', { type: 'button' }, '← Back');
    const nextBtn = el('button', 'btn primary', { type: 'button' }, 'Next →');
    nav.append(backBtn, nextBtn);
    const where = el('p', 'fp-where');
    head.append(count, toggle, search, seg);
    body.append(rowsBox); listCol.append(head, body);
    stageCol.append(xnote, stageBox, strip, caption, nav, links, where);
    root.append(listCol, stageCol); container.append(root);

    // filters
    let filter = 'all', query = '';
    const FILTERS = [['all', 'All'], ['designed', 'Designed'], ['generic', 'Generic'], ['new', 'New']];
    FILTERS.forEach(([k, label]) => {
      const b = el('button', '', { type: 'button', 'aria-pressed': String(k === 'all') }, label);
      b.dataset.k = k;
      b.addEventListener('click', () => { filter = k; Array.from(seg.children).forEach(x => x.setAttribute('aria-pressed', String(x === b))); applyFilter(); });
      seg.append(b);
    });

    // rows grouped by area
    const rows = [];
    const areas = [];
    let lastArea = null, curGroup = null;
    flows.forEach(f => {
      if (f.area !== lastArea) {
        lastArea = f.area;
        const h = el('div', 'fp-area', null, f.area);
        rowsBox.append(h);
        curGroup = { h, rows: [] }; areas.push(curGroup);
      }
      const b = el('button', 'fp-row', { type: 'button' });
      const kind = cls.ids[f.id];
      const nm = el('span', 'fp-name'); nm.textContent = f.name;
      const meta = el('span', 'fp-meta');
      meta.append(el('span', 'mono fp-id', null, f.id), el('span', 'fp-badge ' + kind, null, BADGE[kind]));
      if (f.isNew) meta.append(el('span', 'fp-new', { title: 'New flow' }, 'new'));
      const tick = el('span', 'fp-tick', { 'aria-label': 'walked', title: 'Walked' }, '✓');
      tick.hidden = !walked.has(f.id);
      b.append(meta, nm, tick);
      b.addEventListener('click', () => select(f.id, 0));
      rowsBox.append(b);
      const r = { f, b, tick, kind, hay: (f.id + ' ' + f.name + ' ' + f.steps.join(' ')).toLowerCase() };
      rows.push(r); curGroup.rows.push(r);
    });
    function refreshCount() {
      const w = flows.filter(f => walked.has(f.id)).length;
      count.textContent = (cls.custom + cls.partial) + ' of ' + cls.total + ' designed · ' + w + ' walked';
    }
    function applyFilter() {
      const q = query.trim().toLowerCase();
      let shown = 0;
      areas.forEach(g => {
        let any = false;
        g.rows.forEach(r => {
          const ok = (filter === 'all' || (filter === 'designed' && r.kind !== 'generic') || (filter === 'generic' && r.kind === 'generic') || (filter === 'new' && r.f.isNew)) && (!q || r.hay.indexOf(q) >= 0);
          r.b.hidden = !ok; if (ok) { any = true; shown++; }
        });
        g.h.hidden = !any;
      });
      toggle.textContent = 'Flows (' + shown + ') ' + (listCol.dataset.open === '1' ? '▴' : '▾');
    }
    search.addEventListener('input', () => { query = search.value; applyFilter(); });
    const setOpen = o => { listCol.dataset.open = o ? '1' : '0'; toggle.setAttribute('aria-expanded', String(o)); applyFilter(); };
    toggle.addEventListener('click', () => setOpen(listCol.dataset.open !== '1'));
    setOpen(false);

    // run state
    let run = null, afters = [];
    let quiet = false;
    function writeHash() {
      if (!run || quiet) return;
      try {
        const cur = location.hash || '';
        let own = false;
        for (let n = container; n && n.nodeType === 1; n = n.parentNode) if (n.id && cur === '#' + n.id) own = true;
        if (cur && !/^#flow=/.test(cur) && !own) return;
        history.replaceState(null, '', '#flow=' + run.flow.id + (run.index ? '&step=' + run.index : ''));
      } catch (e) {}
    }
    function makeCtx() {
      const f = run.flow, ctx = {
        flow: f, index: run.index, total: f.steps.length, step: f.steps[run.index], steps: f.steps, state: run.state, page,
        next: () => next(), back: () => back(), go: i => go(i), open: id => select(id, 0),
        after: fn => { if (typeof fn === 'function') afters.push(fn); }, root: null
      };
      return ctx;
    }
    function show() {
      const f = run.flow, ctx = makeCtx();
      afters = [];
      const spec = resolve(renderers, f.id);
      let out;
      try { out = (spec.fn || genericScreen)(ctx); }
      catch (e) { afters = []; out = genericScreen(ctx); }
      if (out == null || out === false) out = genericScreen(ctx);
      const ae = document.activeElement, hadFocus = !!ae && ae !== document.body && screenBox.contains(ae);
      const scr = el('div', 'fp-scr' + (reduced() ? '' : ' fp-in'));
      if (typeof out === 'string') scr.innerHTML = out; else scr.append(out);
      ctx.root = scr;
      screenBox.replaceChildren(scr);
      fixA11y(scr);
      afters.slice().forEach(fn => { try { fn(scr); } catch (e) {} });
      // the focused control was just replaced: park focus on the stage so ←/→ keep working
      if (hadFocus && !screenBox.contains(document.activeElement)) { try { stageCol.focus({ preventScroll: true }); } catch (e) {} }
      // chrome
      title.textContent = f.name;
      const total = f.steps.length, i = run.index, isLast = i === total - 1;
      const chipFocus = !!document.activeElement && strip.contains(document.activeElement);
      strip.replaceChildren();
      f.steps.forEach((s, n) => {
        const li = el('li'), b = el('button', 'fp-chip', { type: 'button', title: s, 'aria-label': 'Step ' + (n + 1) + ': ' + s }, String(n + 1));
        if (n === i) b.setAttribute('aria-current', 'step');
        if (n < i) b.classList.add('past');
        b.addEventListener('click', () => go(n));
        li.append(b); strip.append(li);
      });
      if (chipFocus) { const cb = strip.querySelectorAll('button')[i]; if (cb) { try { cb.focus({ preventScroll: true }); } catch (e) {} } }
      caption.textContent = 'Step ' + (i + 1) + ' of ' + total + ' · ' + f.steps[i] + (isLast && walked.has(f.id) ? ' · walked ✓' : '');
      backBtn.disabled = i === 0;
      nextBtn.textContent = isLast ? 'Done ✓' : 'Next →';
      where.textContent = f.where ? 'Where it lives today: ' + f.where : '';
      where.hidden = !f.where;
      links.replaceChildren();
      links.hidden = !!page;
      if (!page) {
        links.append('Designed version on ');
        links.append(el('a', '', { href: f.page + '#flow=' + f.id }, PAGE_NAMES[f.page] || f.page));
      }
      rows.forEach(r => { if (r.f === f) r.b.setAttribute('aria-current', 'true'); else r.b.removeAttribute('aria-current'); });
      writeHash();
    }
    function fixA11y(scr) {
      if (!scr.querySelectorAll) return;
      scr.querySelectorAll('[data-flow-next],[data-flow-back],[data-flow-go],[data-flow-open]').forEach(n => {
        if (/^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(n.tagName)) return;
        if (!n.hasAttribute('tabindex')) n.setAttribute('tabindex', '0');
        if (!n.hasAttribute('role')) n.setAttribute('role', 'button');
      });
    }
    function swap() { if (run) { show(); } }
    function go(i) {
      if (!run) return;
      const n = Math.max(0, Math.min(run.flow.steps.length - 1, i | 0));
      run.index = n; swap();
    }
    function next() {
      if (!run) return;
      if (run.index >= run.flow.steps.length - 1) {
        if (!walked.has(run.flow.id)) { walked.add(run.flow.id); saveWalked(); }
        rows.forEach(r => { if (r.f === run.flow) r.tick.hidden = false; });
        refreshCount(); swap();
      } else go(run.index + 1);
    }
    function back() { if (run && run.index > 0) go(run.index - 1); }
    function select(id, step, opt) {
      const f = byId[id];
      opt = opt || {};
      if (!f) return false;
      if (page && f.page !== page) {
        xnote.hidden = false; xnote.replaceChildren();
        xnote.append('Flow ' + id + ' lives on ');
        xnote.append(el('a', '', { href: f.page + '#flow=' + id }, PAGE_NAMES[f.page] || f.page));
        xnote.append('.');
        return false;
      }
      xnote.hidden = true;
      run = { flow: f, index: 0, state: {} };
      if (step) run.index = Math.max(0, Math.min(f.steps.length - 1, step));
      quiet = !!opt.silent;
      show();
      quiet = false;
      if (!opt.keepList) setOpen(false);
      return true;
    }

    // controls & delegation
    backBtn.addEventListener('click', back);
    nextBtn.addEventListener('click', next);
    screenBox.addEventListener('click', e => {
      const t = e.target; if (!t || !t.closest) return;
      let n;
      if ((n = t.closest('[data-flow-next]'))) { if (!n.disabled) next(); }
      else if ((n = t.closest('[data-flow-back]'))) back();
      else if ((n = t.closest('[data-flow-go]'))) go(parseInt(n.getAttribute('data-flow-go'), 10) || 0);
      else if ((n = t.closest('[data-flow-open]'))) select(n.getAttribute('data-flow-open'), 0);
    });
    screenBox.addEventListener('keydown', e => {
      const t = e.target;
      if (t && t.closest && (e.key === 'Enter' || e.key === ' ') && !/^(BUTTON|A|INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) {
        const n = t.closest('[data-flow-next],[data-flow-back],[data-flow-go],[data-flow-open]');
        if (n) { e.preventDefault(); n.click(); }
      } else if (t && e.key === 'Enter' && t.hasAttribute && t.hasAttribute('data-flow-enter')) { e.preventDefault(); next(); }
    });
    stageCol.addEventListener('keydown', e => {
      if (e.defaultPrevented || isTyping(e.target) || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); back(); }
    });

    function applyHash(scroll) {
      const h = parseHash();
      if (!h) return;
      if (select(h.id, h.step, { keepList: true }) === false && !byId[h.id]) return;
      if (scroll && container.scrollIntoView) { try { container.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' }); } catch (e) {} }
    }
    refreshCount(); applyFilter();
    const initial = parseHash();
    if (initial && byId[initial.id]) applyHash(true);
    if (!run && flows.length) {
      const note = !xnote.hidden;
      select(flows[0].id, 0, { keepList: true, silent: true });
      if (note) xnote.hidden = false;
    }
    if (typeof window.addEventListener === 'function') window.addEventListener('hashchange', () => applyHash(true));
    return { select, next, back, go };
  }

  hub.flows = { mount, classify, coverage, list, genericScreen };
}
