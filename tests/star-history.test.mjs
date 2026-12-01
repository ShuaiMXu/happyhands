import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFile, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const exec = promisify(execFile);
const assets = ['star-history.json', 'star-history-light.svg', 'star-history-dark.svg'];
const week = date => Date.parse(date) / 1000;
const rows = [
  {week: week('2026-11-08'), days: [0, 0, 1, 0, 1, 0, 0], total: 2},
  {week: week('2026-11-01'), days: [0, 0, 0, 0, 0, 0, 0], total: 0},
  {week: week('2026-10-25'), days: [1, 0, 0, 0, 0, 0, 0], total: 1},
];

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'hh-star-history-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await mkdir(join(root, 'scripts'));
  await mkdir(join(root, 'assets', 'readme'), {recursive: true});
  const script = join(root, 'scripts', 'update-star-history.mjs');
  const mock = join(root, 'mock-github.mjs');
  await copyFile(new URL('../scripts/update-star-history.mjs', import.meta.url), script);
  // Mock the gh process inside Node so this check also runs on Windows.
  await writeFile(mock, `
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
const fixture = JSON.parse(process.env.HH_STAR_FIXTURE);
childProcess.execFileSync = (command, args) => {
  if (command !== 'gh' || args[0] !== 'api') throw new Error('Unexpected command');
  if (fixture.failure) throw new Error('GitHub authentication failed');
  return JSON.stringify(args.includes('--paginate') ? fixture.pages : {created_at: fixture.created, stargazers_count: fixture.count});
};
syncBuiltinESMExports();
const NativeDate = Date;
globalThis.Date = class extends NativeDate {
  constructor(...args) { super(...(args.length ? args : [fixture.now])); }
  static now() { return NativeDate.parse(fixture.now); }
};
`);
  return {
    run: (overrides = {}) => exec(process.execPath, ['--import', pathToFileURL(mock).href, script], {
      cwd: root,
      env: {...process.env, HH_STAR_FIXTURE: JSON.stringify({pages: [rows.slice(0, 1), rows.slice(1)], count: 4, created: '2026-10-25T14:10:24Z', now: '2026-11-12T01:23:00Z', ...overrides})},
    }),
    read: () => Promise.all(assets.map(name => readFile(join(root, 'assets', 'readme', name), 'utf8'))),
  };
}

test('same-day unchanged star snapshots are byte-identical; new dates and stars refresh all assets', async t => {
  const f = await fixture(t);
  await f.run();
  const initial = await f.read();
  const snapshot = JSON.parse(initial[0]);
  assert.equal(snapshot.totalStars, 3);
  assert.equal('starredInLast7Days' in snapshot, false);
  assert.deepEqual(snapshot.series.at(-1), {date: '2026-11-08', stars: 3});
  assert.ok(initial[1].includes('3 stars in GitHub star history, collected 2026-11-12'));
  assert.ok(initial[2].includes('3 stars in GitHub star history, collected 2026-11-12'));
  await f.run({now: '2026-11-12T15:00:00Z'});
  assert.deepEqual(await f.read(), initial);
  await f.run({now: '2026-11-12T15:00:00Z', pages: [[{...rows[0], total: 3, days: [0, 0, 1, 0, 2, 0, 0]}, ...rows.slice(1)]], count: 4});
  const changed = await f.read();
  assert.ok(changed.every((content, index) => content !== initial[index]));
  assert.equal(JSON.parse(changed[0]).generatedAt, '2026-11-12T15:00:00.000Z');
  await f.run({now: '2026-11-13T01:23:00Z'});
  const nextDay = await f.read();
  assert.ok(nextDay.every((content, index) => content !== initial[index]));
  assert.deepEqual(JSON.parse(nextDay[0]).series.at(-1), {date: '2026-11-08', stars: 3});
});

test('API errors and malformed, missing or out-of-order weeks retain every chart asset', async t => {
  const f = await fixture(t);
  await f.run();
  const initial = await f.read();
  for (const overrides of [
    {failure: true},
    {pages: []},
    {pages: [[rows[0], rows[2]]]},
    {pages: [[rows[0], rows[0], ...rows.slice(1)]]},
    {pages: [[...rows].reverse()]},
    {pages: [[{...rows[0], total: 9}, ...rows.slice(1)]]},
    {pages: [rows.slice(0, 2)]},
    {pages: [[{...rows[0], week: week('2026-11-15')}, ...rows.slice(1)]]},
    {now: '2026-11-17T01:23:00Z'},
    {created: '2026-11-03T14:10:24Z'},
  ]) {
    await assert.rejects(f.run(overrides));
    assert.deepEqual(await f.read(), initial);
  }
});

test('non-UTC calendar weeks spanning daylight saving changes refresh without requiring UTC Sundays', async t => {
  const f = await fixture(t);
  for (const {created, now, boundaries} of [
    {
      // New York's spring change produces a 167-hour week.
      created: '2026-03-01T14:10:24Z', now: '2026-03-19T01:23:00Z',
      boundaries: ['2026-03-15T00:00:00-04:00', '2026-03-08T00:00:00-05:00', '2026-03-01T00:00:00-05:00'],
    },
    {
      // Sydney's autumn change produces a 169-hour week and UTC Saturday dates.
      created: '2026-03-28T14:10:24Z', now: '2026-04-15T01:23:00Z',
      boundaries: ['2026-04-12T00:00:00+10:00', '2026-04-05T00:00:00+11:00', '2026-03-29T00:00:00+11:00'],
    },
  ]) {
    const shiftedRows = rows.map((row, index) => ({...row, week: week(boundaries[index])}));
    await f.run({created, now, pages: [[shiftedRows[0]], shiftedRows.slice(1)]});
    const initial = await f.read();
    const snapshot = JSON.parse(initial[0]);
    assert.equal(snapshot.totalStars, 3);
    assert.deepEqual(snapshot.series, shiftedRows.toReversed().map((row, index) => ({
      date: new Date(row.week * 1000).toISOString().slice(0, 10), stars: index === 2 ? 3 : 1,
    })));
    // Truncated pagination and a skipped internal week still retain the last good assets.
    for (const incomplete of [shiftedRows.slice(0, -1), [shiftedRows[0], shiftedRows[2]]]) {
      await assert.rejects(f.run({created, now, pages: [incomplete]}));
      assert.deepEqual(await f.read(), initial);
    }
  }
});

test('a Sunday refresh includes the open week without plotting its future days', async t => {
  const f = await fixture(t);
  const open = {week: week('2026-11-15'), days: [2, 0, 0, 0, 0, 0, 0], total: 2};
  await f.run({now: '2026-11-15T08:00:00Z', pages: [[open, ...rows]], count: 6});
  const [json, light, dark] = await f.read();
  const {series, totalStars} = JSON.parse(json);
  assert.equal(totalStars, 5);
  assert.deepEqual(series.at(-1), {date: '2026-11-15', stars: 5});
  assert.ok(series.some(row => row.date === '2026-11-01' && row.stars === 1));
  for (const chart of [light, dark]) assert.doesNotMatch(chart, /2026-11-21|last 7 days/);
});
