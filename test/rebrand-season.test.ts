// Rebrands in season: allowed, with a bold card warning and a note to the leader. Disbands stay off-season only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkDisband, checkRebrand, rebrandNote, rebrandWarnings } from '../src/roster/checks.js';
import type { League } from '../src/roster/league.js';
import { cardText, newRequest } from '../src/roster/requests.js';
import { league as fixture } from './fixtures.js';

const SEASON = { season: 9, start: '2026-01-01', end: '2026-12-31' };

function makeLeague(today: string): League {
  const l = fixture();
  return { trainers: l.trainers, gyms: l.gyms, requests: [], history: [], season: SEASON, today };
}

const inSeason = () => makeLeague('2026-06-01');
const offSeason = () => makeLeague('2027-02-01');
const gymOf = (l: League) => l.gyms.find((g) => g.values.status === 'active')!.values;
const change = { name: 'Totally New Gym', abbreviation: 'TNG', emote: '🔥' };

test('a rebrand passes its checks in season', () => {
  const l = inSeason();
  assert.equal(checkRebrand(l, gymOf(l), change, []), undefined);
});

test('a disband is still refused in season', () => {
  const l = inSeason();
  assert.equal(checkDisband(l, gymOf(l)), 'Disbands are off-season only.');
  assert.equal(checkDisband(offSeason(), gymOf(offSeason())), undefined);
});

test('an in-season rebrand card carries the bold warning', () => {
  const l = inSeason();
  const req = newRequest(l, 'rebrand', '111', '', gymOf(l).gym_id, change);
  const text = cardText(req, '@Gym', undefined, rebrandWarnings(l));
  assert.match(text, /\nWarning: \*\*Rebrands are not allowed during the season\. Approve only in special cases\.\*\*$/);
  assert.equal(rebrandNote(l), 'Rebrands during the season are approved only in special cases.');
});

test('an off-season rebrand has no warning or note', () => {
  const l = offSeason();
  assert.deepEqual(rebrandWarnings(l), []);
  assert.equal(rebrandNote(l), undefined);
  const req = newRequest(l, 'rebrand', '111', '', gymOf(l).gym_id, change);
  assert.doesNotMatch(cardText(req, '@Gym', undefined, rebrandWarnings(l)), /Warning/);
});
