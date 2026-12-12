{
  const root = document.documentElement;
  const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  window.hub = { reduced: !!(mq && mq.matches) };
  if (mq && mq.addEventListener) mq.addEventListener('change', e => { window.hub.reduced = e.matches; });

  const KEY = 'mini-hub-theme';
  const read = () => { try { return localStorage.getItem(KEY) || 'auto'; } catch (e) { return 'auto'; } };
  const write = v => { try { localStorage.setItem(KEY, v); } catch (e) {} };
  const apply = v => { if (v === 'light' || v === 'dark') root.setAttribute('data-theme', v); else root.removeAttribute('data-theme'); };
  apply(read());

  // Appearance toggle: put <span data-hub-theme></span> inside .hub-slot.
  document.querySelectorAll('[data-hub-theme]').forEach(slot => {
    const seg = document.createElement('div');
    seg.className = 'seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', 'Appearance');
    const sync = cur => seg.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === cur)));
    [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].forEach(([v, label]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.v = v; b.textContent = label;
      b.addEventListener('click', () => { apply(v); write(v); sync(v); });
      seg.appendChild(b);
    });
    sync(read());
    slot.replaceChildren(seg);
  });

  // In-page nav from section.concept[id] headings. Put <ul class="toc"></ul> (or <nav class="toc">) where it should appear.
  document.querySelectorAll('.toc').forEach(toc => {
    const items = [...document.querySelectorAll('section.concept[id]')];
    if (!items.length) return;
    const list = toc.tagName === 'UL' || toc.tagName === 'OL' ? toc : toc;
    list.replaceChildren();
    items.forEach((s, i) => {
      const h = s.querySelector('h2, h3');
      if (!h) return;
      const a = document.createElement('a');
      a.href = '#' + s.id;
      a.textContent = (i + 1) + '. ' + h.textContent.trim();
      if (list.tagName === 'UL' || list.tagName === 'OL') { const li = document.createElement('li'); li.appendChild(a); list.appendChild(li); }
      else list.appendChild(a);
    });
  });
}
