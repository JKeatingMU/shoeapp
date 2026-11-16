const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('shoeapp:' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('shoeapp:' + k, JSON.stringify(v)); } catch {} },
};

const db = {
  _db: null,
  open() {
    if (this._db) return this._db;
    this._db = new Promise((res, rej) => {
      const r = indexedDB.open('shoe-catalogue', 1);
      r.onupgradeneeded = () => ['meta', 'thumbs', 'full'].forEach((s) => r.result.createObjectStore(s));
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return this._db;
  },
  async run(stores, mode, fn) {
    const d = await this.open();
    return new Promise((res, rej) => {
      const tx = d.transaction(stores, mode);
      let out;
      Promise.resolve(fn(tx)).then((v) => { out = v; });
      tx.oncomplete = () => res(out);
      tx.onerror = tx.onabort = () => rej(tx.error || new Error('Storage failed'));
    });
  },
  req: (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }),
  get(s, k) { return this.run([s], 'readonly', (tx) => this.req(tx.objectStore(s).get(k))); },
  put(s, k, v) { return this.run([s], 'readwrite', (tx) => { tx.objectStore(s).put(v, k); }); },
  async entries(s, prefix) {
    return this.run([s], 'readonly', (tx) => new Promise((res) => {
      const out = [];
      tx.objectStore(s).openCursor(IDBKeyRange.bound(prefix, prefix + '￿')).onsuccess = (e) => {
        const c = e.target.result;
        if (c) { out.push([c.key, c.value]); c.continue(); } else res(out);
      };
    }));
  },
  deleteExcept(stores, prefix) {
    return this.run(stores, 'readwrite', (tx) => {
      for (const s of stores) {
        tx.objectStore(s).openKeyCursor().onsuccess = (e) => {
          const c = e.target.result;
          if (!c) return;
          if (!String(c.key).startsWith(prefix)) tx.objectStore(s).delete(c.key);
          c.continue();
        };
      }
    });
  },
};

let DATA = null, FIELDS = [], TITLE_I = 0, FACETS = [], view = [], SOURCE = 'none';
const THUMBS = new Map();
let fullUrl = null;
const state = {
  q: store.get('q', ''),
  filters: store.get('filters', {}),
  sort: store.get('sort', null),
  layout: store.get('layout', 'grid'),
};

const parentOf = (v) => (v.includes(':') ? v.split(':')[0].trim() : null);
const val = (r, name) => r.f[FIELDS.indexOf(name)] || '';
const thumbSrc = (r) => (SOURCE === 'idb' ? THUMBS.get(r.img) : `img/t/${r.img}`);

async function fullSrc(r) {
  if (SOURCE !== 'idb') return `img/${r.img}`;
  const blob = await db.get('full', `${DATA.importId}/${r.img}`);
  if (fullUrl) URL.revokeObjectURL(fullUrl);
  fullUrl = blob ? URL.createObjectURL(blob) : null;
  return fullUrl || thumbSrc(r);
}

function matchesFacet(value, selected) {
  return selected.some((s) => s === value || (s.endsWith(' *') && parentOf(value) === s.slice(0, -2)));
}

function apply() {
  if (!DATA) { view = []; return; }
  const terms = norm(state.q.trim()).split(/\s+/).filter(Boolean);
  view = DATA.records.filter((r) => {
    for (const [name, sel] of Object.entries(state.filters)) {
      if (sel.length && !matchesFacet(val(r, name), sel)) return false;
    }
    return terms.every((t) => r._s.includes(t));
  });
  const key = state.sort || FIELDS[TITLE_I];
  const order = [key, ...FIELDS.filter((f) => f !== key)];
  view.sort((a, b) => {
    for (const f of order) {
      const c = collator.compare(val(a, f), val(b, f));
      if (c) return c;
    }
    return a.id - b.id;
  });
}

function sub(r) {
  return FIELDS.filter((f, i) => i !== TITLE_I && f !== 'Style').map((f) => val(r, f)).filter(Boolean).join(' · ');
}

function renderList() {
  $('#welcome').hidden = !!DATA;
  $('.tools').hidden = !DATA;
  if (!DATA) {
    $('#list').innerHTML = '';
    $('#count').textContent = '';
    $('#active').innerHTML = '';
    $('#empty').hidden = true;
    return;
  }
  apply();
  const list = $('#list');
  list.className = state.layout;
  list.innerHTML = view.map((r) => {
    const src = r.img && thumbSrc(r);
    return `
    <button class="card" data-id="${r.id}">
      ${src ? `<img class="thumb" loading="lazy" decoding="async" src="${src}" alt="">` : '<div class="thumb"></div>'}
      <span class="meta">
        <span class="box">${esc(val(r, FIELDS[TITLE_I]))}</span>
        ${FIELDS.includes('Style') ? `<span class="style">${esc(val(r, 'Style'))}</span>` : ''}
        <span class="sub">${esc(sub(r))}</span>
      </span>
    </button>`;
  }).join('');
  $('#count').textContent = view.length === DATA.records.length ? `${view.length} pairs` : `${view.length} of ${DATA.records.length}`;
  $('#empty').hidden = view.length > 0;

  const pills = [];
  for (const [name, sel] of Object.entries(state.filters)) {
    for (const v of sel) pills.push(`<button class="pill" data-f="${esc(name)}" data-v="${esc(v)}">${esc(v.endsWith(' *') ? v.slice(0, -2) + ' (all)' : v)}</button>`);
  }
  $('#active').innerHTML = pills.join('');
  const n = Object.values(state.filters).reduce((a, s) => a + s.length, 0);
  $('#filterBadge').hidden = !n;
  $('#filterBadge').textContent = n;
  store.set('q', state.q);
  store.set('filters', state.filters);
}

function buildFacets() {
  FACETS = FIELDS.filter((f, i) => i !== TITLE_I).map((name) => {
    const counts = new Map();
    for (const r of DATA.records) {
      const v = val(r, name);
      if (v) counts.set(v, (counts.get(v) || 0) + 1);
    }
    return { name, counts };
  }).filter((f) => f.counts.size > 1);
}

function renderSheet() {
  const current = state.sort || FIELDS[TITLE_I];
  $('#sortChips').innerHTML = FIELDS.map((f) => `<button class="chip ${f === current ? 'on' : ''}" data-sort="${esc(f)}">${esc(f)}</button>`).join('');

  $('#facets').innerHTML = FACETS.map(({ name, counts }) => {
    const sel = state.filters[name] || [];
    const chip = (v, label, n, cls = '') => `<button class="chip ${cls} ${sel.includes(v) ? 'on' : ''}" data-f="${esc(name)}" data-v="${esc(v)}">${esc(label)}<small>${n}</small></button>`;
    const values = [...counts.keys()].sort(collator.compare);
    const groups = new Map();
    for (const v of values) {
      const p = parentOf(v) || v;
      if (!groups.has(p)) groups.set(p, []);
      groups.get(p).push(v);
    }
    const hierarchical = [...groups.values()].some((g) => g.length > 1 || parentOf(g[0]));
    let html;
    if (!hierarchical) {
      html = values.map((v) => chip(v, v, counts.get(v))).join('');
    } else {
      html = [...groups.entries()].map(([p, vs]) => {
        if (vs.length === 1 && !parentOf(vs[0])) return chip(vs[0], vs[0], counts.get(vs[0]), 'parent');
        const total = vs.reduce((a, v) => a + counts.get(v), 0);
        const kids = vs.map((v) => chip(v, v === p ? `${p} (plain)` : v.slice(p.length + 1).trim(), counts.get(v), 'child')).join('');
        return chip(`${p} *`, p, total, 'parent') + `<div class="sub-chips">${kids}</div>`;
      }).join('');
    }
    return `<div class="group"><h3><span>${esc(name)}</span>${sel.length ? `<button class="link" data-clear="${esc(name)}">Clear</button>` : ''}</h3><div class="chips">${html}</div></div>`;
  }).join('');

  const when = DATA.imported ? new Date(DATA.imported).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  $('#dataInfo').textContent = `${DATA.records.length} pairs from “${DATA.source}”${when ? `, imported ${when}` : ''}.`;
}

function toggleFilter(name, v) {
  const sel = new Set(state.filters[name] || []);
  sel.has(v) ? sel.delete(v) : sel.add(v);
  if (sel.size) state.filters[name] = [...sel]; else delete state.filters[name];
}

function openSheet() { renderSheet(); $('#sheet').hidden = false; }
function closeSheet() { $('#sheet').hidden = true; }

let currentId = null, fromList = false;
function closeDetail() { fromList ? history.back() : (location.hash = ''); fromList = false; }

async function showDetail(id) {
  const r = DATA?.records.find((x) => x.id === id);
  if (!r) return hideDetail();
  currentId = id;
  if (!view.includes(r)) apply();
  const i = view.indexOf(r);
  $('#pos').textContent = i >= 0 ? `${i + 1} / ${view.length}` : '';
  $('#prev').disabled = i <= 0;
  $('#next').disabled = i < 0 || i >= view.length - 1;
  $('#dTitle').textContent = FIELDS.includes('Style') ? val(r, 'Style') : val(r, FIELDS[TITLE_I]);
  $('#dFields').innerHTML = FIELDS.map((f, j) => {
    const v = r.f[j];
    const facet = FACETS.find((x) => x.name === f);
    return `<div><dt>${esc(f)}</dt><dd>${v && facet ? `<button data-f="${esc(f)}" data-v="${esc(v)}">${esc(v)}</button>` : esc(v || '—')}</dd></div>`;
  }).join('');
  $('#photo').innerHTML = r.img ? `<img src="${thumbSrc(r)}" alt="Photo of ${esc(val(r, FIELDS[TITLE_I]))}">` : '';
  $('#detail').hidden = false;
  $('#detailScroll').scrollTop = 0;
  document.body.style.overflow = 'hidden';
  if (r.img) {
    const src = await fullSrc(r);
    if (currentId === id && $('#photo img')) $('#photo img').src = src;
  }
}
function hideDetail() {
  currentId = null;
  $('#detail').hidden = true;
  document.body.style.overflow = '';
}
function step(d) {
  const i = view.findIndex((r) => r.id === currentId);
  const n = view[i + d];
  if (n) { history.replaceState(null, '', `#${n.id}`); showDetail(n.id); }
}

function route() {
  const id = parseInt(location.hash.slice(1), 10);
  id ? showDetail(id) : hideDetail();
}

function useData(data, source) {
  DATA = data;
  SOURCE = source;
  FIELDS = DATA.fields;
  TITLE_I = Math.max(0, FIELDS.findIndex((f) => /box|number|id|code|ref/i.test(f)));
  for (const r of DATA.records) r._s = norm(r.f.join(' | '));
  if (state.sort && !FIELDS.includes(state.sort)) state.sort = null;
  for (const k of Object.keys(state.filters)) if (!FIELDS.includes(k)) delete state.filters[k];
  $('#title').textContent = DATA.title || 'Catalogue';
  document.title = DATA.title || 'Catalogue';
  buildFacets();
}

async function loadThumbs(importId) {
  for (const u of THUMBS.values()) URL.revokeObjectURL(u);
  THUMBS.clear();
  const prefix = `${importId}/`;
  for (const [k, blob] of await db.entries('thumbs', prefix)) THUMBS.set(k.slice(prefix.length), URL.createObjectURL(blob));
}

function progress(msg, frac) {
  $('#progress').hidden = !msg;
  $('#progressMsg').textContent = msg || '';
  $('#progressBar').style.width = `${Math.round((frac ?? 0) * 100)}%`;
}

async function runImport(file) {
  if (!file) return;
  closeSheet();
  const importId = `i${Date.now().toString(36)}`;
  try {
    navigator.storage?.persist?.();
    progress('Opening spreadsheet…', 0);
    const data = await window.importXlsx(file, {
      onProgress: progress,
      saveImage: (key, full, thumb) => db.run(['full', 'thumbs'], 'readwrite', (tx) => {
        tx.objectStore('full').put(full, `${importId}/${key}`);
        tx.objectStore('thumbs').put(thumb, `${importId}/${key}`);
      }),
    });
    data.importId = importId;
    progress('Saving…', 1);
    await db.put('meta', 'catalogue', data);
    await db.deleteExcept(['full', 'thumbs'], `${importId}/`);
    await loadThumbs(importId);
    state.filters = {};
    useData(data, 'idb');
    location.hash = '';
    renderList();
    progress(null);
    window.scrollTo(0, 0);
  } catch (e) {
    console.error(e);
    progress(null);
    db.deleteExcept(['full', 'thumbs'], DATA?.importId ? `${DATA.importId}/` : '￿').catch(() => {});
    alertBox(`Import failed: ${e.message || e}`);
  }
}

function alertBox(msg) {
  $('#errorMsg').textContent = msg;
  $('#error').hidden = false;
}

function bind() {
  const q = $('#q');
  q.value = state.q;
  let t;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { state.q = q.value; renderList(); }, 120); });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') q.blur(); });

  $('#list').addEventListener('click', (e) => {
    const c = e.target.closest('.card');
    if (c) { fromList = true; location.hash = c.dataset.id; }
  });
  $('#active').addEventListener('click', (e) => {
    const p = e.target.closest('.pill');
    if (p) { toggleFilter(p.dataset.f, p.dataset.v); renderList(); }
  });
  $('#filterBtn').addEventListener('click', openSheet);
  $('#viewBtn').addEventListener('click', () => {
    state.layout = state.layout === 'grid' ? 'list' : 'grid';
    store.set('layout', state.layout);
    renderList();
  });
  $('#clearAll').addEventListener('click', () => { state.q = ''; q.value = ''; state.filters = {}; renderList(); });

  $('#sheet').addEventListener('click', (e) => {
    const b = e.target.closest('button, [data-close]');
    if (!b) return;
    if (b.dataset.close !== undefined) return closeSheet();
    if (b.dataset.sort) { state.sort = b.dataset.sort; store.set('sort', state.sort); }
    else if (b.dataset.clear) delete state.filters[b.dataset.clear];
    else if (b.dataset.f) toggleFilter(b.dataset.f, b.dataset.v);
    else return;
    renderSheet(); renderList();
  });
  $('#resetFilters').addEventListener('click', () => { state.filters = {}; renderSheet(); renderList(); });

  const file = $('#file');
  document.querySelectorAll('[data-import]').forEach((b) => b.addEventListener('click', () => file.click()));
  file.addEventListener('change', () => { const f = file.files[0]; file.value = ''; runImport(f); });
  $('#errorOk').addEventListener('click', () => { $('#error').hidden = true; });

  $('#back').addEventListener('click', closeDetail);
  $('#prev').addEventListener('click', () => step(-1));
  $('#next').addEventListener('click', () => step(1));
  $('#dFields').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-f]');
    if (!b) return;
    state.filters = { [b.dataset.f]: [b.dataset.v] };
    state.q = ''; q.value = '';
    closeDetail();
    renderList();
    window.scrollTo(0, 0);
  });

  $('#photo').addEventListener('click', () => {
    const img = $('#photo img');
    if (!img) return;
    $('#zoom img').src = img.src;
    $('#zoom').hidden = false;
  });
  $('#zoom').addEventListener('click', () => { $('#zoom').hidden = true; });

  let sx = 0, sy = 0;
  const d = $('#detail');
  d.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  d.addEventListener('touchend', (e) => {
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && sx > 30) step(dx < 0 ? 1 : -1);
  }, { passive: true });

  document.addEventListener('keydown', (e) => {
    if (e.target === q) return;
    if (!$('#detail').hidden) {
      if (e.key === 'ArrowLeft') step(-1);
      if (e.key === 'ArrowRight') step(1);
      if (e.key === 'Escape') closeDetail();
    } else if (e.key === '/') { e.preventDefault(); q.focus(); }
  });
  window.addEventListener('hashchange', route);
}

async function loadData() {
  try {
    const saved = await db.get('meta', 'catalogue');
    if (saved) {
      await loadThumbs(saved.importId);
      return useData(saved, 'idb');
    }
  } catch (e) { console.warn('Local storage unavailable', e); }
  try {
    const res = await fetch('data.json', { cache: 'no-cache' });
    if (res.ok) useData(await res.json(), 'static');
  } catch {}
}

async function init() {
  bind();
  await loadData();
  renderList();
  route();
}

init().catch((e) => alertBox(`Could not start the catalogue: ${e.message}`));

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js'));
}
