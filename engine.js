/* Filter life engine. Pure functions, no DOM, no network. Works in the browser (window.Engine) and in Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSION = 2;
  const DAY = 86400000;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const LIGHT_FRESH_DAYS = 30;
  const CLAMP = { air: [0.5, 2], hvac: [0.4, 2.5] };
  const COOKING = {
    none: [1, 'little cooking'], some: [1.05, 'cooking a few times a week'],
    hood: [1.1, 'daily cooking with a vent hood'], nohood: [1.2, 'daily cooking without a hood']
  };
  const FIRE = { none: 1, floor: 1.1, near: 1.25 };
  const MERV = { 8: 0.85, 10: 0.9, 11: 0.92, 12: 0.96, 13: 1, 14: 1.08, 15: 1.12, 16: 1.15 };
  // Typical heating + cooling blower hours per day, Jan..Dec (mid-Atlantic climate). Estimates, editable in the app.
  const HVAC_HOURS = {
    heatpump: [12, 11, 8, 4, 2, 5, 8, 7, 3, 3, 7, 11],
    furnace: [8, 7, 5, 2, 1.5, 5, 8, 7, 3, 2, 4, 7]
  };
  const SEASON = [1, 1, 1.05, 1.15, 1.15, 1.1, 1.05, 1.05, 1.1, 1.05, 1, 1];
  const SPEEDS = { 1: 'Speed 1', 2: 'Speed 2', 3: 'Max', auto: 'Auto', off: 'Off' };

  /* ---------- dates (calendar days, no time zones) ---------- */
  const isDate = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && iso(dn(s)) === s;
  function dn(s) { const p = s.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / DAY; }
  function iso(n) { const d = new Date(n * DAY); return isNaN(d) ? '' : d.toISOString().slice(0, 10); }
  function today() {
    const d = new Date(), p = x => String(x).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  const monthOf = n => new Date(n * DAY).getUTCMonth();
  const monthsToDays = m => Math.round(m * 365 / 12);
  function fmt(s) {
    if (!isDate(s)) return 'no date';
    const p = s.split('-');
    return MONTHS[+p[1] - 1] + ' ' + (+p[2]) + ', ' + p[0];
  }
  const r2 = x => (Math.round(x * 100) / 100).toFixed(2);
  const r1 = x => String(Math.round(x * 10) / 10);
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

  /* ---------- change logs: settings that apply from a date onward ---------- */
  function at(log, n) {
    let hit = log[0];
    for (const e of log) { if (dn(e.d) <= n) hit = e; else break; }
    return hit;
  }
  /* retro = "it was always like this": rewrites the past instead of only the future. */
  function setLog(log, day, patch, retro) {
    const next = Object.assign({}, at(log, dn(day)), patch);
    if (retro) return [Object.assign(next, { d: log[0].d })];
    const kept = log.filter(e => e.d < day);
    next.d = kept.length ? day : log[0].d < day ? log[0].d : day;
    return kept.concat(next);
  }

  /* ---------- daily usage ---------- */
  function waterParts(w) {
    if (w.mode === 'manual') return [['your measured figure', w.manual]];
    return [
      [w.adults + ' adult' + (w.adults === 1 ? '' : 's') + ' × 0.6', w.adults * 0.6],
      [w.kids + ' child' + (w.kids === 1 ? '' : 'ren') + ' × 0.3', w.kids * 0.3],
      [w.petLbs + ' lb of pets × 1 oz/lb', w.petLbs / 128],
      ['cooking', w.cooking], ['ice', w.ice], ['other', w.other]
    ].filter(p => p[1] > 0);
  }
  const waterBase = w => waterParts(w).reduce((a, p) => a + p[1], 0);
  function gallonsOn(s, n) {
    const extra = s.waterExtra.filter(e => dn(e.d) === n).reduce((a, e) => a + e.gal, 0);
    return waterBase(at(s.water, n)) + extra;
  }

  function airDay(unit, n) {
    const u = at(unit.usage, n);
    const boost = clamp(unit.boosts.filter(b => dn(b.d) === n).reduce((a, b) => a + b.h, 0), 0, 24);
    /* Max sessions replace daytime hours first, then overnight hours. */
    let nightH = u.night ? Math.min(u.nightHours, u.hours) : 0, dayH = u.hours - nightH;
    const over = Math.max(0, u.hours + boost - 24), cut = Math.min(over, dayH);
    dayH -= cut; nightH -= over - cut;
    const parts = [[u.speed, dayH], [u.night, nightH]].filter(p => p[0] && p[0] !== 'off' && p[1] > 0);
    return {
      parts, boost, hours: parts.reduce((a, p) => a + p[1], 0) + boost,
      eq: parts.reduce((a, p) => a + p[1] * unit.frac[p[0]], 0) + boost * unit.frac[3]
    };
  }
  const speedText = u => u.night ? SPEEDS[u.speed] + ' by day, ' + SPEEDS[u.night] + ' for ' + r1(Math.min(u.nightHours, u.hours)) + ' h overnight' : SPEEDS[u.speed];

  const petFactor = p => 1 + 0.1 * Math.min(p, 5);
  function events(s, n) {
    return s.events.filter(e => dn(e.from) <= n && dn(e.to) >= n).reduce((a, e) => Math.max(a, e.mult), 1);
  }

  /* Returns the multiplier for one day plus the named factors behind it. */
  function loadOn(unit, s, n) {
    const env = at(s.env, n), m = monthOf(n), f = [];
    const add = (label, v, why) => f.push({ label, v, why });
    if (unit.type === 'air') {
      const d = airDay(unit, n);
      add('Runtime and fan speed', d.eq / unit.refHours,
        (d.parts.map(p => r1(p[1]) + ' h at ' + SPEEDS[p[0]] + ' (' + Math.round(unit.frac[p[0]] * 100) + '% airflow)')
          .concat(d.boost ? r1(d.boost) + ' h at Max' : []).join(' + ') || 'Off') + ' = ' + r1(d.eq) +
        ' full-speed hours, against ' + r1(unit.refHours) + ' assumed in the rated life');
      if (unit.kitchen) add('Cooking', COOKING[env.cooking][0], COOKING[env.cooking][1] + ', open to this room');
    } else {
      const u = at(unit.usage, n), heat = s.hvacHours[m];
      const circ = u.fan === 'on' ? 60 : u.fan === 'circ' ? u.min : 0;
      const hrs = heat + (24 - heat) * circ / 60;
      add('Blower runtime', hrs / unit.refHours, r1(heat) + ' h heating/cooling in ' + MONTHS[m] +
        (circ ? ' + ' + r1(hrs - heat) + ' h of fan circulation' : '') + ' = ' + r1(hrs) + ' h/day, against ' + r1(unit.refHours) + ' h average');
      if (unit.merv !== 13) add('MERV ' + unit.merv, MERV[unit.merv] || 1, 'denser media loads faster; MERV 13 = 1.00');
    }
    add('Pets', petFactor(env.pets), env.pets + ' shedding pet' + (env.pets === 1 ? '' : 's') + ', +10% each');
    if (unit.fire !== 'none' && s.fireMonths[m]) add('Fireplace', FIRE[unit.fire], MONTHS[m] + ' is a burn month; ' + (unit.fire === 'near' ? 'unit sits near it' : 'same airspace'));
    add('Season', s.season[m], MONTHS[m] + ' outdoor pollen/dust level');
    const raw = f.reduce((a, x) => a * x.v, 1), c = CLAMP[unit.type];
    const off = unit.type === 'air' && f[0].v === 0;
    let total = off ? 0 : clamp(raw, c[0], c[1]);
    if (!off && Math.abs(total - raw) > 0.005) f.push({ label: 'Limited to ' + r2(total), v: null, why: 'the engine keeps multipliers between ' + c[0] + ' and ' + c[1] });
    const ev = events(s, n);
    if (ev > 1 && !off) { total *= ev; add('Smoke/dust event', ev, 'logged for this date'); }
    return { total, factors: f };
  }

  /* ---------- simulation ---------- */
  function simulate(item, unit, s, asOf, penalties) {
    const start = dn(item.installed), capDays = item.capMonths ? monthsToDays(item.capMonths) : Infinity;
    const baseDays = item.baseMonths ? monthsToDays(item.baseMonths) : 0;
    const EPS = 1e-9, water = unit.type === 'water';
    let cal = 0, use = 0, calDue = null, useDue = null, snap = null, gal = 0, hrs = 0, loads = 0, count = 0, hoursAhead = 0;
    for (let n = start; n < start + 5000; n++) {
      if (n === asOf) snap = { cal, use, gal, hrs };
      if (calDue === null && cal >= 1 - EPS) calDue = n;
      if (useDue === null && use >= 1 - EPS) useDue = n;
      const done = calDue !== null || useDue !== null;
      if (n >= asOf && done) break;
      const pen = water ? penalties(n) : 1;
      cal += pen / capDays;
      if (water) {
        const g = gallonsOn(s, n);
        gal += g;
        if (item.baseGal) use += g * pen / item.baseGal;
      } else if (item.kind !== 'wash') {
        const l = loadOn(unit, s, n).total;
        if (baseDays) use += l / baseDays;
        const h = unit.type === 'air' ? airDay(unit, n).hours : 0;
        hrs += h;
        if (n >= asOf && !done) hoursAhead += h;
        if (!done) { loads += l; count++; }
      }
    }
    if (!snap) snap = { cal: 0, use: 0, gal: 0, hrs: 0 };
    const due = calDue === null ? useDue : useDue === null ? calDue : Math.min(calDue, useDue);
    return { start, snap, calDue, useDue, due, avgLoad: count ? loads / count : 1, hoursAhead };
  }

  const RANK = { overdue: 0, soon: 1, good: 2, unknown: 3 };

  function evaluate(item, unit, s, asOf, overdueWindows) {
    const out = { item, unit, status: 'unknown', used: 0, daysLeft: null, due: null, notes: [], steps: [], factors: [], today: null };
    if (!isDate(item.installed)) {
      out.notes.push('No install date yet. Add your best guess to start the estimate.');
      return out;
    }
    const pen = n => 1 + s.depPenalty * overdueWindows.filter(w => n >= w.from && n < w.to).length;
    const r = simulate(item, unit, s, asOf, pen);
    const water = unit.type === 'water', wash = item.kind === 'wash';
    out.sim = r;
    out.used = Math.max(r.snap.cal, r.snap.use);
    out.due = r.due;
    out.daysLeft = r.due === null ? null : r.due - asOf;
    out.age = Math.max(0, asOf - r.start);
    out.limit = r.useDue !== null && (r.calDue === null || r.useDue < r.calDue) ? 'usage' : 'calendar';
    if (water && item.baseGal) out.gallonsLeft = Math.max(0, item.baseGal * (1 - r.snap.use));
    if (unit.type === 'air' && !wash) out.hoursLeft = r.hoursAhead;

    out.status = out.used >= 1 - 1e-9 ? 'overdue'
      : (out.daysLeft !== null && out.daysLeft <= (wash ? 3 : s.soonDays)) || (!wash && out.used >= 1 - s.soonPct / 100) ? 'soon' : 'good';
    out.estStatus = out.status;

    /* The unit's own filter light beats the estimate while the reading is fresh. */
    const L = item.light;
    if (L && isDate(L.d) && dn(L.d) >= r.start && dn(L.d) <= asOf) {
      if (L.state === 'replace') {
        out.status = 'overdue'; out.lightDue = true; out.daysLeft = Math.min(out.daysLeft === null ? 0 : out.daysLeft, 0);
        out.notes.push('The unit’s own light said “replace” on ' + fmt(L.d) + ', so this is treated as due now.');
      } else if (L.state === 'soon' && out.status === 'good') {
        out.status = 'soon';
        out.notes.push('The unit’s own light said “replace soon” on ' + fmt(L.d) + ', earlier than the estimate.');
      } else if (L.state === 'ok' && out.status === 'overdue') {
        if (asOf - dn(L.d) <= LIGHT_FRESH_DAYS) {
          out.status = 'soon'; out.lightHold = true;
          out.notes.push('The estimate has run out, but the unit’s light was still OK on ' + fmt(L.d) + '. Held at Due Soon; check the light again.');
        } else out.notes.push('Your last “OK” light reading (' + fmt(L.d) + ') is over ' + LIGHT_FRESH_DAYS + ' days old, so it no longer counts.');
      }
    }

    /* ----- show the working ----- */
    const st = out.steps;
    st.push('Installed ' + fmt(item.installed) + (item.approx ? ' (approximate)' : '') + ', ' + out.age + ' days ago.');
    if (wash) {
      st.push('Clean every ' + monthsToDays(item.capMonths) + ' days.');
    } else if (water) {
      const w = at(s.water, asOf), g = waterBase(w);
      if (item.baseGal) {
        st.push('Water: ' + waterParts(w).map(p => p[0] + ' = ' + r2(p[1])).join(', ') + ' → ' + r1(g) + ' gal/day.');
        st.push('Gallons: about ' + Math.round(r.snap.gal) + ' used of ' + item.baseGal + ' rated (' + Math.round(r.snap.use * 100) + '% of capacity)' + (r.useDue !== null ? ', runs out ' + fmt(iso(r.useDue)) : '') + '.');
      } else st.push('No gallon rating is published for this stage, so only the calendar limit applies.');
      const penNow = pen(asOf);
      const late = overdueWindows.filter(x => x.to > r.start);
      if (late.length) st.push('Stage dependency: ' + late.map(x => x.name).join(', ') + ' ran past due while this was installed, so those days count ' + Math.round(s.depPenalty * 100) + '% extra' + (penNow > 1 ? ' (happening now, × ' + r2(penNow) + ')' : '') + '.');
      else if (unit.items.indexOf(item) > 0) st.push('Stage dependency: every stage before this one is on time, so no penalty.');
    } else if (!item.baseMonths) {
      st.push('Fixed schedule: no usage multipliers, only the calendar limit.');
    } else {
      const l = loadOn(unit, s, asOf);
      out.today = l.total; out.factors = l.factors;
      st.push('Baseline: ' + item.baseMonths + ' months (' + monthsToDays(item.baseMonths) + ' days) at typical use.');
      st.push('Average multiplier from install to due date: × ' + r2(r.avgLoad) + ', because months and settings vary.');
      st.push('Load so far: ' + Math.round(r.snap.use * 100) + '% of rated capacity' + (r.useDue !== null ? ', runs out ' + fmt(iso(r.useDue)) : '') + '.');
    }
    if (!wash && item.capMonths) st.push('Calendar limit: ' + item.capMonths + ' months' + (r.calDue !== null || r.due !== null ? ', reached ' + fmt(iso(r.start + monthsToDays(item.capMonths))) + (late(r, item) ? ' at the latest' : '') : '') + '.');
    if (!wash && r.due !== null) st.push('Result: whichever comes first is the ' + (out.limit === 'usage' ? (water ? 'gallon limit' : 'usage limit') : 'calendar limit') + ' → ' + fmt(iso(r.due)) + '.');
    if (item.approx) out.notes.push('The install date is a guess, so the due date can be off by the same amount.');
    if (item.note) out.notes.push(item.note);
    return out;
  }
  const late = (r, item) => r.calDue !== null && r.calDue < r.start + monthsToDays(item.capMonths);

  /* Evaluate everything. Water stages run in order so late stages affect the ones after them. */
  function evaluateAll(s, day) {
    const asOf = dn(day), all = [];
    for (const unit of s.units) {
      const windows = [];
      for (const item of unit.items) {
        const r = evaluate(item, unit, s, asOf, windows.slice());
        all.push(r);
        if (unit.type !== 'water') continue;
        for (const h of s.history) {
          if (h.itemId === item.id && isDate(h.dueOn) && h.dueOn < h.replaced) windows.push({ name: item.name, from: dn(h.dueOn), to: dn(h.replaced) });
        }
        if (r.status === 'overdue') {
          const from = r.lightDue && !(r.estStatus === 'overdue') ? dn(item.light.d) : r.due;
          if (from < asOf) windows.push({ name: item.name, from, to: asOf });
        }
      }
    }
    return all;
  }
  const byDue = (a, b) => RANK[a.status] === 3 || RANK[b.status] === 3 ? RANK[a.status] - RANK[b.status]
    : (a.daysLeft === null ? 9999 : a.daysLeft) - (b.daysLeft === null ? 9999 : b.daysLeft) || RANK[a.status] - RANK[b.status];

  /* ---------- air changes per hour ---------- */
  function ach(zone, s, day) {
    const vol = zone.sqft * zone.ceil, n = dn(day);
    const units = s.units.filter(u => u.type === 'air' && u.zoneId === zone.id).map(u => {
      const x = at(u.usage, n), cfm = k => k === 'off' ? 0 : u.cadr * u.frac[k];
      const nightH = x.night ? Math.min(x.nightHours, x.hours) : 0;
      return { unit: u, use: x, hours: x.hours, split: !!x.night, cfm: cfm(x.speed), night: cfm(x.night || x.speed), max: u.cadr,
        avg: (cfm(x.speed) * (x.hours - nightH) + (x.night ? cfm(x.night) * nightH : 0)) / 24 };
    });
    const sum = k => units.reduce((a, x) => a + x[k], 0), per = c => vol > 0 ? c * 60 / vol : 0;
    return { zone, vol, units, split: units.some(x => x.split), cfm: sum('cfm'), now: per(sum('cfm')), night: per(sum('night')), max: per(sum('max')), avg: per(sum('avg')) };
  }

  /* ---------- replacing ---------- */
  function markReplaced(s, itemId, o) {
    const unit = s.units.find(u => u.items.some(i => i.id === itemId));
    const item = unit.items.find(i => i.id === itemId);
    const known = isDate(item.installed);
    if (known && o.date < item.installed) throw new Error('That date is before this filter was installed (' + fmt(item.installed) + ').');
    const r = evaluateAll(s, o.date).find(x => x.item.id === itemId);
    if (item.kind !== 'wash') {
      s.history.push({
        id: uid(), itemId, unitName: unit.name, itemName: item.name, system: unit.type,
        installed: known ? item.installed : null, replaced: o.date, days: known ? dn(o.date) - dn(item.installed) : null,
        approx: !!item.approx, usedPct: known ? Math.round(r.used * 100) : null, dueOn: known && r.due !== null ? iso(r.due) : null,
        gallons: known && unit.type === 'water' ? Math.round(r.sim.snap.gal) : null,
        hours: known && unit.type === 'air' ? Math.round(r.sim.snap.hrs) : null,
        cost: o.cost === undefined ? null : o.cost, notes: o.notes || ''
      });
    }
    item.installed = o.date; item.approx = false; item.light = null;
    return s;
  }
  let seq = 0;
  const uid = () => Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 6);

  /* ---------- defaults ---------- */
  const DEOD_NOTE = 'Coway’s product page says 6 months and its manual says 12. This uses the shorter one as a fixed schedule.';
  const CATALOG = {
    'Coway Airmega 400': { cadr: 328, items: [['Max2 filter (HEPA + carbon)', 12, 12]] },
    'Coway Airmega 230': { cadr: 260, items: [['Max2 filter (HEPA + carbon)', 12, 12]] },
    'Coway Airmega 150': { cadr: 153, items: [['HEPA filter', 12, 12], ['Deodorization filter', null, 6, DEOD_NOTE]] },
    'Other': { cadr: 150, items: [['Main filter', 12, 12]] }
  };
  function newPurifier(model, name, zoneId) {
    const c = CATALOG[model] || CATALOG.Other, id = uid();
    return {
      id, type: 'air', name, model, zoneId, cadr: c.cadr, frac: { 1: 0.33, 2: 0.6, 3: 1, auto: 0.4 }, refHours: 8,
      kitchen: false, fire: 'none', usage: [{ d: '2020-01-01', speed: '1', hours: 24, night: null, nightHours: 8 }], boosts: [],
      items: c.items.map((x, i) => ({ id: id + '-' + i, name: x[0], kind: 'replace', part: '', baseMonths: x[1], capMonths: x[2], baseGal: null, installed: null, approx: false, light: null, note: x[3] || '' }))
        .concat({ id: id + '-w', name: 'Pre-filter (washable)', kind: 'wash', part: '', baseMonths: null, capMonths: 0.92, baseGal: null, installed: null, approx: false, light: null, note: '' })
    };
  }
  function defaults() {
    const item = (id, name, baseMonths, capMonths, baseGal, note) => ({ id, name, kind: 'replace', part: '', baseMonths, capMonths, baseGal, installed: null, approx: false, light: null, note: note || '' });
    const main = newPurifier('Coway Airmega 400', 'Main floor purifier', 'z1');
    return {
      v: VERSION,
      zones: [{ id: 'z1', name: 'Main floor', sqft: 500, ceil: 8 }, { id: 'z2', name: 'Bedroom', sqft: 200, ceil: 8 }],
      units: [
        main, newPurifier('Coway Airmega 150', 'Bedroom purifier', 'z2'),
        { id: 'hvac', type: 'hvac', name: 'HVAC', model: '', size: '20x25x4', merv: 13, refHours: 10, fire: 'none', usage: [{ d: '2020-01-01', fan: 'auto', min: 10 }], items: [item('hvac-f', 'HVAC filter', 6, 9, null)] },
        { id: 'water', type: 'water', name: 'Drinking water', model: 'Waterdrop G3P600 + ALK16 + Elkay 71300C', items: [
          item('w-cf', 'RO stage 1: CF (sediment + carbon)', null, 6, 550),
          item('w-ro', 'RO stage 2: membrane', null, 24, 2200),
          item('w-cb', 'RO stage 3: CB (carbon block)', null, 12, 1100),
          item('w-alk', 'Remineralization: ALK16', null, 12, null, 'Waterdrop publishes no gallon rating for the ALK16. Flat-tasting water is a sign to change it early.'),
          item('w-pfas', 'PFAS filter: Elkay 71300C', null, 12, 2250, 'You can’t taste or see a spent PFAS filter, so treat the due date as firm.')
        ] }
      ],
      history: [], events: [], waterExtra: [],
      water: [{ d: '2020-01-01', mode: 'calc', manual: 3, adults: 2, kids: 0, petLbs: 0, cooking: 0.5, ice: 0.25, other: 0 }],
      env: [{ d: '2020-01-01', pets: 0, cooking: 'some' }],
      fireMonths: MONTHS.map(() => false), season: SEASON.slice(), heat: 'heatpump', hvacHours: HVAC_HOURS.heatpump.slice(),
      soonDays: 14, soonPct: 10, depPenalty: 0.25,
      meta: { lastBackup: null, changes: 0 }
    };
  }

  /* ---------- import validation: rebuild a clean state, reject anything that is not ours ---------- */
  function normalize(x) {
    const fail = m => { throw new Error(m); };
    if (!x || typeof x !== 'object' || !Array.isArray(x.units) || !Array.isArray(x.zones)) fail('This is not a Filter Tracker backup.');
    if (x.v > VERSION) fail('This backup was made by a newer version of the app. Update the app first.');
    const D = defaults();
    const num = (v, d, lo, hi) => { const n = typeof v === 'number' ? v : parseFloat(v); return Number.isFinite(n) ? clamp(n, lo, hi) : d; };
    const opt = (v, lo, hi) => v === null || v === undefined || v === '' ? null : num(v, null, lo, hi);
    const str = (v, d) => typeof v === 'string' ? v.slice(0, 1000) : d || '';
    const date = v => isDate(v) ? v : null;
    const pick = (v, set, d) => Object.prototype.hasOwnProperty.call(set, v) ? v : d;
    const arr = v => Array.isArray(v) ? v.filter(e => e && typeof e === 'object') : [];
    const twelve = (v, d, lo, hi) => d.map((y, i) => Array.isArray(v) ? num(v[i], y, lo, hi) : y);
    const log = (v, d, f) => {
      const l = arr(v).filter(e => isDate(e.d)).map(e => Object.assign({ d: e.d }, f(e))).sort((a, b) => a.d < b.d ? -1 : 1);
      return l.length ? l : d;
    };
    const ids = new Set();
    const id = v => { let i = str(v).replace(/[^\w-]/g, '').slice(0, 60); if (!i || ids.has(i)) i = uid(); ids.add(i); return i; };
    const s = { v: VERSION };
    s.zones = arr(x.zones).map(z => ({ id: id(z.id), name: str(z.name, 'Room') || 'Room', sqft: num(z.sqft, 200, 1, 20000), ceil: num(z.ceil, 8, 1, 40) }));
    s.units = arr(x.units).filter(u => ['air', 'hvac', 'water'].includes(u.type)).map(u => {
      const o = { id: id(u.id), type: u.type, name: str(u.name, 'Unit') || 'Unit', model: str(u.model) };
      if (u.type === 'air') {
        const f = u.frac || {};
        Object.assign(o, {
          zoneId: s.zones.some(z => z.id === u.zoneId) ? u.zoneId : s.zones.length ? s.zones[0].id : fail('The backup has purifiers but no rooms.'),
          cadr: num(u.cadr, 150, 0, 3000), frac: { 1: num(f[1], 0.33, 0, 1), 2: num(f[2], 0.6, 0, 1), 3: num(f[3], 1, 0, 1), auto: num(f.auto, 0.4, 0, 1) },
          refHours: num(u.refHours, 8, 0.5, 24), kitchen: u.kitchen === true, fire: pick(u.fire, FIRE, 'none'),
          usage: log(u.usage, [{ d: '2020-01-01', speed: '1', hours: 24, night: null, nightHours: 8 }], e => ({ speed: pick(String(e.speed), SPEEDS, '1'), hours: num(e.hours, 24, 0, 24), night: pick(String(e.night), SPEEDS, null), nightHours: num(e.nightHours, 8, 0, 24) })),
          boosts: arr(u.boosts).filter(b => isDate(b.d)).map(b => ({ d: b.d, h: num(b.h, 0, 0, 24) }))
        });
      } else if (u.type === 'hvac') {
        Object.assign(o, {
          size: str(u.size), merv: num(u.merv, 13, 1, 20), refHours: num(u.refHours, 10, 0.5, 24), fire: pick(u.fire, FIRE, 'none'),
          usage: log(u.usage, [{ d: '2020-01-01', fan: 'auto', min: 10 }], e => ({ fan: pick(e.fan, { auto: 1, circ: 1, on: 1 }, 'auto'), min: num(e.min, 10, 0, 60) }))
        });
      }
      o.items = arr(u.items).map(i => ({
        id: id(i.id), name: str(i.name, 'Filter') || 'Filter', kind: i.kind === 'wash' ? 'wash' : 'replace', part: str(i.part),
        baseMonths: opt(i.baseMonths, 0.1, 120), capMonths: opt(i.capMonths, 0.1, 120), baseGal: opt(i.baseGal, 1, 1e6),
        installed: date(i.installed), approx: i.approx === true,
        light: i.light && ['ok', 'soon', 'replace'].includes(i.light.state) && isDate(i.light.d) ? { state: i.light.state, d: i.light.d } : null, note: str(i.note)
      }));
      /* v1 scaled this one by usage, which gave lifespans shorter than any figure Coway publishes. */
      if (!(x.v >= 2)) o.items.forEach(i => { if (i.name === 'Deodorization filter' && i.baseMonths === 6 && i.capMonths === 12) { i.baseMonths = null; i.capMonths = 6; i.note = i.note || DEOD_NOTE; } });
      return o;
    });
    if (!s.units.length) fail('The backup contains no equipment.');
    s.history = arr(x.history).filter(h => isDate(h.replaced)).map(h => ({
      id: id(h.id), itemId: str(h.itemId), unitName: str(h.unitName), itemName: str(h.itemName), system: pick(h.system, { air: 1, hvac: 1, water: 1 }, 'air'),
      installed: date(h.installed), replaced: h.replaced, days: opt(h.days, 0, 1e5), approx: h.approx === true, usedPct: opt(h.usedPct, 0, 1e5),
      dueOn: date(h.dueOn), gallons: opt(h.gallons, 0, 1e8), hours: opt(h.hours, 0, 1e8), cost: opt(h.cost, 0, 1e6), notes: str(h.notes)
    }));
    s.events = arr(x.events).filter(e => isDate(e.from) && isDate(e.to)).map(e => ({ id: id(e.id), from: e.from, to: e.to, mult: num(e.mult, 2, 1, 5), label: str(e.label) }));
    s.waterExtra = arr(x.waterExtra).filter(e => isDate(e.d)).map(e => ({ d: e.d, gal: num(e.gal, 0, 0, 1000) }));
    s.water = log(x.water, D.water, e => ({
      mode: e.mode === 'manual' ? 'manual' : 'calc', manual: num(e.manual, 3, 0, 1000), adults: num(e.adults, 2, 0, 50), kids: num(e.kids, 0, 0, 50),
      petLbs: num(e.petLbs, 0, 0, 2000), cooking: num(e.cooking, 0.5, 0, 100), ice: num(e.ice, 0.25, 0, 100), other: num(e.other, 0, 0, 1000)
    }));
    s.env = log(x.env, D.env, e => ({ pets: num(e.pets, 0, 0, 20), cooking: pick(e.cooking, COOKING, 'some') }));
    s.fireMonths = MONTHS.map((_, i) => Array.isArray(x.fireMonths) && x.fireMonths[i] === true);
    s.season = twelve(x.season, D.season, 0.1, 5);
    s.heat = pick(x.heat, HVAC_HOURS, 'heatpump');
    s.hvacHours = twelve(x.hvacHours, HVAC_HOURS[s.heat], 0, 24);
    s.soonDays = num(x.soonDays, 14, 0, 365); s.soonPct = num(x.soonPct, 10, 0, 90); s.depPenalty = num(x.depPenalty, 0.25, 0, 2);
    const m = x.meta || {};
    s.meta = { lastBackup: date(m.lastBackup), changes: num(m.changes, 0, 0, 1e9) };
    return s;
  }

  /* ---------- AI summary ---------- */
  const LABEL = { overdue: 'OVERDUE', soon: 'DUE SOON', good: 'Good', unknown: 'No install date' };
  function summary(s, day) {
    const n = dn(day), all = evaluateAll(s, day), L = [], w = at(s.water, n), env = at(s.env, n);
    const main = all.filter(r => r.item.kind !== 'wash').sort(byDue), wash = all.filter(r => r.item.kind === 'wash');
    L.push('# Home filter check-in, ' + fmt(day), '',
      'Please review this. Tell me: (1) what to replace or order now, (2) anything that looks wrong or risky in the estimates, (3) how to adjust my settings. Be direct. Due dates are estimates from a multiplier model, not measurements.', '');
    L.push('## Status, due soonest first');
    for (const r of main) {
      const i = r.item;
      let t = '- **' + r.unit.name + ', ' + i.name + '**: ' + LABEL[r.status];
      if (r.status !== 'unknown') {
        t += ', ' + Math.round(r.used * 100) + '% used, installed ' + i.installed + (i.approx ? ' (approx.)' : '');
        if (r.due !== null) t += ', est. due ' + iso(r.due) + ' (' + (r.due < n ? n - r.due + ' days ago' : 'in ' + (r.due - n) + ' days') + '), limited by ' + (r.limit === 'usage' ? (r.unit.type === 'water' ? 'gallons' : 'usage load') : 'calendar age');
        if (r.gallonsLeft !== undefined) t += ', ~' + Math.round(r.gallonsLeft) + ' of ' + i.baseGal + ' gal left';
        if (r.hoursLeft !== undefined) t += ', ~' + Math.round(r.hoursLeft) + ' run-hours left';
        if (r.today !== null) t += '. Load × ' + r2(r.today) + ' today (' + r.factors.filter(f => f.v !== null).map(f => f.label + ' ' + r2(f.v)).join(' × ') + ')';
        if (i.light) t += '. Unit light read "' + i.light.state + '" on ' + i.light.d;
      }
      L.push(t);
    }
    L.push('', '## Air changes per hour (calculated from CADR, not measured)');
    for (const z of s.zones) {
      const a = ach(z, s, day);
      if (!a.units.length) continue;
      L.push('- **' + z.name + '** (' + z.sqft + ' sq ft × ' + z.ceil + ' ft): ' + r1(a.now) + ' ACH ' + (a.split ? 'by day, ' + r1(a.night) + ' overnight, ' : 'now, ') + r1(a.max) + ' at max. ' +
        a.units.map(u => u.unit.name + ' [' + u.unit.model + ', CADR ' + u.unit.cadr + '] at ' + speedText(u.use) + ', ' + r1(u.hours) + ' h/day').join('; '));
    }
    L.push('', '## Usage and conditions');
    L.push('- Drinking water system: ' + r1(waterBase(w)) + ' gal/day (' + waterParts(w).map(p => p[0]).join(', ') + ')');
    for (const u of s.units) {
      if (u.type === 'hvac') { const x = at(u.usage, n); L.push('- ' + u.name + ': ' + u.size + ', MERV ' + u.merv + ', fan ' + (x.fan === 'circ' ? 'circulates ' + x.min + ' min/hour' : x.fan) + ', ' + (s.heat === 'heatpump' ? 'heat pump' : 'furnace') + ', ' + r1(s.hvacHours[monthOf(n)]) + ' h/day heating/cooling this month'); }
      if (u.type === 'water') L.push('- Water stage order: ' + u.items.map(i => i.name).join(' → '));
    }
    L.push('- Pets: ' + env.pets + '. ' + COOKING[env.cooking][1][0].toUpperCase() + COOKING[env.cooking][1].slice(1) + '. Fireplace months: ' + (MONTHS.filter((_, i) => s.fireMonths[i]).join(', ') || 'none'));
    if (s.events.length) L.push('- Smoke/dust events: ' + s.events.map(e => (e.label || 'event') + ' ' + e.from + ' to ' + e.to + ' × ' + e.mult).join('; '));
    if (wash.length) L.push('- Pre-filter cleaning: ' + wash.map(r => r.unit.name + ' ' + (r.item.installed ? 'last cleaned ' + r.item.installed : 'never logged')).join('; '));
    L.push('', '## Replacement history');
    const h = s.history.slice().sort((a, b) => a.replaced < b.replaced ? 1 : -1);
    if (!h.length) L.push('- None logged yet');
    for (const e of h) L.push('- ' + e.replaced + ': ' + e.unitName + ', ' + e.itemName + (e.days !== null ? ', lasted ' + e.days + ' days' + (e.approx ? ' (approx.)' : '') : '') + (e.usedPct !== null ? ', ' + e.usedPct + '% used' : '') + (e.cost !== null ? ', $' + e.cost.toFixed(2) : '') + (e.notes ? '. Note: ' + e.notes.replace(/\s+/g, ' ') : ''));
    return L.join('\n');
  }

  return { VERSION, MONTHS, SPEEDS, COOKING, FIRE, HVAC_HOURS, CATALOG, LABEL, isDate, dn, iso, today, fmt, monthsToDays, at, setLog, waterBase, waterParts, gallonsOn, speedText, airDay, loadOn, evaluateAll, byDue, ach, markReplaced, uid, newPurifier, defaults, normalize, summary };
});
