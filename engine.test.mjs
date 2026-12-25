import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as M from './engine.js';
import {SAMPLES} from './samples.js';
import {execute, watcher} from './millrace.mjs';
const T = (cols, ...rows) => ({cols, rows, src: rows.map((_, i) => [i])}),
      ev = (e, row = {}) => M.compile(e, Object.keys(row))(Object.values(row)),
      step = (op, t, c, notes = []) => M.STEPS[op](Array.isArray(t) ? t : [t], c, s => notes.push(s));
test('csv: quotes, separators, line ends, byte order mark, uneven rows', () => {
  assert.deepEqual(M.parseDelimited('\uFEFFa;b\r\n"x;""y""\n2";3\r\n'), [['a', 'b'], ['x;"y"\n2', '3']]);
  assert.throws(() => M.parseDelimited('a,b\n"open'), /never closed/);
  const t = M.readTable('a,a,\n1,2,3,4\n5');
  assert.deepEqual(t.cols, ['a', 'a 2', 'Column 3', 'Column 4']);
  assert.deepEqual(t.rows[1], [5, null, null, null]);
});
test(
    'csv: ids keep their zeros and long numbers their digits',
    () =>
        assert.deepEqual(M.readTable('id,card\n007,4111111111111111\n').rows, [['007', '4111111111111111']]));
test('csv: writing and reading gives the same table, and formulas are defused', () => {
  const t = T(['a', 'b'], ['x,"y"\nz', 1.5], [null, -2]);
  assert.deepEqual(M.readTable(M.writeCsv(t)).rows, t.rows);
  assert.match(M.writeCsv(T(['a'], ['=cmd()'], ['-1+1'], ['@x'])), /'=cmd\(\)\r\n'-1\+1\r\n'@x/);
  assert.match(M.writeCsv(T(['a'], ['-12.5'])), /\r\n-12\.5/);
});
test(
    'json input',
    () => assert.deepEqual(M.readTable('[{"a":1},{"b":"x"}]', 'f.json').rows, [[1, null], [null, 'x']]));
test('numbers', () => {
  for (const [s, n] of [
           ['$1,204.50', 1204.5], ['(30.00)', -30], ['1.234,50', 1234.5], ['12,5', 12.5], ['1,234', 1234],
           ['15%', .15], ['-4', -4], ['EUR 20', 20], ['1,234,567.89', 1234567.89], ['tbd', undefined],
           ['', undefined]])
    assert.equal(M.toNumber(s), n, s);
});
test('dates', () => {
  for (const [s, d, o] of [
           ['2026-2-3', '2026-02-03'], ['3 Mar 2026', '2026-03-03'], ['March 3, 2026', '2026-03-03'],
           ['03/04/26', '2026-03-04'], ['03/04/2026', '2026-04-03', 'dmy'], ['31/02/2026', undefined, 'dmy'],
           ['soon', undefined]])
    assert.equal(M.toDate(s, o), d, s);
});
test('date order is settled by the column, or reported', () => {
  assert.equal(M.dateOrder(['03/04/2026', '25/04/2026']).order, 'dmy');
  assert.equal(M.dateOrder(['03/04/2026']).sure, false);
  assert.equal(M.dateOrder(['25/01/2026', '01/25/2026']).mixed, true);
});
test('formulas', () => {
  assert.equal(ev('1 + 2 * 3 - 4 / 2'), 5);
  assert.equal(ev('-(2 + 3) % 3'), -2);
  assert.equal(ev('if(a > 1 and not blank(b), "yes", "no")', {a: 2, b: 'x'}), 'yes');
  assert.equal(ev('[Full name] & "!"', {'Full name': 'Ada'}), 'Ada!');
  assert.equal(ev('round(1.005, 2)'), 1.01);
  assert.equal(ev('days("2026-01-31", "2026-03-01")'), 29);
  assert.equal(ev('a + 1', {a: null}), null);
  assert.equal(ev('1 / 0'), null);
  assert.equal(ev("'it''s'"), 'it’s'.replace('’', "'"));
  assert.equal(ev('A = "X"', {a: 'x'}), true);
});
test('formulas explain mistakes and cannot reach JavaScript', () => {
  for (const [e, m] of [
           ['nope + 1', /no column called/], ['1 +', /ends too early/], ['foo(1)', /no function called/],
           ['constructor("x")', /no function/], ['__proto__(1)', /no function/], ['a; b', /can’t read/],
           ['(1', /missing/], ['1 2', /did not expect/]])
    assert.throws(() => ev(e, {a: 1}), m, e);
  assert.throws(() => ev('a * 2', {a: 'ten'}), /not a number/);
});
test('learning: finds rules that also hold for new rows', () => {
  const go = (ex, row) => M.apply(M.learn(ex.map(([r, out]) => ({row: r, out})), Object.keys(row))[0], row);
  assert.equal(
      go([[{n: 'Ada Lovelace'}, 'Lovelace, A.'], [{n: 'Grace Hopper'}, 'Hopper, G.']], {n: 'Alan Turing'}),
      'Turing, A.');
  assert.equal(go([[{e: 'jo.ray@acme.com'}, 'acme.com']], {e: 'x@y.org'}), 'y.org');
  assert.equal(
      go([[{d: '03/11/2026'}, '2026-11'], [{d: '09/12/2025'}, '2025-12']], {d: '01/02/2024'}), '2024-02');
  assert.equal(go([[{p: '(425) 555-0101'}, '425.555.0101']], {p: '(206) 555-0199'}), '206.555.0199');
  assert.equal(M.learn([{row: {a: 'x'}, out: ''}], ['a']).length, 0);
});
test('learning: points at the row where the rules disagree', () => {
  const n = [],
        r = step(
            'example', T(['n'], ['Ada Lovelace'], ['Grace B Hopper']),
            {to: 's', examples: [{row: {n: 'Ada Lovelace'}, out: 'Lovelace'}]}, n);
  assert.deepEqual(r.doubt, [1]);
});
test('dedupe: exact, fuzzy, fills gaps, chains, ignores blanks', () => {
  const t =
      T(['n', 'c'], ['Acme Inc.', null], ['ACME', 'Oslo'], ['Acmee', 'Rome'], ['Zenith', null], [null, 'a'],
        [null, 'b']);
  assert.equal(step('dedupe', t, {keys: ['n']}).rows.length, 6);
  const r = step('dedupe', t, {keys: ['n'], near: .9});
  assert.deepEqual(r.rows[0], ['Acme Inc.', 'Oslo', 3]);
  assert.equal(r.rows.length, 4);
  assert.deepEqual(r.src[0], [0, 1, 2]);
});
test('join: left, inner, missing, repeats are reported', () => {
  const a = T(['k', 'v'], ['A', 1], ['b', 2]), b = T(['id', 'v'], ['a', 9], ['a', 8]), n = [],
        l = step('join', [a, b], {left: 'k', right: 'id'}, n);
  assert.deepEqual(l.cols, ['k', 'v', 'v (2)']);
  assert.deepEqual(l.rows, [['A', 1, 9], ['A', 1, 8], ['b', 2, null]]);
  assert.match(n[0], /more than once/);
  assert.equal(step('join', [a, b], {left: 'k', right: 'id', kind: 'inner'}).rows.length, 2);
  assert.deepEqual(step('join', [a, b], {left: 'k', right: 'id', kind: 'missing'}).rows, [['b', 2]]);
});
test('group: totals, blanks, floating point', () => {
  const r = step(
      'group', T(['k', 'v'], ['a', .1], ['a', .2], ['b', null]),
      {by: 'k', aggs: [{col: 'v', fn: 'sum'}, {col: 'v', fn: 'average'}, {fn: 'count'}]});
  assert.deepEqual(r.rows, [['a', .3, .15, 2], ['b', null, null, 1]]);
  assert.throws(
      () => step('group', T(['k'], ['x']), {by: 'k', aggs: [{col: 'k', fn: 'sum'}]}), /not a number/);
});
test('checks lose no rows', () => {
  const r = step('check', T(['a'], [1], [-1], [null]), {rules: [{expr: 'a > 0', say: 'must be positive'}]});
  assert.equal(r.rows.length + r.bad.rows.length, 3);
  assert.deepEqual(r.bad.rows[0], [-1, 'must be positive']);
});
test(
    'sort: stable, blanks last',
    () => assert.deepEqual(
        step('sort', T(['a'], [3], [null], [1]), {col: 'a', down: true}).rows, [[3], [1], [null]]));
test('a change reruns only what depends on it, and cached results match fresh ones', () => {
  const s = structuredClone(SAMPLES.invoices.steps), files = SAMPLES.invoices.files(), cache = new Map();
  M.run({steps: s}, files, cache);
  s.find(x => x.id === 'open').expr = 'Open > 500';
  const warm = M.run({steps: s}, files, cache), cold = M.run({steps: s}, files);
  assert.deepEqual(
      s.filter(x => !warm.results[x.id].cached).map(x => x.id).sort(), ['open', 'out', 'top', 'who']);
  for (const x of s) assert.deepEqual(warm.results[x.id].table, cold.results[x.id].table);
  files['bank.csv'] += '2026-12-01,WIRE IN X INV-1041,5\n';
  const next = M.run({steps: s}, files, cache);
  assert.equal(next.results.tidy.cached, true);
  assert.equal(next.results.paid.cached, false);
});
test('steps never change their input', () => {
  const files = SAMPLES.contacts.files(), a = M.run(SAMPLES.contacts, files),
        b = structuredClone(a.results.all.table);
  M.run(SAMPLES.contacts, files);
  for (const op of ['clean', 'dedupe', 'sort'])
    step(op, a.results.all.table, {cols: [{col: 'Name', as: 'upper'}], keys: 'Name', col: 'Name'});
  assert.deepEqual(a.results.all.table, b);
});
test('graph mistakes are reported, not thrown away', () => {
  assert.throws(() => M.order([{id: 'a', from: ['b']}, {id: 'b', from: ['a']}]), /loop/);
  const r =
      M.run({steps: [{id: 'a', op: 'source', file: 'x'}, {id: 'b', op: 'sort', from: ['a']}]}, {}).results;
  assert.match(r.a.error, /Choose a file/);
  assert.equal(r.b.waiting, true);
});
test('invoice sample: the answer matches an independent calculation', () => {
  const f = SAMPLES.invoices.files(), rows = t => M.parseDelimited(t).slice(1), paid = {};
  for (const [, d, a] of rows(f['bank.csv'])) {
    const k = d.match(/INV-\d+/)[0];
    paid[k] = (paid[k] || 0) + +a;
  }
  let owed = 0;
  for (const [no, , , due, amt] of rows(f['invoices.csv'])) {
    const v = +amt.replace(/[$,]/g, '');
    if (v && due) owed += Math.max(0, v - (paid[no] || 0));
  }
  const t = M.run(SAMPLES.invoices, f).results.out.table;
  assert.ok(Math.abs(t.rows.reduce((s, r) => s + r[2], 0) - owed) < .01);
});
test('trace: a total points back to the lines it came from', () => {
  const f = SAMPLES.invoices.files(), r = M.run(SAMPLES.invoices, f), t = r.results.out.table,
        from = M.trace(r, t, 0), lines = f['invoices.csv'].split('\n');
  assert.equal(from.filter(x => x.file === 'invoices.csv').length, t.rows[0][1]);
  for (const x of from)
    if (x.file === 'invoices.csv')
      assert.ok(lines[x.line - 1].toLowerCase().includes(t.rows[0][0].toLowerCase()));
});
test('command line: writes outputs, logs the run, skips a repeated file, retries a broken one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'millrace-')), flow = join(dir, 'flow.json'),
        inbox = join(dir, 'inbox'), out = join(dir, 'out'), log = [], s = SAMPLES.invoices, f = s.files();
  try {
    writeFileSync(flow, JSON.stringify(s));
    for (const [k, v] of Object.entries(f)) writeFileSync(join(dir, k), v);
    assert.equal(execute(flow, {out, log: x => log.push(x)}).code, 2);
    assert.match(readFileSync(join(out, 'reminders.csv'), 'utf8'), /Customer,Invoices,Owed/);
    mkdirSync(inbox);
    const w = watcher(flow, inbox, {on: 'bank.csv', out, settle: 30, log: x => log.push(x)});
    await w.first;
    writeFileSync(join(inbox, 'october.csv'), f['bank.csv']);
    writeFileSync(join(inbox, 'broken.csv'), 'a,b\n"open');
    const until = async fn => {
      for (let i = 0; i < 100 && !fn(); i++) await new Promise(ok => setTimeout(ok, 50));
      assert.ok(fn());
    };
    const n = () => existsSync(join(out, 'october', 'runs.jsonl'))
        ? readFileSync(join(out, 'october', 'runs.jsonl'), 'utf8').trim().split('\n').length
        : 0;
    await until(() => n() === 1 && log.some(x => /never closed/.test(x)));
    await w.sweep();
    await new Promise(ok => setTimeout(ok, 300));
    assert.equal(n(), 1);
    assert.ok(existsSync(join(inbox, 'october.csv')));
    assert.ok(!existsSync(join(out, 'broken', 'reminders.csv')));
    w.close();
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
