// test123: Rockets Training Complex site. Plain JS, no build step.
// Data format: standalone/Docs/SITE_DATA.md (site-data.json v1, schedule-edits.json v1).
'use strict';

(() => {
  // ---------- config ----------
  const LS = {
    key: 'test123.key',            // remembered derived key (base64), only if the user ticked "remember"
    keySalt: 'test123.keySalt',     // the salt that key belongs to
    gh: 'test123.github',           // { owner, repo, branch, token }
  };
  const EDITS_PATH = 'data/schedule-edits.enc.json';
  const DEFAULT_REPO = { owner: 'jackferlazzo73-jpg', repo: 'test123', branch: 'main' }; // the user's site repo
  const JR_AGES = ['8U', '12U', '15U', '18U'];
  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const KINDS = {
    'rockets-practice': 'Rockets practice',
    'jr-game': 'Jr. Rockets game',
    'jr-playoff': 'Jr. Rockets playoff',
    'jr-practice': 'Jr. Rockets practice',
    'rec-game': 'Youth rec game',
    'rec-practice': 'Youth rec practice',
    'beer-game': 'Beer league',
    'adult-game': 'Adult league',
    'open-skate': 'Open skate',
    'stick-puck': 'Stick and puck',
    'open-hockey': 'Open hockey',
    'event': 'Event',
  };
  const ADDABLE = ['rockets-practice', 'jr-practice', 'rec-practice', 'open-skate', 'stick-puck', 'open-hockey', 'event'];
  const LEAGUE_GAME = ['jr-game', 'jr-playoff', 'rec-game', 'beer-game', 'adult-game'];
  const REASONS = {
    BAD_FORMAT: 'Bad or missing field', DUPLICATE_ID: 'Duplicate edit id', UNKNOWN_TARGET: 'That item no longer exists',
    BAD_TIME: 'Time not allowed (5-minute marks, 15 min to 6 h, between 05:00 and 24:00)', BAD_KIND: 'That kind cannot be added',
    LEAGUE_GAME: 'League games cannot be cancelled, only moved', JR_ARENA_ONLY: 'Jr. Rockets games must stay in the Jr. Rockets Arena',
    DOUBLE_BOOKED: 'Overlaps another booking on that rink',
  };

  // Data folder. ?data=test/data/ is accepted only as a plain relative folder (for local tests).
  const DATA = (() => {
    const p = new URLSearchParams(location.search).get('data');
    return p && /^[A-Za-z0-9_\-]+(\/[A-Za-z0-9_\-]+)*\/$/.test(p) ? p : 'data/';
  })();

  // ---------- state ----------
  const S = { key: null, keyinfo: null, raw: null, M: null, edits: [], editsFrom: 'none', day: null, editMode: false };

  // ---------- tiny DOM helper (text only, never innerHTML with data) ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const $ = (id) => document.getElementById(id);
  const arr = (x) => Array.isArray(x) ? x : [];

  // ---------- time: every schedule time is the complex's wall clock, "yyyy-MM-ddTHH:mm", shown as is ----------
  // Wall-clock strings become Date objects whose *local* fields equal the wall clock.
  function wall(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null;
  }
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const wallStr = (d) => `${ymd(d)}T${hm(d)}`;
  function fmtTime(d) { let x = d.getHours(); const ap = x >= 12 ? 'pm' : 'am'; x = x % 12 || 12; return d.getMinutes() ? `${x}:${pad(d.getMinutes())}${ap}` : `${x}${ap}`; }
  const fmtDate = (d) => `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${d.toLocaleString('en', { month: 'short' })}`;
  function mondayOf(d) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }

  // "Now" on the complex's clock: real time shifted to the headset's UTC offset (from generatedAt).
  function complexNow() {
    const m = /([+-])(\d{2}):?(\d{2})$/.exec(S.raw && S.raw.generatedAt || '');
    if (!m) return new Date();
    const off = (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]);
    const n = new Date();
    return new Date(n.getTime() + (off + n.getTimezoneOffset()) * 60000);
  }
  function ago(iso) {
    const t = Date.parse(iso); if (isNaN(t)) return '';
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 2) return 'just now'; if (m < 90) return `${m} minutes ago`;
    const hr = Math.round(m / 60); if (hr < 36) return `${hr} hours ago`;
    return `${Math.round(hr / 24)} days ago`;
  }

  // ---------- model ----------
  function teamIndex(teams) { const m = new Map(); for (const t of arr(teams)) m.set(String(t.id), t); return m; }

  function build(d) {
    if (d.version !== 1) throw Object.assign(new Error(`This data is version ${d.version}. Update the site files (index.html, js, css) to the newest version.`), { noData: true });
    const cx = d.complex || {};
    const rinks = arr(cx.rinks).map((r) => ({ id: String(r.id), name: r.name || r.id }));
    const items = arr(cx.items).map((it) => ({ ...it, id: String(it.id), rink: String(it.rink) }))
      .concat(arr(cx.cancelled).map((it) => ({ ...it, id: String(it.id), rink: String(it.rink), cancelled: true })));
    for (const it of items) if (!rinks.some((r) => r.id === it.rink)) rinks.push({ id: it.rink, name: it.rink });
    const ed = cx.edits || {};
    const status = {
      fileSeen: !!ed.file,
      fileError: ed.fileError || null,
      applied: new Set(arr(ed.applied).map(String)),
      rejected: arr(ed.rejected),
    };
    const jr = {};
    for (const L of arr(d.jrRockets && d.jrRockets.teams)) jr[L.age] = L;
    return { complexName: cx.name || 'Rockets Training Complex', from: cx.from, to: cx.to, rinks, items, status, rockets: d.rockets || {}, jrMeta: d.jrRockets || {}, jr, light: arr(d.lightLeagues) };
  }

  // ---------- loading and unlocking ----------
  async function fetchJson(path) {
    const res = await fetch(DATA + path + '?t=' + Date.now(), { cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Could not load ${path} (HTTP ${res.status})`);
    return res.json();
  }

  async function unlockWithKey(rawKey) {
    const key = await SiteCrypto.importRaw(rawKey);
    const env = await fetchJson('site-data.enc.json');
    if (!env) throw Object.assign(new Error('No data yet. Run site-sync on the PC first.'), { noData: true });
    const data = await SiteCrypto.decryptJson(key, env); // throws on a wrong key
    S.key = key; S.raw = data; S.M = build(data);
    await loadEdits();
  }

  async function loadEdits() {
    S.edits = []; S.editsFrom = 'none';
    const gh = ghCfg();
    if (gh) {
      try {
        const f = await GitHub.getFile(gh, EDITS_PATH);
        if (f) S.edits = arr((await SiteCrypto.decryptJson(S.key, JSON.parse(f.text))).edits);
        S.editsFrom = 'github';
        return;
      } catch (e) { console.warn('GitHub read failed, using the published copy', e); }
    }
    try {
      const env = await fetchJson('schedule-edits.enc.json');
      if (env) S.edits = arr((await SiteCrypto.decryptJson(S.key, env)).edits);
      S.editsFrom = 'site';
    } catch (e) { console.warn('Could not read edits', e); }
  }

  async function tryRemembered() {
    const saved = localStorage.getItem(LS.key);
    if (!saved) return false;
    if (localStorage.getItem(LS.keySalt) !== S.keyinfo.salt) { forgetKey(); return false; }
    try { await unlockWithKey(SiteCrypto.unb64(saved)); return true; }
    catch (e) { if (e.noData) throw e; forgetKey(); return false; }
  }
  function forgetKey() { localStorage.removeItem(LS.key); localStorage.removeItem(LS.keySalt); }

  function showLock(msg) {
    $('app').hidden = true; $('lock').hidden = false;
    $('lockMsg').textContent = msg || '';
    $('pw').value = ''; $('pw').focus();
  }

  async function boot() {
    try { S.keyinfo = await fetchJson('keyinfo.json'); } catch (e) { showLock(e.message); return; }
    if (!S.keyinfo) { showLock('No data yet. Run site-sync on the PC first.'); $('unlockBtn').disabled = true; return; }
    try { if (await tryRemembered()) return start(); } catch (e) { showLock(e.message); return; }
    showLock();
  }

  $('lockForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = $('unlockBtn'); btn.disabled = true; $('lockMsg').textContent = 'Unlocking...';
    try {
      const raw = await SiteCrypto.deriveRaw($('pw').value, S.keyinfo);
      try { await unlockWithKey(raw); } catch (e) { if (e.noData) throw e; throw new Error('Wrong password.'); }
      if ($('remember').checked) { localStorage.setItem(LS.key, SiteCrypto.b64(raw)); localStorage.setItem(LS.keySalt, S.keyinfo.salt); }
      $('pw').value = '';
      start();
    } catch (e) { $('lockMsg').textContent = e.message; $('pw').select(); }
    finally { btn.disabled = false; }
  });

  $('lockBtn').addEventListener('click', () => {
    S.key = null; S.raw = null; S.M = null; S.edits = [];
    forgetKey(); $('main').replaceChildren(); showLock('Locked.');
  });

  function start() {
    $('lock').hidden = true; $('app').hidden = false;
    $('dataStamp').textContent = S.raw.generatedAt ? `Game data updated ${ago(S.raw.generatedAt)}.` : '';
    route();
  }

  // ---------- routing ----------
  window.addEventListener('hashchange', () => { if (S.M) route(); });
  function route() {
    const parts = (location.hash || '#/schedule').slice(2).split('/');
    const page = parts[0] || 'schedule';
    for (const a of document.querySelectorAll('#nav a')) a.classList.toggle('on', a.dataset.page === page);
    const main = $('main');
    main.replaceChildren();
    try {
      if (page === 'rockets') main.append(pageRockets());
      else if (page === 'jr') main.append(pageJr(decodeURIComponent(parts[1] || '8U')));
      else if (page === 'leagues') main.append(pageLeagues());
      else if (page === 'settings') main.append(pageSettings());
      else main.append(pageSchedule());
    } catch (e) {
      console.error(e);
      main.append(h('p', { class: 'msg' }, 'Could not show this page: ' + e.message));
    }
  }

  // ---------- edits overlay ----------
  // The game reports by edit id. An id can appear twice in a file (the second copy is rejected as
  // DUPLICATE_ID), so walk the file in order: the first copy gets the id's normal result, later copies
  // get the DUPLICATE_ID rejection.
  function editStates() {
    const st = S.M.status, out = new Map(), seen = new Set();
    const rej = (id, dup) => st.rejected.find((r) => String(r.id) === id && (r.reason === 'DUPLICATE_ID') === dup);
    for (const e of S.edits) {
      const id = String(e.id);
      let r;
      if (seen.has(id)) r = rej(id, true) ? { state: 'rejected', rej: rej(id, true) } : { state: 'pending' };
      else if (rej(id, false)) r = { state: 'rejected', rej: rej(id, false) };
      else if (st.applied.has(id)) r = { state: 'applied' };
      else r = { state: 'pending' };
      seen.add(id); out.set(e, r);
    }
    return out;
  }
  function editState(e) { const r = editStates().get(e); return r ? r.state : 'pending'; }
  function editRejection(e) { const r = editStates().get(e); return r && r.rej; }
  // Game items (edits already applied by the game) plus edits the game has not seen yet.
  function viewItems() {
    const items = S.M.items.map((it) => ({ ...it, flags: [] }));
    const byId = new Map(items.filter((it) => !it.cancelled).map((it) => [it.id, it]));
    for (const e of S.edits) {
      if (editState(e) !== 'pending') continue;
      if (e.op === 'add') {
        items.push({ id: 'x-' + e.id, rink: String(e.rink), start: e.start, end: e.end, kind: e.kind, title: e.title, flags: ['pending', 'added'], pendingEdit: e.id });
      } else if (e.op === 'cancel') {
        const it = byId.get(String(e.target)); if (it) { it.flags.push('pending', 'cancelling'); it.pendingEdit = e.id; }
      } else if (e.op === 'move') {
        const it = byId.get(String(e.target));
        if (it) {
          const s0 = wall(it.start), e0 = wall(it.end);
          const ns = e.start || it.start;
          const ne = e.end || wallStr(new Date(wall(ns).getTime() + (e0 - s0)));
          items.push({ ...it, rink: String(e.rink || it.rink), start: ns, end: ne, id: 'moving-' + e.id, flags: ['pending', 'moved'], pendingEdit: e.id });
          it.flags.push('ghost'); it.pendingEdit = e.id;
        }
      }
    }
    return items;
  }
  const isActive = (it) => !it.cancelled && !it.flags.includes('ghost') && !it.flags.includes('cancelling');

  // ---------- page: complex schedule ----------
  function pageSchedule() {
    const now = complexNow();
    const items = viewItems();
    const rinks = S.M.rinks;
    if (!S.day) S.day = ymd(now);
    const ws = mondayOf(wall(S.day));
    const days = [...Array(7)].map((_, i) => { const d = new Date(ws); d.setDate(d.getDate() + i); return d; });
    const today = ymd(now);

    const nowOn = rinks.map((r) => {
      const mine = items.filter((it) => it.rink === r.id && isActive(it));
      const cur = mine.find((it) => wall(it.start) <= now && now < wall(it.end));
      const next = mine.filter((it) => wall(it.start) > now).sort((a, b) => wall(a.start) - wall(b.start))[0];
      const nd = next && wall(next.start);
      return h('div', { class: 'now-card' + (cur ? ' live' : '') },
        h('div', { class: 'now-rink' }, r.name),
        cur ? [h('div', { class: 'now-title' }, h('span', { class: 'dot' }), cur.title),
          h('div', { class: 'muted small' }, `${fmtTime(wall(cur.start))} to ${fmtTime(wall(cur.end))}`)]
          : h('div', { class: 'muted' }, 'Nothing on now'),
        next ? h('div', { class: 'small' }, `Next: ${next.title}, ${ymd(nd) === today ? '' : DAY_NAMES[nd.getDay()] + ' '}${fmtTime(nd)}`) : null);
    });

    const shiftWeek = (n) => { const d = new Date(ws); d.setDate(d.getDate() + 7 * n); S.day = ymd(d); route(); };
    const tabs = h('div', { class: 'daytabs' },
      h('button', { class: 'ghost', title: 'Previous week', onclick: () => shiftWeek(-1) }, '\u2039'),
      days.map((d) => h('button', {
        class: 'day' + (ymd(d) === S.day ? ' on' : '') + (ymd(d) === today ? ' today' : ''),
        onclick: () => { S.day = ymd(d); route(); },
      }, h('b', null, DAY_NAMES[d.getDay()]), h('span', null, d.getDate()))),
      h('button', { class: 'ghost', title: 'Next week', onclick: () => shiftWeek(1) }, '\u203a'),
      S.day !== today ? h('button', { class: 'ghost', onclick: () => { S.day = today; route(); } }, 'Today') : null);

    const dayItems = items.filter((it) => ymd(wall(it.start)) === S.day);
    const cols = rinks.map((r) => {
      const list = dayItems.filter((it) => it.rink === r.id).sort((a, b) => wall(a.start) - wall(b.start));
      return h('section', { class: 'rinkcol' }, h('h3', null, r.name),
        list.length ? list.map((it) => itemCard(it, now)) : h('p', { class: 'muted small' }, 'No ice booked'));
    });
    const outside = S.M.from && (S.day < S.M.from || S.day >= S.M.to);

    return h('div', null,
      h('div', { class: 'pagehead' }, h('h1', null, S.M.complexName),
        h('div', { class: 'row' },
          h('button', { class: S.editMode ? '' : 'ghost', onclick: () => { S.editMode = !S.editMode; route(); } }, S.editMode ? 'Done editing' : 'Edit schedule'),
          S.editMode ? h('button', { onclick: () => openItemDialog('add') }, '+ Add item') : null)),
      h('h2', null, 'Now on'),
      h('div', { class: 'now-grid' }, nowOn),
      h('h2', null, fmtDate(wall(S.day))),
      tabs,
      outside ? h('p', { class: 'msg' }, `The game exported ${fmtDate(wall(S.M.from))} to ${fmtDate(new Date(wall(S.M.to).getTime() - 864e5))}. This day is outside that.`) : null,
      h('div', { class: 'rinkgrid' }, cols),
      legend(),
      editsPanel());
  }

  function itemCard(it, now) {
    const s = wall(it.start), e = wall(it.end);
    const live = s <= now && now < e && isActive(it);
    const cls = ['item', 'k-' + it.kind, live ? 'live' : '', it.cancelled ? 'cancelled' : '', ...it.flags].filter(Boolean).join(' ');
    const badges = [];
    if (live) badges.push(h('span', { class: 'badge live' }, 'NOW'));
    if (it.cancelled) badges.push(h('span', { class: 'badge' }, 'Cancelled'));
    if (it.edited === 'moved') badges.push(h('span', { class: 'badge' }, 'Moved'));
    if (it.edited === 'added') badges.push(h('span', { class: 'badge' }, 'Added'));
    if (it.flags.includes('added')) badges.push(h('span', { class: 'badge pend' }, 'Added, pending'));
    if (it.flags.includes('moved')) badges.push(h('span', { class: 'badge pend' }, 'Moving here, pending'));
    if (it.flags.includes('cancelling')) badges.push(h('span', { class: 'badge pend' }, 'Cancel pending'));
    if (it.flags.includes('ghost')) badges.push(h('span', { class: 'badge pend' }, 'Moving away, pending'));
    if (it.joinable) badges.push(h('span', { class: 'badge join' }, 'Join'));
    const r = it.result;
    const canEdit = S.editMode && isActive(it) && !it.flags.includes('pending');
    return h('div', { class: cls },
      h('div', { class: 'time' }, `${fmtTime(s)} - ${fmtTime(e)}`),
      h('div', { class: 'title' }, it.title || KINDS[it.kind] || it.kind),
      r ? h('div', { class: 'small' }, `Final: ${r.awayGoals}-${r.homeGoals}${r.decision && r.decision !== 'REG' ? ' ' + r.decision : ''} (away-home)`) : null,
      h('div', { class: 'small' }, h('span', { class: 'muted' }, KINDS[it.kind] || it.kind), ' ', badges),
      canEdit ? h('div', { class: 'row' },
        h('button', { class: 'mini', onclick: () => openItemDialog('move', it) }, 'Move'),
        LEAGUE_GAME.includes(it.kind) ? null : h('button', { class: 'mini danger', onclick: () => confirmCancel(it) }, 'Cancel')) : null);
  }

  function legend() {
    return h('div', { class: 'legend' }, Object.entries(KINDS).map(([k, v]) => h('span', { class: 'item k-' + k }, v)));
  }

  function describeEdit(e) {
    const it = S.M.items.find((x) => x.id === String(e.target));
    const rinkName = (id) => (S.M.rinks.find((r) => r.id === String(id)) || { name: id }).name;
    const when = (s) => { const d = wall(s); return d ? `${fmtDate(d)} ${fmtTime(d)}` : '?'; };
    const what = it ? `"${it.title}"` : `item ${e.target}`;
    if (e.op === 'add') return `Add "${e.title}" on ${rinkName(e.rink)}, ${when(e.start)}`;
    if (e.op === 'cancel') return `Cancel ${what}${it ? ` (${rinkName(it.rink)}, ${when(it.start)})` : ''}`;
    if (e.op === 'move') return `Move ${what} to ${rinkName(e.rink || (it && it.rink))}, ${when(e.start || (it && it.start))}`;
    return `${e.op} ${e.target || ''}`;
  }

  function editsPanel() {
    const pending = S.edits.filter((e) => editState(e) === 'pending');
    const rejected = S.edits.filter((e) => editState(e) === 'rejected');
    const fileError = S.M.status.fileError;
    if (!pending.length && !rejected.length && !S.editMode && !fileError) return null;
    return h('section', { class: 'panel' },
      h('h2', null, 'Schedule edits'),
      fileError ? h('p', { class: 'msg' }, 'The game could not read the edits file, so it applied none of them: ', fileError) : null,
      pending.length ? [h('p', { class: 'small muted' }, 'Pending: saved to the repo, waiting for the game. They apply after the next site-sync and show here as done after the sync after that.'),
        h('ul', { class: 'edits' }, pending.map((e) => h('li', { class: 'pend' }, describeEdit(e), ' ',
          S.editMode ? h('button', { class: 'mini ghost', onclick: () => withdrawEdit(e) }, 'Withdraw') : null)))]
        : h('p', { class: 'small muted' }, 'No pending edits.'),
      rejected.length ? [h('p', { class: 'small' }, 'Rejected by the game:'),
        h('ul', { class: 'edits' }, rejected.map((e) => {
          const r = editRejection(e) || {};
          return h('li', { class: 'rej' }, describeEdit(e), h('div', { class: 'small' }, REASONS[r.reason] || r.reason, r.detail ? ` (${r.detail})` : ''));
        }))] : null,
      S.editMode && !ghCfg() ? h('p', { class: 'msg' }, 'To save edits, add your GitHub token in Settings first.') : null,
      h('p', { class: 'small muted' }, S.editsFrom === 'github' ? 'Edits read live from GitHub.' : 'Edits read from the published site (can lag a minute or two behind GitHub).'));
  }

  // ---------- editing ----------
  function ghCfg() {
    try {
      const c = JSON.parse(localStorage.getItem(LS.gh) || 'null');
      return c && c.token && c.owner && c.repo ? { branch: 'main', ...c } : null;
    } catch (_) { return null; }
  }

  // Read the latest edits file from GitHub, change it, encrypt, commit. Retries once if it changed meanwhile.
  async function commitEdits(change, message) {
    const gh = ghCfg();
    if (!gh) throw new Error('Add your GitHub token in Settings first.');
    for (let attempt = 0; attempt < 2; attempt++) {
      const f = await GitHub.getFile(gh, EDITS_PATH);
      let doc = { schema: 'frostline-schedule-edits', version: 1, edits: [] };
      if (f) doc = await SiteCrypto.decryptJson(S.key, JSON.parse(f.text));
      doc.edits = arr(doc.edits);
      change(doc);
      doc.updatedAt = wallStr(complexNow());
      const env = await SiteCrypto.encryptJson(S.key, doc);
      try {
        await GitHub.putFile(gh, EDITS_PATH, JSON.stringify(env) + '\n', f && f.sha, message);
        S.edits = doc.edits; S.editsFrom = 'github';
        return;
      } catch (e) { if ((e.status === 409 || e.status === 422) && attempt === 0) continue; throw e; }
    }
  }

  function newEditId() {
    const r = crypto.getRandomValues(new Uint8Array(3));
    return 'e-' + Date.now() + '-' + [...r].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  // Same rules the game checks (SITE_DATA.md section 2), so most mistakes are caught before saving.
  function checkTimes(s, e) {
    if (!s || !e || isNaN(s) || isNaN(e)) return 'Fill in the date and times.';
    if (!(e > s)) return 'End must be after start.';
    if (s.getMinutes() % 5 || e.getMinutes() % 5) return 'Use times on 5-minute marks.';
    const mins = (e - s) / 60000;
    if (mins < 15 || mins > 360) return 'Length must be between 15 minutes and 6 hours.';
    if (s.getHours() < 5) return 'Start must be 05:00 or later.';
    const midnight = new Date(s.getFullYear(), s.getMonth(), s.getDate() + 1);
    if (e > midnight) return 'Must end by midnight.';
    return null;
  }

  function field(label, input) { return h('label', { class: 'field' }, h('span', null, label), input); }

  function openItemDialog(mode, it) {
    const d = it ? wall(it.start) : wall(S.day + 'T18:00');
    const e = it ? wall(it.end) : new Date(d.getTime() + 60 * 60000);
    const lockJr = it && (it.kind === 'jr-game' || it.kind === 'jr-playoff');
    const rinkSel = h('select', { name: 'rink', disabled: lockJr || null }, S.M.rinks.map((r) => h('option', { value: r.id, selected: it ? r.id === it.rink || null : null }, r.name)));
    const date = h('input', { type: 'date', name: 'date', value: ymd(d), required: true });
    const st = h('input', { type: 'time', name: 'start', value: hm(d), step: 300, required: true });
    const en = h('input', { type: 'time', name: 'end', value: hm(e), step: 300, required: true });
    const kind = h('select', { name: 'kind' }, ADDABLE.map((k) => h('option', { value: k }, KINDS[k])));
    const title = h('input', { type: 'text', name: 'title', maxlength: 60, placeholder: 'e.g. Holiday open skate' });
    const body = [
      it ? h('p', { class: 'muted' }, `${it.title}: now ${fmtDate(d)} ${fmtTime(d)} on ${(S.M.rinks.find((r) => r.id === it.rink) || {}).name || it.rink}`) : null,
      lockJr ? h('p', { class: 'small muted' }, 'Jr. Rockets games stay in the Jr. Rockets Arena. You can change the time.') : null,
      mode === 'add' ? [field('What', kind), field('Title', title)] : null,
      field('Rink', rinkSel), field('Date', date),
      h('div', { class: 'row' }, field('Start', st), field('End', en)),
    ];
    dialog(mode === 'add' ? 'Add an item' : 'Move item', body, mode === 'add' ? 'Add' : 'Move', async () => {
      const s2 = wall(`${date.value}T${st.value}`);
      let e2 = wall(`${date.value}T${en.value}`);
      if (en.value === '00:00') e2 = new Date(e2.getTime() + 864e5); // ending at midnight
      const bad = checkTimes(s2, e2); if (bad) throw new Error(bad);
      const clash = viewItems().find((x) => x.rink === rinkSel.value && isActive(x) && (!it || x.id !== it.id)
        && wall(x.start) < e2 && s2 < wall(x.end));
      if (clash && !confirm(`That overlaps "${clash.title}" (${fmtTime(wall(clash.start))} - ${fmtTime(wall(clash.end))}). The game will reject it unless that one moves first. Save anyway?`)) return false;
      const edit = { id: newEditId(), op: mode };
      if (mode === 'move') { edit.target = it.id; if (!lockJr) edit.rink = rinkSel.value; edit.start = wallStr(s2); edit.end = wallStr(e2); }
      else {
        edit.rink = rinkSel.value; edit.start = wallStr(s2); edit.end = wallStr(e2); edit.kind = kind.value; edit.title = title.value.trim();
        if (!edit.title) edit.title = KINDS[edit.kind];
      }
      await commitEdits((doc) => doc.edits.push(edit), `Schedule edit: ${mode} (from site)`);
      return true;
    });
  }

  function confirmCancel(it) {
    dialog('Cancel item', [h('p', null, `Cancel "${it.title}" on ${fmtDate(wall(it.start))} at ${fmtTime(wall(it.start))}?`)], 'Cancel item', async () => {
      await commitEdits((doc) => doc.edits.push({ id: newEditId(), op: 'cancel', target: it.id }), 'Schedule edit: cancel (from site)');
      return true;
    });
  }

  // Only edits the game has not reported on can be withdrawn; reported ones stay in the file (SITE_DATA.md).
  async function withdrawEdit(e) {
    if (!confirm('Withdraw this pending edit? If the game already picked it up since the last sync, it may still apply.')) return;
    showBanner('Saving to GitHub...');
    try {
      await commitEdits((doc) => { const key = JSON.stringify(e); const i = doc.edits.findIndex((x) => JSON.stringify(x) === key); if (i >= 0) doc.edits.splice(i, 1); }, 'Schedule edit: withdraw (from site)');
      showBanner('Withdrawn.', 'ok');
    } catch (err) { showBanner(err.message, 'err'); }
    route();
  }

  function showBanner(text, kind) {
    const b = $('banner'); b.hidden = false; b.className = 'banner ' + (kind || ''); b.textContent = text;
    clearTimeout(showBanner.t); if (kind === 'ok') showBanner.t = setTimeout(() => { b.hidden = true; }, 5000);
  }

  function dialog(title, body, okText, onOk) {
    const dlg = $('dlg');
    $('dlgTitle').textContent = title; $('dlgBody').replaceChildren(...body.flat(Infinity).filter(Boolean));
    $('dlgMsg').textContent = ''; $('dlgOk').textContent = okText; $('dlgOk').disabled = false;
    $('dlgForm').onsubmit = async (ev) => {
      ev.preventDefault();
      $('dlgOk').disabled = true; $('dlgMsg').textContent = 'Saving...';
      try {
        if (await onOk()) { dlg.close(); showBanner('Saved. The game applies it at the next site-sync.', 'ok'); route(); }
        else $('dlgMsg').textContent = '';
      } catch (err) { $('dlgMsg').textContent = err.message; }
      $('dlgOk').disabled = false;
    };
    $('dlgCancel').onclick = () => dlg.close();
    dlg.showModal();
  }

  // ---------- tables ----------
  const LABELS = {
    rank: '#', team: 'Team', name: 'Name', number: '#', division: 'Div',
    gp: 'GP', w: 'W', l: 'L', t: 'T', otl: 'OTL', pts: 'PTS', gf: 'GF', ga: 'GA', diff: 'DIFF',
    g: 'G', a: 'A', pim: 'PIM', pgp: 'P-GP', pg: 'P-G', pa: 'P-A', sa: 'SA', svPct: 'SV%', gaa: 'GAA', so: 'SO',
  };
  function fmtCell(k, v) {
    if (v == null) return '';
    if (k === 'svPct' && typeof v === 'number') return v.toFixed(3).replace(/^0/, '');
    if (k === 'gaa' && typeof v === 'number') return v.toFixed(2);
    return v;
  }
  // rows: objects; cols: keys in order (missing ones are skipped); teams: id -> team for the "team" column
  function table(rows, cols, teams, isUs) {
    if (!rows || !rows.length) return h('p', { class: 'muted small' }, 'Nothing yet.');
    cols = cols.filter((k) => rows.some((r) => r[k] != null));
    const name = (id) => { const t = teams && teams.get(String(id)); return t ? t.name : id; };
    return h('div', { class: 'tablewrap' }, h('table', null,
      h('thead', null, h('tr', null, cols.map((k) => h('th', null, LABELS[k] || k)))),
      h('tbody', null, rows.map((r) => h('tr', { class: isUs && isUs(r) ? 'us' : null },
        cols.map((k) => h('td', { class: typeof r[k] === 'number' ? 'n' : null }, k === 'team' ? name(r.team) : fmtCell(k, r[k]))))))));
  }
  const STANDING_COLS = ['rank', 'team', 'gp', 'w', 'l', 't', 'otl', 'pts', 'gf', 'ga'];
  const SKATER_COLS = ['number', 'name', 'team', 'gp', 'g', 'a', 'pts', 'pim'];
  const GOALIE_COLS = ['number', 'name', 'team', 'gp', 'w', 'l', 'otl', 'sa', 'ga', 'svPct', 'gaa', 'so'];

  // games: [{ home, away, homeGoals, awayGoals, decision, played/status, label, start?, venue? }]
  function gamesTable(games, teams, usId, results) {
    if (!games.length) return h('p', { class: 'muted small' }, results ? 'No results yet.' : 'Nothing scheduled.');
    const name = (id) => id == null ? 'TBD' : ((teams.get(String(id)) || {}).name || id);
    return h('div', { class: 'tablewrap' }, h('table', { class: 'games' }, h('tbody', null, games.map((g) => {
      const d = g.start ? wall(g.start) : null;
      const home = String(g.home) === String(usId);
      let res = null;
      if (results && usId != null && (String(g.home) === String(usId) || String(g.away) === String(usId))) {
        const us = home ? g.homeGoals : g.awayGoals, them = home ? g.awayGoals : g.homeGoals;
        const r = us > them ? 'W' : us < them ? (g.decision && g.decision !== 'REG' ? 'OTL' : 'L') : 'T';
        res = h('b', { class: 'res r-' + r }, r);
      }
      return h('tr', null,
        h('td', { class: 'small' }, d ? [fmtDate(d), h('div', { class: 'muted' }, fmtTime(d))] : (g.label || '')),
        h('td', null,
          usId != null && (String(g.home) === String(usId) || String(g.away) === String(usId)) ? [h('span', { class: 'ha' }, home ? 'HOME' : 'AWAY'), ' '] : null,
          `${name(g.away)} at ${name(g.home)}`,
          d && g.label ? h('div', { class: 'small muted' }, g.label) : null,
          !results && g.venue ? h('div', { class: 'small muted' }, g.venue) : null,
          g.status === 'live' ? h('span', { class: 'badge live' }, 'LIVE') : null),
        h('td', { class: 'n' }, results ? [res, ` ${g.awayGoals}-${g.homeGoals}${g.decision && g.decision !== 'REG' ? ' ' + g.decision : ''}`] : ''));
    }))));
  }

  function bracket(series, teams, champion) {
    series = arr(series);
    if (!series.length) return h('p', { class: 'muted small' }, 'Playoffs start after the regular season.');
    const name = (id) => id == null ? 'TBD' : ((teams.get(String(id)) || {}).name || id);
    const rounds = new Map();
    for (const s of series) { const k = s.round; if (!rounds.has(k)) rounds.set(k, []); rounds.get(k).push(s); }
    return h('div', null, h('div', { class: 'bracket' }, [...rounds.entries()].sort((a, b) => a[0] - b[0]).map(([, list]) =>
      h('div', { class: 'round' }, h('h4', null, list[0].name || `Round ${list[0].round}`),
        list.sort((a, b) => (a.slot || 0) - (b.slot || 0)).map((s) => h('div', { class: 'series' },
          h('div', { class: s.winner != null && String(s.winner) === String(s.a) ? 'won' : null }, h('span', null, name(s.a)), h('b', null, s.aWins ?? '')),
          h('div', { class: s.winner != null && String(s.winner) === String(s.b) ? 'won' : null }, h('span', null, name(s.b)), h('b', null, s.bWins ?? ''))))))),
      champion != null ? h('p', null, 'Champion: ', h('b', null, name(champion))) : null);
  }

  function leadersBlock(rows, cols, teams, usId, sortKey, title) {
    rows = arr(rows);
    const ours = rows.filter((r) => String(r.team) === String(usId)).sort((a, b) => (b[sortKey] || 0) - (a[sortKey] || 0));
    const all = rows.slice().sort((a, b) => (b[sortKey] || 0) - (a[sortKey] || 0)).slice(0, 15);
    const isUs = (r) => String(r.team) === String(usId);
    return [
      h('h2', null, title), table(ours, cols.filter((c) => c !== 'team'), teams),
      rows.length > ours.length ? h('details', null, h('summary', null, 'League leaders'), table(all, cols, teams, isUs)) : null,
    ];
  }

  // ---------- page: Rockets ----------
  function pageRockets() {
    const R = S.M.rockets;
    if (!R || R.kind === 'none' || !arr(R.teams).length) return h('div', null, h('h1', null, 'Rockets'), h('p', { class: 'muted' }, 'No season in the game right now.'));
    const teams = teamIndex(R.teams);
    const us = arr(R.teams).find((t) => t.you) || {};
    const ours = arr(R.games).filter((g) => g.yours).sort((a, b) => a.order - b.order);
    const played = ours.filter((g) => g.played).reverse();
    const upcoming = ours.filter((g) => !g.played);
    const isUs = (r) => String(r.team) === String(us.id);
    return h('div', null,
      h('div', { class: 'pagehead' }, h('h1', null, us.name || 'Rockets'), R.status ? h('span', { class: 'pill' }, R.status) : null),
      R.champion != null ? h('p', { class: 'next' }, 'Champion: ', h('b', null, (teams.get(String(R.champion)) || {}).name || R.champion)) : null,
      upcoming[0] ? h('p', { class: 'next' }, 'Next game: ', h('b', null, `${(teams.get(String(upcoming[0].away)) || {}).name} at ${(teams.get(String(upcoming[0].home)) || {}).name}`), ` (${upcoming[0].label || ''})`) : null,
      h('p', { class: 'small muted' }, 'The Rockets season is played game by game in the headset, so games have an order, not dates.'),
      teamTotals(R.standings, us.id),
      h('div', { class: 'cols' },
        h('section', null, h('h2', null, 'Results'), gamesTable(played, teams, us.id, true)),
        h('section', null, h('h2', null, 'Schedule'), gamesTable(upcoming, teams, us.id, false))),
      h('h2', null, 'Standings'), table(arr(R.standings), STANDING_COLS, teams, isUs),
      leadersBlock(R.players, ['number', 'name', 'team', 'gp', 'g', 'a', 'pts', 'pgp', 'pg', 'pa'], teams, us.id, 'pts', 'Player stats'),
      arr(R.playoffs).length ? [h('h2', null, 'Playoffs'), bracket(R.playoffs, teams, R.champion)] : null);
  }

  function teamTotals(standings, usId) {
    const row = arr(standings).find((r) => String(r.team) === String(usId));
    if (!row) return null;
    const stat = (v, l) => h('div', { class: 'stat' }, h('div', { class: 'sv' }, v), h('div', { class: 'sl' }, l));
    return h('div', { class: 'stats' },
      stat(row.rank != null ? '#' + row.rank : '-', 'PLACE'), stat(row.gp, 'GP'),
      stat(`${row.w}-${row.l}-${row.otl != null ? row.otl : row.t || 0}`, row.otl != null ? 'W-L-OTL' : 'W-L-T'),
      stat(row.pts, 'PTS'), row.gf != null ? stat(row.gf, 'GF') : null, row.ga != null ? stat(row.ga, 'GA') : null,
      row.gf != null && row.gp ? stat((row.gf / row.gp).toFixed(2), 'GF/GP') : null,
      row.ga != null && row.gp ? stat((row.ga / row.gp).toFixed(2), 'GA/GP') : null);
  }

  // ---------- page: Jr. Rockets ----------
  function pageJr(age) {
    const ages = JR_AGES.filter((a) => S.M.jr[a]).concat(Object.keys(S.M.jr).filter((a) => !JR_AGES.includes(a)));
    if (!S.M.jr[age]) age = ages[0];
    const tabs = h('div', { class: 'tabs' }, (ages.length ? ages : JR_AGES).map((a) => h('a', { href: '#/jr/' + encodeURIComponent(a), class: a === age ? 'on' : null }, a)));
    const L = S.M.jr[age];
    if (!L) return h('div', null, h('h1', null, 'Jr. Rockets'), tabs, h('p', { class: 'muted' }, 'No Jr. Rockets data yet.'));
    const teams = teamIndex(L.teams);
    const usId = L.rockets;
    const us = teams.get(String(usId)) || { name: `Jr. Rockets ${age}` };
    const meta = S.M.jrMeta;
    const ours = arr(L.games).filter((g) => g.rockets || String(g.home) === String(usId) || String(g.away) === String(usId))
      .sort((a, b) => wall(a.start) - wall(b.start));
    const done = ours.filter((g) => g.status === 'final').reverse();
    const todo = ours.filter((g) => g.status !== 'final');
    const isUs = (r) => String(r.team) === String(usId);
    const homeN = todo.filter((g) => String(g.home) === String(usId)).length;
    return h('div', null,
      h('h1', null, 'Jr. Rockets'), tabs,
      h('div', { class: 'pagehead' }, h('h2', null, us.name), h('span', { class: 'muted' }, L.name || ''),
        meta.season ? h('span', { class: 'pill' }, `${meta.season} ${meta.phase || ''}${L.gamesEach ? `, ${L.gamesEach} games each` : ''}`) : null),
      todo[0] ? h('p', { class: 'next' }, 'Next game: ', h('b', null, `${(teams.get(String(todo[0].away)) || {}).name || 'TBD'} at ${(teams.get(String(todo[0].home)) || {}).name || 'TBD'}`),
        `, ${fmtDate(wall(todo[0].start))} ${fmtTime(wall(todo[0].start))}${todo[0].venue ? ', ' + todo[0].venue : ''}`) : null,
      teamTotals(L.standings, usId),
      h('div', { class: 'cols' },
        h('section', null, h('h2', null, 'Results'), gamesTable(done, teams, usId, true)),
        h('section', null, h('h2', null, `Schedule (${homeN} home, ${todo.length - homeN} away)`), gamesTable(todo, teams, usId, false))),
      h('h2', null, 'Standings'), table(arr(L.standings), STANDING_COLS, teams, isUs),
      leadersBlock(L.skaters, SKATER_COLS, teams, usId, 'pts', 'Skaters'),
      leadersBlock(L.goalies, GOALIE_COLS, teams, usId, 'gp', 'Goalies'),
      h('h2', null, 'Playoffs'), bracket(L.playoffs && L.playoffs.series, teams, L.playoffs && L.playoffs.champion),
      arr(L.playoffSkaters).length ? leadersBlock(L.playoffSkaters, SKATER_COLS, teams, usId, 'pts', 'Playoff skaters') : null,
      arr(L.playoffGoalies).length ? leadersBlock(L.playoffGoalies, GOALIE_COLS, teams, usId, 'gp', 'Playoff goalies') : null);
  }

  // ---------- page: light leagues ----------
  function pageLeagues() {
    const L = S.M.light;
    if (!L.length) return h('div', null, h('h1', null, 'Leagues'), h('p', { class: 'muted' }, 'No league data yet.'));
    const groups = [['rec', 'Youth rec'], ['beer', 'Beer league'], ['adult', 'Adult league']];
    const known = new Set(groups.map((g) => g[0]));
    const other = L.filter((l) => !known.has(l.group));
    const section = (lg) => {
      const teams = teamIndex(lg.teams);
      const divs = arr(lg.divisions);
      const rows = arr(lg.standings);
      return h('section', { class: 'panel' }, h('h3', null, lg.name, lg.season ? h('span', { class: 'muted small' }, ' ', lg.season) : null),
        divs.length ? divs.map((dv) => [h('h4', null, `Division ${dv}`), table(rows.filter((r) => r.division === dv), STANDING_COLS, teams)])
          : table(rows, STANDING_COLS, teams));
    };
    return h('div', null, h('h1', null, 'Rec, beer and adult leagues'),
      h('p', { class: 'small muted' }, 'Win 2 points, tie 1. Ties stand in these leagues.'),
      groups.map(([g, title]) => { const ls = L.filter((l) => l.group === g); return ls.length ? [h('h2', null, title), h('div', { class: 'leaguegrid' }, ls.map(section))] : null; }),
      other.length ? [h('h2', null, 'Other'), other.map(section)] : null);
  }

  // ---------- page: settings ----------
  function pageSettings() {
    const c = ghCfg() || {};
    const m = /^([^.]+)\.github\.io$/.exec(location.hostname);
    const guess = { owner: m ? m[1] : DEFAULT_REPO.owner, repo: m ? (location.pathname.split('/')[1] || DEFAULT_REPO.repo) : DEFAULT_REPO.repo };
    const owner = h('input', { type: 'text', value: c.owner || guess.owner, placeholder: 'your GitHub username', autocomplete: 'off', spellcheck: 'false' });
    const repo = h('input', { type: 'text', value: c.repo || guess.repo, autocomplete: 'off', spellcheck: 'false' });
    const branch = h('input', { type: 'text', value: c.branch || 'main', autocomplete: 'off', spellcheck: 'false' });
    const token = h('input', { type: 'password', value: '', placeholder: c.token ? 'Saved. Paste a new one to replace it.' : 'github_pat_...', autocomplete: 'off', spellcheck: 'false' });
    const msg = h('p', { class: 'msg', role: 'status' });
    const remembered = !!localStorage.getItem(LS.key);
    return h('div', null,
      h('h1', null, 'Settings'),
      h('section', { class: 'panel' },
        h('h2', null, 'GitHub token (needed only for schedule edits)'),
        h('p', null, 'An edit saves an encrypted file, ', h('code', null, EDITS_PATH), ', to your repo. To do that, the site needs a GitHub token that you make yourself.'),
        h('ul', { class: 'small' },
          h('li', null, 'Make a ', h('b', null, 'fine-grained'), ' token for ', h('b', null, 'only this one repo'), ', with ', h('b', null, 'Contents: Read and write'), ' and nothing else. SETUP.md has the steps.'),
          h('li', null, 'The token is kept only in this browser\'s storage (localStorage) on this device. It never goes in the repo, and it is sent only to api.github.com.'),
          h('li', null, 'Anyone who can use this browser profile could use the token. Give it an expiry date, and remove it here when you are done.'),
          h('li', null, 'Viewing the site needs no token; only editing does. Each device you edit from needs the token pasted once.')),
        field('Owner (your GitHub username)', owner), field('Repo', repo), field('Branch', branch), field('Token', token),
        h('div', { class: 'row' },
          h('button', {
            onclick: async () => {
              const t = token.value.trim() || c.token;
              if (!owner.value.trim() || !repo.value.trim()) { msg.textContent = 'Fill in owner and repo.'; return; }
              if (!t) { msg.textContent = 'Paste a token.'; return; }
              localStorage.setItem(LS.gh, JSON.stringify({ owner: owner.value.trim(), repo: repo.value.trim(), branch: branch.value.trim() || 'main', token: t }));
              token.value = ''; msg.textContent = 'Checking...';
              await loadEdits();
              msg.textContent = S.editsFrom === 'github' ? 'Saved. GitHub access works.' : 'Saved, but GitHub refused it. Check the owner, repo and token (see the browser console for the reason).';
            },
          }, 'Save'),
          h('button', { class: 'ghost', onclick: () => { localStorage.removeItem(LS.gh); loadEdits().then(route); } }, 'Remove token')),
        msg),
      h('section', { class: 'panel' },
        h('h2', null, 'This device'),
        h('p', null, remembered ? 'The site key is remembered on this device, so the site opens without the password.' : 'The password is not remembered on this device.'),
        remembered ? h('button', { class: 'ghost', onclick: () => { forgetKey(); route(); } }, 'Forget the key on this device') : null,
        GitHub.apiBase() !== 'https://api.github.com' ? h('p', { class: 'msg' }, 'Test mode: GitHub API is ' + GitHub.apiBase()) : null));
  }

  boot();
})();
