// Season moves: the one transfer, and rejoining after the nightly sync's removal.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addWarnings, checkAdd } from '../src/roster/checks.js';
import type { Gym, League } from '../src/roster/league.js';
import type { Row } from '../src/sheet-rows.js';

const T = '100';
const gym = (id: string): Gym => ({ gym_id: id, name: `Gym ${id}`, status: 'active' }) as Gym;

type Move = [date: string, before: string, after: string, source: string];
const IMPORT_A: Move = ['2026-09-20', '', 'A', 'import'];

const league = (moves: Move[], today = '2026-11-20'): League => ({
  trainers: [],
  gyms: ['A', 'B', 'C'].map((id, i) => ({ rowNumber: i + 2, values: gym(id) })),
  requests: [],
  history: moves.map(([date, before, after, source], i) => ({
    rowNumber: i + 2,
    values: {
      discord_id: T, timestamp: `${date}T04:00:00.000Z`, before_gym_id: before, after_gym_id: after, source,
    } as Row<'rosterHistory'>,
  })),
  season: { season: 5, start: '2026-10-01', end: '2026-12-31' },
  today,
});

const add = (l: League, id: string) => checkAdd(l, T, gym(id), 'trainer');
const warn = (l: League, id: string) => addWarnings(l, T, gym(id));

const SYNC_A: Move = ['2026-10-10', 'A', '', 'sync'];
const REJOIN_A: Move = ['2026-10-12', '', 'A', 'request'];
const SWITCHED: Move[] = [IMPORT_A, ['2026-10-05', 'A', '', 'request'], ['2026-10-06', '', 'B', 'request']];

test('removed by sync: may rejoin, with a card warning, or join another gym', () => {
  const l = league([IMPORT_A, SYNC_A]);
  assert.equal(add(l, 'A'), undefined);
  assert.match(warn(l, 'A')[0], /uses <@100>'s season 5 transfer/);
  assert.equal(add(l, 'B'), undefined);
  assert.deepEqual(warn(l, 'B'), []);
});

test('switched, then removed by sync: may rejoin only the latest gym, as an exception', () => {
  const l = league([...SWITCHED, ['2026-10-10', 'B', '', 'sync']]);
  assert.equal(add(l, 'B'), undefined);
  assert.match(warn(l, 'B')[0], /already used .* exception/);
  assert.match(add(l, 'A')!, /can't rejoin/);
  assert.match(add(l, 'C')!, /already switched gyms/);
});

test('removed by sync from both gyms: only the latest may be rejoined', () => {
  const l = league([IMPORT_A, SYNC_A, ['2026-10-12', '', 'B', 'request'], ['2026-10-20', 'B', '', 'sync']]);
  assert.equal(add(l, 'B'), undefined);
  assert.match(add(l, 'A')!, /can't rejoin/);
});

test('rejoined, then removed by request: no gym may add them', () => {
  const l = league([IMPORT_A, SYNC_A, REJOIN_A, ['2026-10-20', 'A', '', 'request']]);
  assert.match(add(l, 'A')!, /can't rejoin/);
  assert.match(add(l, 'B')!, /used their season 5 transfer to rejoin Gym A/);
});

test('rejoined, then removed by sync again: may rejoin as an exception, not switch', () => {
  const l = league([IMPORT_A, SYNC_A, REJOIN_A, ['2026-10-20', 'A', '', 'sync']]);
  assert.equal(add(l, 'A'), undefined);
  assert.match(warn(l, 'A')[0], /already used .* exception/);
  assert.match(add(l, 'B')!, /used their season 5 transfer to rejoin Gym A/);
});

test('removed by request: may not rejoin, may join another gym', () => {
  const l = league([IMPORT_A, ['2026-10-10', 'A', '', 'request']]);
  assert.match(add(l, 'A')!, /left Gym A on October 10, 2026/);
  assert.equal(add(l, 'B'), undefined);
});

test('a role change after rejoining keeps the transfer used', () => {
  const l = league([
    IMPORT_A, SYNC_A, REJOIN_A, ['2026-10-15', 'A', 'A', 'request'], ['2026-10-20', 'A', '', 'request'],
  ]);
  assert.match(add(l, 'B')!, /used their season 5 transfer/);
});

test('a sync removal before the season starts costs nothing', () => {
  const l = league([['2026-08-01', '', 'A', 'request'], ['2026-09-25', 'A', '', 'sync'], REJOIN_A, ['2026-10-20', 'A', '', 'request']]);
  assert.equal(add(l, 'B'), undefined);
});

test('off-season: no limits and no warnings', () => {
  const l = league([...SWITCHED, ['2026-10-10', 'B', '', 'sync']], '2027-01-05');
  for (const id of ['A', 'B', 'C']) assert.equal(add(l, id), undefined);
  assert.deepEqual(warn(l, 'B'), []);
});
