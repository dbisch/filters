const test = require('node:test'), assert = require('node:assert');
const E = require('../engine.js');
const T = '2026-06-30';
function fresh(mut) { const s = E.normalize(E.defaults()); if (mut) mut(s); return E.normalize(s); }
const water = s => s.units.find(u => u.type === 'water');
const get = (s, id, d) => E.evaluateAll(s, d || T).find(r => r.item.id === id);
const setW = g => [{ d: '2020-01-01', mode: 'manual', manual: g }];

test('calendar limit lands on the anniversary', () => {
  const s = fresh(s => { water(s).items.forEach(i => { i.installed = '2026-02-15'; }); s.water = setW(0); });
  assert.equal(E.iso(get(s, 'w-pfas').due), '2027-02-15');
});
test('gallon limit wins when it comes first', () => {
  const s = fresh(s => { water(s).items[0].installed = '2026-06-01'; s.water = setW(10); });
  const r = get(s, 'w-cf');
  assert.equal(E.iso(r.due), '2026-07-26'); assert.equal(r.limit, 'usage');
  assert.equal(Math.round(r.gallonsLeft), 260);
});
test('one-day extra water only affects that day', () => {
  const s = fresh(s => { water(s).items[0].installed = '2026-06-01'; s.water = setW(10); s.waterExtra = [{ d: '2026-06-10', gal: 50 }]; });
  assert.equal(E.iso(get(s, 'w-cf').due), '2026-07-21');
});
test('statuses: due soon by days, due soon by percent, overdue, unknown', () => {
  const at = (d, day) => get(fresh(s => { water(s).items[0].installed = d; s.water = setW(0); }), 'w-cf', day);
  assert.equal(at('2026-01-01', '2026-02-01').status, 'good');
  assert.equal(at('2026-01-01', '2026-06-13').status, 'good');   // 19 days, 10.4% left
  assert.equal(at('2026-01-01', '2026-06-15').status, 'soon');   // 9% left
  assert.equal(at('2026-01-01', '2026-07-03').status, 'overdue');
  assert.equal(at(null, '2026-07-02').status, 'unknown');
});
test('an overdue upstream stage adds wear downstream, never upstream', () => {
  const mk = cf => fresh(s => { water(s).items.forEach(i => { i.installed = '2026-01-01'; }); water(s).items[0].installed = cf; s.water = setW(0); });
  const late = mk('2025-10-01'), ok = mk('2026-06-01');
  assert.ok(get(late, 'w-pfas').due < get(ok, 'w-pfas').due);
  assert.ok(get(late, 'w-pfas').steps.some(x => /Stage dependency: .*CF/.test(x)));
  const pfasLate = fresh(s => { water(s).items.forEach(i => { i.installed = '2026-06-01'; }); water(s).items[4].installed = '2024-01-01'; s.water = setW(0); });
  assert.equal(E.iso(get(pfasLate, 'w-cf').due), '2026-12-01');
});
test('past late replacement still counts after the upstream stage is fixed', () => {
  const s = fresh(s => { water(s).items.forEach(i => { i.installed = '2026-01-01'; }); water(s).items[0].installed = '2025-10-01'; s.water = setW(0); });
  const before = get(s, 'w-pfas').due;
  E.markReplaced(s, 'w-cf', { date: T });
  assert.ok(Math.abs(get(s, 'w-pfas').due - before) <= 1);
});
test('unit light overrides the estimate in both directions', () => {
  const mk = (inst, state, d) => get(fresh(s => { water(s).items[0].installed = inst; s.water = setW(0); water(s).items[0].light = { state, d }; }), 'w-cf').status;
  assert.equal(mk('2025-10-01', 'ok', '2026-06-20'), 'soon');
  assert.equal(mk('2025-10-01', 'ok', '2026-04-20'), 'overdue');
  assert.equal(mk('2026-06-01', 'replace', '2026-06-20'), 'overdue');
  assert.equal(mk('2026-06-01', 'soon', '2026-06-20'), 'soon');
});
test('faster fan shortens life; a change today leaves the past alone', () => {
  const s = fresh(), u = s.units[0]; u.items[0].installed = '2026-05-01';
  const a = get(s, u.items[0].id);
  u.usage = E.setLog(u.usage, T, { speed: '3' });
  const b = get(s, u.items[0].id);
  assert.ok(b.due < a.due); assert.equal(b.used, a.used);
  u.usage = E.setLog(u.usage, T, { speed: '3' }, true);
  assert.ok(get(s, u.items[0].id).used > a.used);
});
test('changing a setting twice in one day keeps one entry', () => {
  let l = [{ d: '2020-01-01', speed: '1', hours: 24 }];
  l = E.setLog(l, T, { speed: '3' }); l = E.setLog(l, T, { speed: '2' });
  assert.deepEqual(l, [{ d: '2020-01-01', speed: '1', hours: 24 }, { d: T, speed: '2', hours: 24 }]);
});
test('multiplier shown equals the product of its factors', () => {
  const s = fresh(s => { s.env = [{ d: '2020-01-01', pets: 2, cooking: 'hood' }]; s.fireMonths = Array(12).fill(true); s.units[0].kitchen = true; s.units[0].fire = 'near'; });
  const l = E.loadOn(s.units[0], s, E.dn('2026-01-10'));
  assert.ok(Math.abs(l.total - 0.99 * 1.1 * 1.2 * 1.25) < 1e-9);
  assert.ok(Math.abs(l.total - l.factors.reduce((a, f) => a * f.v, 1)) < 1e-9);
});
test('a unit that is off adds no load but still ages out', () => {
  const s = fresh(), u = s.units[0]; u.items[0].installed = '2026-01-01'; u.usage[0].speed = 'off';
  const r = get(s, u.items[0].id);
  assert.equal(E.iso(r.due), '2027-01-01'); assert.equal(r.limit, 'calendar');
});
test('ACH adds up every purifier in a shared room', () => {
  const s = fresh(s => { s.zones[0].sqft = 700; s.units[0].cadr = 328; });
  s.units.splice(1, 0, Object.assign(E.newPurifier('Coway Airmega 230', 'x', 'z1')));
  const a = E.ach(s.zones[0], s, T);
  assert.ok(Math.abs(a.max - 588 * 60 / 5600) < 1e-9);
  assert.ok(Math.abs(a.now - 588 * 0.33 * 60 / 5600) < 1e-9);
});
test('Mark Replaced logs actual lifespan and resets the filter', () => {
  const s = fresh(s => { water(s).items[0].installed = '2026-01-01'; });
  E.markReplaced(s, 'w-cf', { date: T, cost: 25, notes: 'n' });
  const h = s.history[0];
  assert.equal(h.days, 180); assert.equal(h.cost, 25); assert.equal(water(s).items[0].installed, T);
  assert.equal(get(s, 'w-cf').used, 0);
  assert.throws(() => E.markReplaced(s, 'w-cf', { date: '2026-01-01' }), /before this filter was installed/);
});
test('export then import is lossless; bad files are rejected', () => {
  const s = fresh(s => { water(s).items[0].installed = '2026-01-01'; }); E.markReplaced(s, 'w-cf', { date: T, notes: '<b>"é"</b>' });
  assert.deepEqual(E.normalize(JSON.parse(JSON.stringify(s))), s);
  for (const bad of [null, [], {}, { units: [], zones: [] }, 5]) assert.throws(() => E.normalize(bad));
  assert.throws(() => E.normalize(Object.assign(fresh(), { v: 99 })), /newer version/);
});
test('damaged values are repaired, not trusted', () => {
  const s = E.defaults(); s.units[0].cadr = 'abc'; s.units[0].usage = 'x'; s.season = [NaN]; s.units[0].items[0].installed = '2026-02-31';
  const n = E.normalize(s);
  assert.equal(n.units[0].cadr, 150); assert.equal(n.season.length, 12); assert.equal(n.units[0].items[0].installed, null);
  E.summary(n, T);
});
test('day and night speeds split the hours; Max sessions cut into the day first', () => {
  const u = fresh().units[0]; Object.assign(u.usage[0], { speed: 'auto', night: '2', nightHours: 8 });
  assert.ok(Math.abs(E.airDay(u, E.dn(T)).eq - (16 * 0.4 + 8 * 0.6)) < 1e-9);
  u.boosts = [{ d: T, h: 18 }];
  const d = E.airDay(u, E.dn(T));
  assert.equal(d.hours, 24); assert.ok(Math.abs(d.eq - (18 + 6 * 0.6)) < 1e-9);
});
test('ACH reports day, night and 24-hour average', () => {
  const s = fresh(); Object.assign(s.units[0].usage[0], { speed: 'auto', night: '2', nightHours: 8 });
  const a = E.ach(s.zones[0], s, T), k = 328 * 60 / 4000;
  assert.ok(Math.abs(a.now - k * 0.4) < 1e-9 && Math.abs(a.night - k * 0.6) < 1e-9 && Math.abs(a.avg - k * 11.2 / 24) < 1e-9);
});
test('v1 data moves the deodorization filter to a fixed 6 months, but keeps custom values', () => {
  const v1 = b => { const s = JSON.parse(JSON.stringify(E.defaults())); s.v = 1; const u = s.units[1]; Object.assign(u.items[1], { baseMonths: b, capMonths: 12, installed: '2026-01-01' }); u.usage = [{ d: '2020-01-01', speed: '3', hours: 24 }]; return E.normalize(s); };
  const s = v1(6), r = get(s, s.units[1].items[1].id);
  assert.equal(r.item.baseMonths, null); assert.equal(E.iso(r.due), '2026-07-03');
  assert.equal(v1(9).units[1].items[1].baseMonths, 9);
  assert.deepEqual(E.normalize(JSON.parse(JSON.stringify(s))), s);
});
