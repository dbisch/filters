/* Filter Tracker UI. All data stays in this browser's localStorage. */
(function () {
  'use strict';
  const E = window.Engine, KEY = 'filter-tracker', PREV = 'filter-tracker-before-import';
  const $ = q => document.querySelector(q);
  const app = $('#app'), nav = $('#nav'), sheet = $('#sheet'), toastEl = $('#toast'), file = $('#file');
  const esc = v => String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r1 = x => String(Math.round(x * 10) / 10), int = x => Math.round(x).toLocaleString('en-US');
  const day = () => E.today();
  let S = null, tab = 'status', tweaksOpen = false, corrupt = false, histFilter = 'all', formSave = null;

  /* ---------- storage ---------- */
  function load() {
    corrupt = false;
    const raw = read(KEY);
    if (!raw) { S = null; return; }
    try { S = E.normalize(JSON.parse(raw)); } catch (e) { S = null; corrupt = true; }
  }
  function read(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function write(k, v) {
    try { localStorage.setItem(k, v); return true; }
    catch (e) { alert('Could not save. Your browser is blocking storage or it is full. Export a backup now so you don’t lose this change.'); return false; }
  }
  function save(count) {
    if (count !== false) S.meta.changes++;
    return write(KEY, JSON.stringify(S));
  }
  /* Every change goes through here, so every change can be undone. */
  function commit(fn, msg) {
    const before = JSON.stringify(S);
    try { fn(); } catch (e) { S = JSON.parse(before); alert(e.message); return false; }
    save(); render();
    if (msg) toast(msg, () => { S = JSON.parse(before); save(); render(); toast('Undone'); });
    return true;
  }
  let toastTimer;
  function toast(msg, undo) {
    clearTimeout(toastTimer);
    toastEl.innerHTML = '<div><span>' + esc(msg) + '</span>' + (undo ? '<button>Undo</button>' : '') + '</div>';
    if (undo) toastEl.querySelector('button').onclick = undo;
    (sheet.open ? sheet : document.body).appendChild(toastEl);
    toastTimer = setTimeout(() => { toastEl.innerHTML = ''; }, undo ? 8000 : 3000);
  }

  /* ---------- pieces ---------- */
  const ICON = {
    good: '<path fill="currentColor" d="M8 0a8 8 0 100 16A8 8 0 008 0zm-1 11.4L3.6 8 5 6.600 7 8.600l4-4L12.400 6z"/>',
    soon: '<path fill="currentColor" d="M8 0a8 8 0 100 16A8 8 0 008 0zm1 8.600L12 10.400l-.9 1.500L7.200 9.500V3.500H9z"/>',
    overdue: '<path fill="currentColor" d="M8 0l8 15H0zM7.100 5v5h1.800V5zm0 6.200V13h1.800v-1.800z"/>',
    unknown: '<path fill="currentColor" d="M8 0a8 8 0 100 16A8 8 0 008 0zM4 7h8v2H4z"/>'
  };
  const icon = s => '<svg class="ic ' + s + '" viewBox="0 0 16 16" aria-hidden="true">' + ICON[s] + '</svg>';
  const WORD = { overdue: 'Overdue', soon: 'Due Soon', good: 'Good', unknown: 'Needs date' };
  const pill = s => '<span class="pill ' + s + '">' + icon(s) + WORD[s] + '</span>';
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  function left(r) {
    if (r.status === 'unknown') return 'No install date';
    if (r.lightDue && r.estStatus !== 'overdue') return 'Unit light says replace';
    if (r.lightHold) return 'Estimate passed, light still OK';
    if (r.daysLeft === null) return 'No limit set';
    return r.daysLeft > 0 ? plural(r.daysLeft, 'day') + ' left' : r.daysLeft === 0 ? 'Due today' : plural(-r.daysLeft, 'day') + ' overdue';
  }
  function extra(r) {
    const x = [];
    if (r.gallonsLeft !== undefined) x.push(int(r.gallonsLeft) + ' gal capacity left');
    if (r.hoursLeft !== undefined && r.status !== 'unknown') x.push(int(r.hoursLeft) + ' run-hours left');
    return x.join(' · ');
  }
  const bar = r => {
    const p = Math.round(r.used * 100);
    return '<div class="bar ' + r.status + '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.min(100, p) + '" aria-label="' + esc(r.item.name) + ' life used"><i style="width:' + Math.min(100, Math.max(p, 2)) + '%"></i></div>';
  };
  const seg = (act, id, cur, opts, label) => '<div class="seg" role="group" aria-label="' + esc(label) + '">' + opts.map(o =>
    '<button data-act="' + act + '" data-id="' + esc(id) + '" data-v="' + o[0] + '" aria-pressed="' + (String(cur) === o[0]) + '">' + o[1] + '</button>').join('') + '</div>';
  const SEG = [['off', 'Off'], ['1', '1'], ['2', '2'], ['3', 'Max'], ['auto', 'Auto']];
  const speedSeg = u => {
    const x = E.at(u.usage, E.dn(day()));
    return (x.night ? '<small>Day</small>' : '') + seg('speed', u.id, x.speed, SEG, u.name + ' fan speed') +
      (x.night ? '<small style="display:block;margin-top:8px">Overnight, ' + r1(x.nightHours) + ' h</small>' + seg('night', u.id, x.night, SEG, u.name + ' overnight fan speed') : '');
  };
  const find = id => { for (const u of S.units) { const i = u.items.find(x => x.id === id); if (i) return { unit: u, item: i }; } return null; };
  const unitOf = id => S.units.find(u => u.id === id);

  /* ---------- status tab ---------- */
  function viewStatus() {
    const all = E.evaluateAll(S, day()), main = all.filter(r => r.item.kind !== 'wash').sort(E.byDue), wash = all.filter(r => r.item.kind === 'wash').sort(E.byDue);
    const count = s => main.filter(r => r.status === s).length;
    let h = '<div class="head"><h1>Filters</h1><button class="primary" data-act="ai">Copy AI Check-In</button></div>' + backupNag();
    h += '<div class="tiles">' + ['overdue', 'soon', 'good'].map(s => '<div class="tile"><b>' + count(s) + '</b><span>' + icon(s) + WORD[s] + '</span></div>').join('') + '</div>';
    if (count('unknown')) h += '<div class="note">' + plural(count('unknown'), 'filter') + ' at the bottom of this list need an install date. Tap “Set date” and enter your best guess.</div>';
    h += tweaks() + '<h2>Due soonest</h2>' + main.map(card).join('');
    if (wash.length) h += '<h2>Pre-filter cleaning</h2><div class="card">' + wash.map((r, i) =>
      '<div class="row"' + (i ? ' style="border-top:1px solid var(--line);margin-top:10px;padding-top:10px"' : '') + '><div class="grow"><h3>' + esc(r.unit.name) + '</h3><small>' +
      (r.status === 'unknown' ? 'Never logged' : left(r).replace('left', 'until next cleaning')) + '</small></div>' + (r.status === 'unknown' ? '' : pill(r.status)) +
      '<button data-act="cleaned" data-id="' + esc(r.item.id) + '" aria-label="Mark ' + esc(r.unit.name) + ' pre-filter cleaned">Cleaned</button></div>').join('') + '</div>';
    return h;
  }
  function card(r) {
    const id = esc(r.item.id), un = r.status === 'unknown';
    return '<article class="card"><div class="row"><div class="grow"><h3>' + esc(r.item.name) + '</h3><small>' + esc(r.unit.name) + '</small></div>' + pill(r.status) + '</div>' +
      (un ? '' : bar(r)) + '<div class="row"><span class="big">' + left(r) + '</span><span class="sub">' + (r.due === null ? '' : (r.item.approx ? '≈ ' : '') + E.fmt(E.iso(r.due))) + '</span></div>' +
      (extra(r) || r.today !== null ? '<small>' + [extra(r), r.today !== null ? 'load × ' + r.today.toFixed(2) + ' today' : ''].filter(Boolean).join(' · ') + '</small>' : '') +
      '<div class="btns"><button data-act="why" data-id="' + id + '">' + (un ? 'Details' : 'Why this date?') + '</button>' +
      (un ? '<button class="primary" data-act="edit-item" data-id="' + id + '">Set date</button>' : '<button class="primary" data-act="replace" data-id="' + id + '">Mark Replaced</button>') + '</div></article>';
  }
  function tweaks() {
    const n = E.dn(day()), t = [], water = S.units.some(u => u.type === 'water');
    for (const u of S.units) {
      if (u.type === 'air') {
        const b = E.airDay(u, n).boost;
        t.push('<div class="tweak"><div class="row"><h3 class="grow">' + esc(u.name) + '</h3><button class="link" data-act="boost" data-id="' + esc(u.id) + '">+1 h at Max' + (b ? ' (' + r1(b) + ' h today)' : '') + '</button></div>' + speedSeg(u) + '</div>');
      } else if (u.type === 'hvac') {
        const x = E.at(u.usage, n);
        t.push('<div class="tweak"><h3>' + esc(u.name) + ' fan</h3>' + seg('fan', u.id, x.fan, [['auto', 'Auto'], ['circ', 'Circulate ' + r1(x.min) + ' min/h'], ['on', 'On']], 'HVAC fan mode') + '</div>');
      }
    }
    if (water) {
      const g = E.waterBase(E.at(S.water, n)), ex = E.gallonsOn(S, n) - g;
      t.push('<div class="tweak row"><div class="grow"><h3>Filtered water</h3><small>gallons per day</small></div><div class="step"><button data-act="water" data-v="-0.5" aria-label="Less water">−</button><output>' + r1(g) + ' gal</output><button data-act="water" data-v="0.5" aria-label="More water">+</button></div></div>' +
        '<div class="row"><small class="grow">Guests or a big batch? Count it for today only.' + (ex > 0.01 ? ' Today: +' + r1(ex) + ' gal.' : '') + '</small><button class="link" data-act="water-extra">+1 gal today</button></div>');
    }
    if (S.units.some(u => u.type !== 'water')) t.push('<div class="tweak row"><small class="grow">Wildfire smoke, renovation dust or burnt dinner?</small><button data-act="event">Log event</button></div>');
    return '<details class="card" id="tweaks"' + (tweaksOpen ? ' open' : '') + '><summary>Quick usage tweaks</summary><small>Changes count from today. Past usage stays as it was.</small>' + t.join('') + '</details>';
  }
  function backupNag() {
    const m = S.meta, age = m.lastBackup ? E.dn(day()) - E.dn(m.lastBackup) : null;
    if (!m.changes || (age !== null && age < 30)) return '';
    return '<div class="note row"><span class="grow">' + (age === null ? 'You haven’t backed up on this phone yet.' : 'Last backup was ' + age + ' days ago.') + '</span><button data-act="export">Back up</button></div>';
  }

  /* ---------- equipment tab ---------- */
  function viewEquip() {
    const res = {}; E.evaluateAll(S, day()).forEach(r => { res[r.item.id] = r; });
    const items = u => u.items.map(i => {
      const r = res[i.id];
      return '<div class="item row"><div class="grow"><b>' + esc(i.name) + '</b><br><small>' + [i.part, i.kind === 'wash' ? 'clean every ' + E.monthsToDays(i.capMonths) + ' days' :
        [i.baseGal ? int(i.baseGal) + ' gal' : '', i.baseMonths ? i.baseMonths + ' mo rated' : i.capMonths ? i.capMonths + ' mo' : ''].filter(Boolean).join(' or ')].filter(Boolean).map(esc).join(' · ') +
        '<br>' + (i.installed ? (i.kind === 'wash' ? 'Cleaned ' : 'Installed ') + (i.approx ? '≈ ' : '') + E.fmt(i.installed) : 'No date set') + '</small></div>' +
        (r.status === 'unknown' ? '' : icon(r.status)) + '<button data-act="edit-item" data-id="' + esc(i.id) + '" aria-label="Edit ' + esc(i.name) + '">Edit</button></div>';
    }).join('');
    let h = '<div class="head"><h1>Equipment</h1></div><h2>Air purifiers</h2>';
    for (const z of S.zones) {
      const a = E.ach(z, S, day());
      h += '<div class="card"><div class="row"><div class="grow"><h3>' + esc(z.name) + '</h3><small>' + int(z.sqft) + ' sq ft × ' + r1(z.ceil) + ' ft</small></div><button data-act="edit-zone" data-id="' + esc(z.id) + '" aria-label="Edit room ' + esc(z.name) + '">Edit room</button></div>';
      if (a.units.length) {
        h += '<div class="row" style="margin:12px 0"><div><div class="ach">' + r1(a.now) + ' ACH</div><small>air changes per hour ' + (a.split ? 'by day' : 'now') + '</small></div><div style="text-align:right">' + (a.split ? '<b>' + r1(a.night) + '</b> <small>overnight</small><br>' : '') + '<b>' + r1(a.max) + '</b> <small>at Max</small></div></div>' +
          '<div class="note">' + (a.now >= 4.8 ? 'Above the common 4.8 ACH target used for “covers X sq ft” ratings.' : 'Below the common 4.8 ACH target used for “covers X sq ft” ratings.' + (a.max < 4.8 ? ' Even Max doesn’t reach it here.' : '')) +
          ' Math: ' + r1(a.cfm) + ' CFM × 60 ÷ ' + int(a.vol) + ' cu ft.' + (Math.abs(a.avg - a.now) > 0.05 ? ' 24-hour average: ' + r1(a.avg) + '.' : '') + ' Calculated, not measured.</div>';
      } else h += '<p class="sub">No purifier in this room.</p>';
      for (const x of a.units) h += '<div class="item"><div class="row"><div class="grow"><h3>' + esc(x.unit.name) + '</h3><small>' + esc(x.unit.model) + ' · CADR ' + int(x.max) + ' · ' + r1(x.cfm) + ' CFM ' + (x.split ? 'by day' : 'now') + ' · ' + r1(x.hours) + ' h/day</small></div><button data-act="edit-unit" data-id="' + esc(x.unit.id) + '" aria-label="Edit ' + esc(x.unit.name) + '">Edit</button></div>' + speedSeg(x.unit) + '<div style="margin-top:12px">' + items(x.unit) + '</div></div>';
      h += '</div>';
    }
    h += '<div class="btns"><button data-act="add-unit"' + (S.zones.length ? '' : ' disabled') + '>Add purifier</button><button data-act="add-zone">Add room</button></div>';
    for (const u of S.units.filter(x => x.type !== 'air')) {
      const x = u.type === 'hvac' && E.at(u.usage, E.dn(day()));
      h += '<h2>' + (u.type === 'hvac' ? 'HVAC' : 'Water filters') + '</h2><div class="card"><div class="row"><div class="grow"><h3>' + esc(u.name) + '</h3><small>' +
        (x ? esc(u.size) + ' · MERV ' + u.merv + ' · fan ' + (x.fan === 'circ' ? r1(x.min) + ' min/hour' : x.fan) : esc(u.model) + '<br>Listed in the order water flows. A late stage adds wear to the ones after it.') +
        '</small></div><button data-act="edit-unit" data-id="' + esc(u.id) + '" aria-label="Edit ' + esc(u.name) + '">Edit</button></div>' + items(u) + '</div>';
    }
    return h;
  }

  /* ---------- history tab ---------- */
  function viewHistory() {
    const list = S.history.filter(h => histFilter === 'all' || h.system === histFilter).sort((a, b) => a.replaced < b.replaced ? 1 : -1);
    let h = '<div class="head"><h1>History</h1></div>' + seg('hist', '', histFilter, [['all', 'All'], ['air', 'Air'], ['hvac', 'HVAC'], ['water', 'Water']], 'Filter history by system');
    if (!list.length) return h + '<div class="card" style="margin-top:12px"><h3>Nothing logged yet</h3><p class="sub">When you tap Mark Replaced, the date, actual lifespan, cost and notes land here.</p></div>';
    const by = {};
    list.forEach(e => { const k = e.itemId || e.itemName, g = by[k] = by[k] || { name: e.itemName, unit: e.unitName, n: 0, days: [], cost: 0 }; g.n++; if (e.days !== null) g.days.push(e.days); g.cost += e.cost || 0; });
    const total = list.reduce((a, e) => a + (e.cost || 0), 0);
    h += '<div class="card" style="margin-top:12px"><table><thead><tr><th>Filter</th><th class="n">Times</th><th class="n">Avg life</th><th class="n">Spent</th></tr></thead><tbody>' + Object.values(by).map(g =>
      '<tr><td>' + esc(g.name) + '<br><small>' + esc(g.unit) + '</small></td><td class="n">' + g.n + '</td><td class="n">' + (g.days.length ? int(g.days.reduce((a, b) => a + b, 0) / g.days.length) + ' d' : '–') + '</td><td class="n">' + (g.cost ? '$' + g.cost.toFixed(2) : '–') + '</td></tr>').join('') + '</tbody></table>' +
      (total ? '<p class="row"><b>Total</b><b>$' + total.toFixed(2) + '</b></p>' : '') + '</div>';
    return h + list.map(e => '<article class="card"><div class="row"><div class="grow"><h3>' + esc(e.itemName) + '</h3><small>' + esc(e.unitName) + '</small></div><button data-act="edit-hist" data-id="' + esc(e.id) + '" aria-label="Edit entry for ' + esc(e.itemName) + '">Edit</button></div>' +
      '<p><b>' + E.fmt(e.replaced) + '</b>' + (e.days !== null ? ' · lasted ' + (e.approx ? '≈ ' : '') + plural(e.days, 'day') : ' · lifespan unknown') + (e.cost !== null ? ' · $' + e.cost.toFixed(2) : '') + '</p>' +
      '<small>' + [e.usedPct !== null ? e.usedPct + '% of estimated life used' : '', e.gallons ? int(e.gallons) + ' gal' : '', e.hours ? int(e.hours) + ' run-hours' : ''].filter(Boolean).join(' · ') + '</small>' + (e.notes ? '<p>' + esc(e.notes) + '</p>' : '') + '</article>').join('');
  }

  /* ---------- settings tab ---------- */
  function viewSettings() {
    const n = E.dn(day()), w = E.at(S.water, n), env = E.at(S.env, n), m = S.meta;
    const row = (t, d, act) => '<div class="card row"><div class="grow"><h3>' + t + '</h3><small>' + d + '</small></div><button data-act="' + act + '" aria-label="Edit ' + t + '">Edit</button></div>';
    const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    return '<div class="head"><h1>Settings</h1></div>' +
      '<div class="card"><h3>Your data</h3><p class="sub">Everything is stored only on this device. Nothing is uploaded or synced. ' + (m.lastBackup ? 'Last backup: ' + E.fmt(m.lastBackup) + '.' : 'No backup yet.') + '</p>' +
      '<button class="primary wide" data-act="export">Export backup (JSON)</button><div class="btns"><button data-act="import">Import file</button><button data-act="paste">Paste backup</button></div>' +
      (read(PREV) ? '<button class="link" data-act="restore-prev">Restore data from before the last import</button>' : '') + '</div>' +
      (installed ? '' : '<div class="note"><b>Add this to your home screen.</b> In Safari, tap Share, then Add to Home Screen. Otherwise Safari can delete the data after about 7 days without a visit. The home screen app keeps its own data, so export here first and import there.</div>') +
      '<h2>Household</h2>' +
      row('Filtered water use', r1(E.waterBase(w)) + ' gal/day: ' + esc(E.waterParts(w).map(p => p[0]).join(', ')), 'edit-water') +
      row('Pets and cooking', plural(env.pets, 'pet') + ', ' + E.COOKING[env.cooking][1], 'edit-env') +
      row('Seasons and fireplace', 'Burn months: ' + (E.MONTHS.filter((_, i) => S.fireMonths[i]).join(', ') || 'none'), 'edit-season') +
      row('Heating and cooling hours', (S.heat === 'heatpump' ? 'Heat pump' : 'Furnace') + ', ' + r1(S.hvacHours[new Date().getMonth()]) + ' h/day this month', 'edit-hvac') +
      row('Alerts and engine', 'Due Soon at ' + S.soonDays + ' days or ' + S.soonPct + '% left, whichever comes first', 'edit-alerts') +
      (S.events.length ? '<h2>Smoke and dust events</h2><div class="card">' + S.events.map(e => '<div class="item row"><div class="grow"><b>' + esc(e.label || 'Event') + '</b><br><small>' + E.fmt(e.from) + ' to ' + E.fmt(e.to) + ', load × ' + e.mult + '</small></div><button class="danger" data-act="del-event" data-id="' + esc(e.id) + '">Delete</button></div>').join('') + '</div>' : '') +
      '<h2>How far to trust this</h2><div class="card"><p>Rated lives and CADR come from manufacturer or retailer pages. The usage multipliers (pets, cooking, fireplace, season, stage delays) are reasonable estimates, not published figures. You can edit rated lives, airflow, water use, seasons and run hours. The pet, cooking and fireplace percentages are fixed.</p><p>Fan airflow at Speed 1 is about 33% of Max based on an independent test of one Coway model. Speed 2 and Auto are guesses.</p><p class="sub">No app can detect a spent filter. If a unit’s own light, water taste, odor or airflow says otherwise, believe that.</p></div>' +
      '<button class="danger wide" data-act="reset">Erase all data</button>';
  }

  function viewWelcome() {
    return '<div class="stack" style="padding-top:8vh"><h1>Filter Tracker</h1><p>Tracks when your air, HVAC and water filters need replacing, based on how you actually use them. Data stays on this device.</p>' +
      (corrupt ? '<div class="note"><b>Your saved data couldn’t be read.</b> It hasn’t been deleted. Import your latest backup, or copy the raw data first.<p><button data-act="copy-raw">Copy raw data</button></p></div>' : '') +
      (navigator.standalone === false ? '<div class="note"><b>On iPhone, install first.</b> Tap Share, then Add to Home Screen, and open it from there before you import. The home screen app keeps its own separate data.</div>' : '') +
      '<button class="primary wide" data-act="import">Import setup or backup file</button><button class="wide" data-act="paste">Paste setup text</button><button class="wide" data-act="start">Start from a blank template</button></div>';
  }

  /* ---------- render ---------- */
  const TABS = {
    status: ['Status', viewStatus, '<path d="M4 19h4v-6H4zm6 0h4V5h-4zm6 0h4v-9h-4z"/>'],
    equip: ['Equipment', viewEquip, '<path d="M3 5h18l-7 8.500V20l-4-2v-4.500z"/>'],
    history: ['History', viewHistory, '<path d="M12 3a9 9 0 109 9 9 9 0 00-9-9zm1 9.600l3.500 2-1 1.700L11 13.700V7h2z"/>'],
    settings: ['Settings', viewSettings, '<path d="M4 6h9v2H4zm13 0h3v2h-3zM14 4h2v6h-2zM4 16h3v2H4zm7 0h9v2h-9zM8 14h2v6H8z"/>']
  };
  function render(top) {
    nav.hidden = !S;
    if (!S) { app.innerHTML = viewWelcome(); return; }
    app.innerHTML = TABS[tab][1]();
    nav.innerHTML = Object.keys(TABS).map(k => '<button data-act="tab" data-v="' + k + '"' + (k === tab ? ' aria-current="page"' : '') + '><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + TABS[k][2] + '</svg>' + TABS[k][0] + '</button>').join('');
    if (top) scrollTo(0, 0);
  }

  /* ---------- sheets and forms ---------- */
  function open(title, html) {
    sheet.innerHTML = '<div class="sheet-in"><div class="sheet-head"><h2 id="sheet-title">' + esc(title) + '</h2><button data-act="close">Close</button></div>' + html + '</div>';
    if (!sheet.open) sheet.showModal();
    sheet.scrollTop = 0; document.body.classList.add('lock');
  }
  function close() { if (sheet.open) sheet.close(); }
  sheet.addEventListener('close', () => { document.body.classList.remove('lock'); document.body.appendChild(toastEl); formSave = null; sheet.innerHTML = ''; });
  sheet.addEventListener('click', e => { if (e.target === sheet) close(); });

  /* field: [key, label, type, value, opts] ; types: text number date select check area months monthchecks html */
  function field(f) {
    const [k, label, type, v, o = {}] = f, help = o.help ? '<small>' + esc(o.help) + '</small>' : '';
    if (type === 'html') return label;
    if (type === 'check') return '<label class="c"><input type="checkbox" name="' + k + '"' + (v ? ' checked' : '') + '><span>' + esc(label) + help + '</span></label>';
    if (type === 'select') return '<label class="f">' + esc(label) + help + '<select name="' + k + '">' + o.opts.map(x => '<option value="' + esc(x[0]) + '"' + (String(x[0]) === String(v) ? ' selected' : '') + '>' + esc(x[1]) + '</option>').join('') + '</select></label>';
    if (type === 'area') return '<label class="f">' + esc(label) + help + '<textarea name="' + k + '" maxlength="1000">' + esc(v) + '</textarea></label>';
    if (type === 'months') return '<p><b>' + esc(label) + '</b><br>' + help + '</p><div class="months">' + E.MONTHS.map((m, i) => '<label>' + m + '<input name="' + k + i + '" data-req="1" type="number" inputmode="decimal" step="any" min="' + o.min + '" max="' + o.max + '" value="' + v[i] + '"></label>').join('') + '</div>';
    if (type === 'monthchecks') return '<p><b>' + esc(label) + '</b><br>' + help + '</p><div class="months">' + E.MONTHS.map((m, i) => '<label class="c"><input type="checkbox" name="' + k + i + '"' + (v[i] ? ' checked' : '') + '>' + m + '</label>').join('') + '</div>';
    const num = type === 'number';
    return '<label class="f">' + esc(label) + help + '<input name="' + k + '" type="' + type + '"' + (num ? ' inputmode="decimal" step="any" min="' + (o.min === undefined ? 0 : o.min) + '"' + (o.max ? ' max="' + o.max + '"' : '') : ' maxlength="200"') + (type === 'date' ? ' max="' + (o.max || day()) + '"' : '') + (o.req ? ' required' : '') + ' value="' + esc(v) + '"></label>';
  }
  function form(title, fields, onSave, btn, tail) {
    open(title, '<form id="form" novalidate>' + fields.map(field).join('') + '<button class="primary wide" type="submit">' + (btn || 'Save') + '</button></form>' + (tail || ''));
    formSave = () => {
      const el = $('#form'), out = {};
      for (const i of el.querySelectorAll('[data-req]')) if (i.value === '') i.required = true;
      if (!el.checkValidity()) { el.reportValidity(); return; }
      for (const f of fields) {
        const [k, , t] = f;
        if (t === 'html') continue;
        if (t === 'months') out[k] = E.MONTHS.map((_, i) => +el.elements[k + i].value);
        else if (t === 'monthchecks') out[k] = E.MONTHS.map((_, i) => el.elements[k + i].checked);
        else { const x = el.elements[k]; out[k] = t === 'check' ? x.checked : t === 'number' ? (x.value === '' ? null : +x.value) : x.value.trim(); }
      }
      if (onSave(out) !== false) close();
    };
  }
  sheet.addEventListener('submit', e => { e.preventDefault(); if (formSave) formSave(); });
  const RETRO = ['retro', 'This was already true in the past', 'check', false, { help: 'Recalculates since install. Leave off if the change starts today.' }];
  const FIRE = { opts: [['none', 'No fireplace nearby'], ['floor', 'Same open space'], ['near', 'Right next to it']] };

  const A = {
    close, tab: d => { tab = d.v; render(true); },
    start() { S = E.defaults(); save(); render(true); },
    speed(d) { const u = unitOf(d.id); commit(() => { u.usage = E.setLog(u.usage, day(), { speed: d.v }); }, u.name + ': ' + E.SPEEDS[d.v]); if (sheet.open) A.why({ id: sheet.dataset.item }); },
    night(d) { const u = unitOf(d.id); commit(() => { u.usage = E.setLog(u.usage, day(), { night: d.v }); }, u.name + ' overnight: ' + E.SPEEDS[d.v]); if (sheet.open) A.why({ id: sheet.dataset.item }); },
    boost(d) { const u = unitOf(d.id); if (E.airDay(u, E.dn(day())).boost >= 24) return; commit(() => { u.boosts.push({ d: day(), h: 1 }); }, 'Added 1 h at Max today'); },
    fan(d) { const u = unitOf(d.id); commit(() => { u.usage = E.setLog(u.usage, day(), { fan: d.v }); }, 'HVAC fan updated'); },
    water(d) {
      const now = Math.round(E.waterBase(E.at(S.water, E.dn(day()))) * 2) / 2;
      commit(() => { S.water = E.setLog(S.water, day(), { mode: 'manual', manual: Math.max(0, now + +d.v) }); }, 'Water use updated from today');
    },
    'water-extra'() { commit(() => { S.waterExtra.push({ d: day(), gal: 1 }); }, 'Added 1 gal today'); },
    hist: d => { histFilter = d.v; render(); },

    why(d) {
      const r = E.evaluateAll(S, day()).find(x => x.item.id === d.id); if (!r) return;
      sheet.dataset.item = d.id;
      const i = r.item, u = r.unit, id = esc(i.id);
      let h = '<p class="sub">' + esc(u.name) + '</p><div class="card"><div class="row"><span class="big">' + left(r) + '</span>' + pill(r.status) + '</div>' + (r.status === 'unknown' ? '' : bar(r) + '<small>' + Math.round(r.used * 100) + '% of life used' + (r.due !== null ? ' · estimated due ' + E.fmt(E.iso(r.due)) : '') + '</small>') + '</div>';
      if (r.steps.length) h += '<div class="card"><h3>How this was worked out</h3><ol class="steps">' + r.steps.map(s => '<li>' + esc(s) + '</li>').join('') + '</ol></div>';
      if (r.factors.length) h += '<div class="card"><h3>Today’s multiplier</h3><table><tbody>' + r.factors.map(f => '<tr><td>' + esc(f.label) + '<br><small>' + esc(f.why) + '</small></td><td class="n">' + (f.v === null ? '' : '× ' + f.v.toFixed(2)) + '</td></tr>').join('') + '<tr><td><b>Load today</b><br><small>above 1.00 uses the filter up faster than rated</small></td><td class="n"><b>× ' + r.today.toFixed(2) + '</b></td></tr></tbody></table></div>';
      if (r.notes.length) h += '<div class="note">' + r.notes.map(n => '<p>' + esc(n) + '</p>').join('') + '</div>';
      if (u.type === 'air') h += '<div class="card"><h3>Fan speed from today</h3>' + speedSeg(u) + '</div>';
      if (u.type !== 'hvac' && r.status !== 'unknown') h += '<div class="card"><h3>What does the unit’s own filter light say?</h3><small>If this stage has one, it overrides the estimate. An OK reading counts for 30 days.' + (i.light ? ' Last reading: ' + E.fmt(i.light.d) + '.' : '') + '</small>' +
        seg('light', i.id, i.light ? i.light.state : 'none', [['none', 'Not set'], ['ok', 'OK'], ['soon', 'Soon'], ['replace', 'Replace']], 'Filter light reading') + '</div>';
      h += '<div class="btns"><button data-act="edit-item" data-id="' + id + '">Edit specs</button><button class="primary" data-act="replace" data-id="' + id + '">Mark Replaced</button></div>';
      open(i.name, h);
    },
    light(d) { const f = find(d.id); commit(() => { f.item.light = d.v === 'none' ? null : { state: d.v, d: day() }; }, 'Light reading saved'); A.why({ id: d.id }); },

    replace(d) {
      const f = find(d.id);
      form('Mark Replaced', [
        ['', '<p><b>' + esc(f.item.name) + '</b><br><span class="sub">' + esc(f.unit.name) + (f.item.installed ? ' · installed ' + E.fmt(f.item.installed) : '') + '</span></p>', 'html'],
        ['date', 'Date replaced', 'date', day(), { req: true }],
        ['cost', 'Cost in dollars (optional)', 'number', ''],
        ['notes', 'Notes (optional)', 'area', '', { help: 'Anything odd? Very dirty, taste change, brand used…' }]
      ], o => commit(() => E.markReplaced(S, d.id, o), 'Logged. ' + f.item.name + ' reset.'), 'Mark Replaced');
    },
    cleaned(d) { commit(() => E.markReplaced(S, d.id, { date: day() }), 'Pre-filter cleaning logged'); },

    'edit-item'(d) {
      const { unit: u, item: i } = find(d.id), wash = i.kind === 'wash', water = u.type === 'water';
      const F = [['name', 'Name', 'text', i.name, { req: true }], ['installed', wash ? 'Last cleaned' : 'Installed on', 'date', i.installed || '', { help: 'A best guess is fine.' }],
        ['approx', 'This date is approximate', 'check', i.approx]];
      if (!wash) F.push(['part', 'Part number (optional)', 'text', i.part]);
      if (wash) F.push(['days', 'Clean every (days)', 'number', E.monthsToDays(i.capMonths), { req: true, min: 3, max: 365 }]);
      else {
        if (water) F.push(['baseGal', 'Rated gallons', 'number', i.baseGal === null ? '' : i.baseGal, { min: 1, help: 'Leave empty if the maker gives none.' }]);
        else F.push(['baseMonths', 'Rated life in months', 'number', i.baseMonths === null ? '' : i.baseMonths, { min: 0.5, max: 120, help: 'At typical use. The multipliers adjust this. Leave empty for a fixed schedule.' }]);
        F.push(['capMonths', 'Never longer than (months)', 'number', i.capMonths === null ? '' : i.capMonths, { req: true, min: 0.5, max: 120, help: 'Hard calendar limit, however light the use.' }]);
      }
      F.push(['note', 'Note (optional)', 'area', i.note]);
      form('Edit filter', F, o => commit(() => {
        if (wash) { o.capMonths = o.days * 12 / 365; delete o.days; }
        o.installed = o.installed || null; if (!o.installed) o.approx = false;
        if (o.installed !== i.installed) o.light = null;
        Object.assign(i, o);
      }, 'Saved'));
    },
    'edit-unit'(d) {
      const u = unitOf(d.id);
      if (u.type === 'water') return form('Edit water system', [['name', 'Name', 'text', u.name, { req: true }], ['model', 'Models', 'text', u.model]], o => commit(() => Object.assign(u, o), 'Saved'));
      const now = E.at(u.usage, E.dn(day()));
      if (u.type === 'hvac') return form('Edit HVAC', [
        ['name', 'Name', 'text', u.name, { req: true }], ['size', 'Filter size', 'text', u.size],
        ['merv', 'MERV rating', 'number', u.merv, { req: true, min: 1, max: 20, help: '1-inch filters usually last 1–3 months, 4–5 inch ones about 6. Set the rated life on the filter itself.' }],
        ['fan', 'Fan mode', 'select', now.fan, { opts: [['auto', 'Auto (only with heating/cooling)'], ['circ', 'Circulate'], ['on', 'Always on']] }],
        ['min', 'Circulate minutes per hour', 'number', now.min, { req: true, max: 60 }], ['fire', 'Fireplace', 'select', u.fire, FIRE],
        ['refHours', 'Average blower hours per day behind the rated life', 'number', u.refHours, { req: true, min: 0.5, max: 24, help: 'Assumption. Higher means a longer estimate.' }], RETRO
      ], o => commit(() => { u.usage = E.setLog(u.usage, day(), { fan: o.fan, min: o.min }, o.retro); ['name', 'size', 'merv', 'fire', 'refHours'].forEach(k => { u[k] = o[k]; }); }, 'Saved'));
      form('Edit purifier', [
        ['name', 'Name', 'text', u.name, { req: true }], ['model', 'Model', 'text', u.model],
        ['zoneId', 'Room', 'select', u.zoneId, { opts: S.zones.map(z => [z.id, z.name]) }],
        ['cadr', 'CADR at Max (CFM, smoke)', 'number', u.cadr, { req: true, max: 3000 }],
        ['speed', 'Usual fan speed', 'select', now.speed, { opts: ['1', '2', '3', 'auto', 'off'].map(k => [k, E.SPEEDS[k]]) }],
        ['night', 'Overnight speed', 'select', now.night || 'same', { opts: [['same', 'Same as usual']].concat(['1', '2', '3', 'auto', 'off'].map(k => [k, E.SPEEDS[k]])) }],
        ['nightHours', 'Overnight hours', 'number', now.nightHours, { req: true, max: 24, help: 'Used only when the overnight speed is different.' }],
        ['hours', 'Total hours per day', 'number', now.hours, { req: true, max: 24 }], RETRO,
        ['kitchen', 'Open to the kitchen', 'check', u.kitchen], ['fire', 'Fireplace', 'select', u.fire, FIRE],
        ['', '<h2>Assumptions</h2><p class="sub">Airflow as a percentage of Max.</p><div class="grid2">', 'html'],
        ['f1', 'Speed 1 (%)', 'number', Math.round(u.frac[1] * 100), { req: true, max: 100 }], ['f2', 'Speed 2 (%)', 'number', Math.round(u.frac[2] * 100), { req: true, max: 100 }],
        ['f3', 'Max (%)', 'number', Math.round(u.frac[3] * 100), { req: true, max: 100 }], ['fa', 'Auto average (%)', 'number', Math.round(u.frac.auto * 100), { req: true, max: 100 }], ['', '</div>', 'html'],
        ['refHours', 'Full-speed hours per day behind the rated life', 'number', u.refHours, { req: true, min: 0.5, max: 24, help: 'Assumption: 8. Higher means a longer estimate.' }]
      ], o => commit(() => {
        u.usage = E.setLog(u.usage, day(), { speed: o.speed, hours: o.hours, night: o.night === 'same' ? null : o.night, nightHours: o.nightHours }, o.retro);
        ['name', 'model', 'zoneId', 'cadr', 'kitchen', 'fire', 'refHours'].forEach(k => { u[k] = o[k]; });
        u.frac = { 1: o.f1 / 100, 2: o.f2 / 100, 3: o.f3 / 100, auto: o.fa / 100 };
      }, 'Saved'), 'Save', '<button class="danger wide" style="margin-top:12px" data-act="del-unit" data-id="' + esc(u.id) + '">Remove this purifier</button>');
    },
    'add-unit'() {
      form('Add purifier', [['model', 'Model', 'select', 'Other', { opts: Object.keys(E.CATALOG).map(k => [k, k]), help: 'Pick Other to enter your own specs afterward.' }],
        ['name', 'Name', 'text', '', { req: true }], ['zoneId', 'Room', 'select', '', { opts: S.zones.map(z => [z.id, z.name]) }]],
        o => { const u = E.newPurifier(o.model, o.name, o.zoneId); u.usage[0].d = day(); commit(() => S.units.push(u), 'Purifier added'); }, 'Add');
    },
    'del-unit'(d) { const u = unitOf(d.id); if (confirm('Remove ' + u.name + '? Its replacement history is kept.')) { close(); commit(() => { S.units = S.units.filter(x => x !== u); }, 'Removed'); } },
    'edit-zone'(d) {
      const z = S.zones.find(x => x.id === d.id), used = S.units.some(u => u.zoneId === z.id);
      form('Edit room', zoneFields(z), o => commit(() => Object.assign(z, o), 'Saved'), 'Save', used ? '' : '<button class="danger wide" style="margin-top:12px" data-act="del-zone" data-id="' + esc(z.id) + '">Remove this room</button>');
    },
    'add-zone'() { form('Add room', zoneFields({ name: '', sqft: '', ceil: 8 }), o => commit(() => S.zones.push(Object.assign({ id: E.uid() }, o)), 'Room added'), 'Add'); },
    'del-zone'(d) { close(); commit(() => { S.zones = S.zones.filter(z => z.id !== d.id); }, 'Room removed'); },

    'edit-hist'(d) {
      const e = S.history.find(x => x.id === d.id);
      form('Edit entry', [['', '<p><b>' + esc(e.itemName) + '</b><br><span class="sub">' + E.fmt(e.replaced) + '</span></p>', 'html'], ['cost', 'Cost in dollars', 'number', e.cost === null ? '' : e.cost], ['notes', 'Notes', 'area', e.notes]],
        o => commit(() => Object.assign(e, o), 'Saved'), 'Save', '<button class="danger wide" style="margin-top:12px" data-act="del-hist" data-id="' + esc(e.id) + '">Delete entry</button><p class="sub">Deleting an entry doesn’t change the current install date.</p>');
    },
    'del-hist'(d) { close(); commit(() => { S.history = S.history.filter(x => x.id !== d.id); }, 'Entry deleted'); },

    event() {
      form('Log smoke or dust event', [['label', 'What happened', 'text', 'Wildfire smoke', { req: true }], ['from', 'First day', 'date', day(), { req: true, max: '2099-12-31' }], ['to', 'Last day', 'date', day(), { req: true, max: '2099-12-31' }],
        ['mult', 'How heavy', 'select', '2', { opts: [['1.5', 'Light, × 1.5'], ['2', 'Heavy, × 2'], ['3', 'Severe, × 3']], help: 'Applies to every air and HVAC filter on those days.' }]],
        o => { if (o.to < o.from) { alert('The last day is before the first day.'); return false; } return commit(() => S.events.push({ id: E.uid(), label: o.label, from: o.from, to: o.to, mult: +o.mult }), 'Event logged'); }, 'Log event');
    },
    'del-event'(d) { commit(() => { S.events = S.events.filter(e => e.id !== d.id); }, 'Event deleted'); },

    'edit-water'() {
      const w = E.at(S.water, E.dn(day())), N = (k, l, h) => [k, l, 'number', w[k], { req: true, help: h }];
      form('Filtered water use', [['mode', 'How to count', 'select', w.mode, { opts: [['calc', 'Estimate from household'], ['manual', 'I know my gallons per day']] }], N('manual', 'My gallons per day', 'Used only with “I know my gallons”.'),
        ['', '<h2>Household estimate</h2><div class="grid2">', 'html'], N('adults', 'Adults', '0.6 gal each'), N('kids', 'Children', '0.3 gal each'), N('petLbs', 'Total pet weight (lb)', '1 oz per lb'), N('cooking', 'Cooking (gal/day)'), N('ice', 'Ice (gal/day)'), N('other', 'Other (gal/day)'), ['', '</div>', 'html'], RETRO],
        o => { const retro = o.retro; delete o.retro; return commit(() => { S.water = E.setLog(S.water, day(), o, retro); }, 'Saved'); });
    },
    'edit-env'() {
      const e = E.at(S.env, E.dn(day()));
      form('Pets and cooking', [['pets', 'Shedding pets', 'number', e.pets, { req: true, max: 20, help: '+10% filter load each.' }], ['cooking', 'Cooking', 'select', e.cooking, { opts: Object.keys(E.COOKING).map(k => [k, E.COOKING[k][1][0].toUpperCase() + E.COOKING[k][1].slice(1) + ' (× ' + E.COOKING[k][0].toFixed(2) + ')']), help: 'Applies to purifiers open to the kitchen.' }], RETRO],
        o => commit(() => { S.env = E.setLog(S.env, day(), { pets: o.pets, cooking: o.cooking }, o.retro); }, 'Saved'));
    },
    'edit-season'() {
      form('Seasons and fireplace', [['fireMonths', 'Fireplace burn months', 'monthchecks', S.fireMonths, { help: 'Adds 25% next to the fireplace, 10% in the same space.' }], ['season', 'Outdoor dust and pollen', 'months', S.season, { min: 0.1, max: 5, help: '1 is normal. These are estimates.' }], ['', '<p></p>', 'html']],
        o => commit(() => Object.assign(S, o), 'Saved'));
    },
    'edit-hvac'() {
      form('Heating and cooling hours', [['heat', 'Heating type', 'select', S.heat, { opts: [['heatpump', 'Heat pump (longer, gentler runs)'], ['furnace', 'Furnace, gas or electric resistance']], help: 'Changing this refills the table below.' }],
        ['hvacHours', 'Hours running per day', 'months', S.hvacHours, { min: 0, max: 24, help: 'Heating or cooling only. Your thermostat app may show the real numbers.' }], ['', '<p></p>', 'html']],
        o => commit(() => Object.assign(S, o), 'Saved'));
      $('#form').elements.heat.onchange = e => E.HVAC_HOURS[e.target.value].forEach((v, i) => { $('#form').elements['hvacHours' + i].value = v; });
    },
    'edit-alerts'() {
      form('Alerts and engine', [['soonDays', 'Due Soon: days before', 'number', S.soonDays, { req: true, max: 365 }], ['soonPct', 'Due Soon: % of life left', 'number', S.soonPct, { req: true, max: 90, help: 'Whichever comes first.' }],
        ['dep', 'Extra wear from an overdue upstream water stage (%)', 'number', Math.round(S.depPenalty * 100), { req: true, max: 200 }]],
        o => commit(() => { S.soonDays = o.soonDays; S.soonPct = o.soonPct; S.depPenalty = o.dep / 100; }, 'Saved'));
    },

    ai() { copy(E.summary(S, day()), 'Copied. Paste it into Claude.'); },
    'copy-raw'() { copy(read(KEY) || '', 'Raw data copied'); },
    async export() {
      const name = 'filter-tracker-backup-' + day() + '.json', stamp = S.meta.changes;
      const text = JSON.stringify(Object.assign({}, S, { meta: { lastBackup: day(), changes: 0 } }), null, 2);
      const f = new File([text], name, { type: 'application/json' });
      const done = () => { S.meta.lastBackup = day(); S.meta.changes = Math.max(0, S.meta.changes - stamp); save(false); render(); toast('Backup created. Check that it saved.'); };
      if (/iPhone|iPad|Android/.test(navigator.userAgent) && navigator.canShare && navigator.canShare({ files: [f] })) {
        try { await navigator.share({ files: [f] }); done(); return; } catch (e) { if (e.name === 'AbortError') return; }
      }
      const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000); done();
    },
    import() { file.value = ''; file.click(); },
    paste() {
      open('Paste setup or backup', '<form id="form"><label class="f">Backup text<textarea name="t" style="min-height:200px" autocapitalize="off" autocorrect="off" spellcheck="false"></textarea></label><button class="primary wide">Import</button></form>');
      formSave = () => { if (restore($('#form').elements.t.value)) close(); };
    },
    'restore-prev'() { const p = read(PREV); if (p) restore(p); },
    reset() {
      if (!confirm('Erase everything on this device? Export a backup first if you might want it back.')) return;
      try { localStorage.removeItem(KEY); localStorage.removeItem(PREV); } catch (e) { /* nothing stored */ }
      S = null; corrupt = false; tab = 'status'; render(true);
    }
  };
  const zoneFields = z => [['name', 'Room name', 'text', z.name, { req: true }], ['sqft', 'Floor area (sq ft)', 'number', z.sqft, { req: true, min: 1, max: 20000, help: 'For open plans, count all the connected space.' }], ['ceil', 'Ceiling height (ft)', 'number', z.ceil, { req: true, min: 1, max: 40 }]];

  function restore(text) {
    let next;
    try { next = E.normalize(JSON.parse(text)); }
    catch (e) { alert(e instanceof SyntaxError ? 'That isn’t valid backup text. Make sure you copied all of it.' : e.message); return false; }
    const n = next.units.reduce((a, u) => a + u.items.length, 0);
    if (!confirm('Import ' + n + ' filters and ' + plural(next.history.length, 'history entry').replace('entrys', 'entries') + '?' + (S ? ' This replaces what’s on this device. You can restore the current data from Settings.' : ''))) return false;
    const cur = read(KEY);
    if (cur && !write(PREV, cur)) return false;
    S = next; corrupt = false; save(false); tab = 'status'; render(true); toast('Imported');
    return true;
  }
  file.addEventListener('change', async () => { if (file.files[0]) restore(await file.files[0].text()); });

  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); toast(msg); }
    catch (e) { open('Copy this text', '<p class="sub">Automatic copy was blocked. Select all and copy.</p><textarea readonly style="min-height:300px">' + esc(text) + '</textarea>'); }
  }

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (b && !b.disabled && A[b.dataset.act]) A[b.dataset.act](b.dataset);
  });
  document.addEventListener('toggle', e => { if (e.target.id === 'tweaks') tweaksOpen = e.target.open; }, true);
  window.addEventListener('storage', e => { if (e.key === KEY && !sheet.open) { load(); render(); } });
  /* An installed app can stay open for days; refresh the countdown when it comes back. */
  let shown = day();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && shown !== day()) { shown = day(); if (!sheet.open) render(); } });

  load(); render();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
