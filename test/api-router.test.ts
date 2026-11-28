// Behaviour every route shares: readiness and shutdown, the on/off switch and
// config, methods, unknown routes and parameters, caching, logging and the
// outage alert's text. Each endpoint's own data, filters and the lookup are in
// api-endpoints.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configFromEnv, createApi, loggedPath, outageAlert, recoveryAlert } from '../src/api/router.js';
import { FakeRefresher, fixtureLeague, fixtureResources, serve, testConfig } from './api-fixtures.js';

test('503 before start, before the first read lands, and from stop on', async () => {
  const notStarted = await serve({ start: false });
  const noSnapshot = await serve({ resources: null });
  try {
    for (const s of [notStarted, noSnapshot]) {
      const res = await s.request('/seasons');
      assert.equal(res.status, 503);
      assert.equal(res.headers.get('retry-after'), '10');
      assert.deepEqual(await res.json(), { error: { code: 'not_ready', message: 'Starting; try again shortly.' } });
    }
    // Before the key check: an unauthenticated caller learns only that it's starting.
    assert.equal((await noSnapshot.request('/seasons', { key: null })).status, 503);

    assert.equal((await notStarted.request('/nope')).status, 503);
  } finally {
    await notStarted.close();
    await noSnapshot.close();
  }

  const s = await serve();
  try {
    assert.equal((await s.request('/seasons')).status, 200);
    await s.api.stop();
    const res = await s.request('/seasons');
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error.message, 'Shutting down; try again shortly.');
  } finally {
    await s.close();
  }
});

test('API_ENABLED unset: the router passes everything on and never starts a read', async () => {
  let started = 0;
  const off = createApi(testConfig({ enabled: false }), {
    startRefresher: () => {
      started++;
      return new FakeRefresher();
    },
    log: () => {},
  });
  off.start();
  assert.equal(started, 0, 'no League DB reads');
  await off.stop();

  const s = await serve({ config: testConfig({ enabled: false }) });
  try {
    const res = await s.request('/seasons');
    assert.equal(res.status, 404);
    assert.doesNotMatch(res.headers.get('content-type') ?? '', /json/, "express's own 404, as if not mounted");
    assert.deepEqual(s.logs, [], 'not even logged');
  } finally {
    await s.close();
  }
});

test('configFromEnv: API_ENABLED must be true or 1', () => {
  const warnings: string[] = [];
  const warn = (m: string) => void warnings.push(m);
  assert.equal(configFromEnv({}, warn).enabled, false);
  assert.equal(configFromEnv({ API_ENABLED: 'true', API_KEYS: '' }, warn).enabled, true);
  assert.equal(configFromEnv({ API_ENABLED: '1' }, warn).enabled, true);
  assert.equal(configFromEnv({ API_ENABLED: 'yes' }, warn).enabled, false);
  assert.ok(warnings.some((w) => /API_ENABLED is "yes"/.test(w)));
  assert.ok(warnings.some((w) => /API_KEYS has no keys/.test(w)));
});

test('405 for anything but GET, with Allow', async () => {
  const s = await serve();
  try {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const res = await s.request('/seasons', { method });
      assert.equal(res.status, 405, method);
      assert.equal(res.headers.get('allow'), 'GET, HEAD');
      assert.equal((await res.json()).error.code, 'method_not_allowed');
    }
    assert.equal((await s.request('/seasons', { method: 'HEAD' })).status, 200);
  } finally {
    await s.close();
  }
});

test('404 for a route that does not exist, in the error envelope', async () => {
  const s = await serve();
  try {
    for (const path of ['/nope', '/seasons/5', '/']) {
      const res = await s.request(path);
      assert.equal(res.status, 404, path);
      assert.deepEqual(await res.json(), { error: { code: 'not_found', message: 'No such route.' } });
    }
  } finally {
    await s.close();
  }
});

test('400 for a parameter the route does not take', async () => {
  const s = await serve();
  try {
    const res = await s.request('/seasons?season=5');
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), {
      error: { code: 'bad_request', message: 'Unknown parameter season. This route takes none.' },
    });
  } finally {
    await s.close();
  }
});

test('a matching If-None-Match returns 304', async () => {
  const s = await serve();
  try {
    const first = await s.request('/seasons');
    const etag = first.headers.get('etag')!;
    assert.match(etag, /^"[\w-]{32}"$/);
    assert.equal(first.headers.get('cache-control'), 'private, no-cache');
    for (const header of [etag, `W/${etag}`, `"other", ${etag}`, '*']) {
      const again = await s.request('/seasons', { headers: { 'if-none-match': header } });
      assert.equal(again.status, 304, header);
      assert.equal(again.headers.get('etag'), etag);
      assert.equal(await again.text(), '');
    }
    assert.equal((await s.request('/seasons', { headers: { 'if-none-match': '"other"' } })).status, 200);
  } finally {
    await s.close();
  }
});

test('the ETag holds across refreshes that change nothing, and moves when the data does', async () => {
  const s = await serve();
  try {
    const etag = (await s.request('/seasons')).headers.get('etag')!;
    s.refresher.snapshot = { value: fixtureResources(), asOf: '2026-11-27T12:01:00.000Z' };
    const same = await s.request('/seasons', { headers: { 'if-none-match': etag } });
    assert.equal(same.status, 304, 'only as_of moved');

    const l = fixtureLeague();
    l.seasons[0].active = 'FALSE';
    s.refresher.snapshot = { value: fixtureResources(l), asOf: '2026-11-27T12:02:00.000Z' };
    const changed = await s.request('/seasons', { headers: { 'if-none-match': etag } });
    assert.equal(changed.status, 200);
    assert.notEqual(changed.headers.get('etag'), etag);
  } finally {
    await s.close();
  }
});

test('different query strings with different data get different ETags', async () => {
  const l = fixtureLeague();
  l.matches.push({ ...l.matches[0], match_id: 'M0002', week: '2' });
  const s = await serve({ resources: fixtureResources(l) });
  try {
    const week1 = (await s.request('/matches?week=1')).headers.get('etag');
    const week2 = (await s.request('/matches?week=2')).headers.get('etag');
    assert.ok(week1 && week2);
    assert.notEqual(week1, week2);
    assert.equal((await s.request('/matches?week=2', { headers: { 'if-none-match': week2 } })).status, 304);
  } finally {
    await s.close();
  }
});

test('without API_ID_SECRET or API_LOGO_BASE_URL the API never starts, and says why', async () => {
  for (const missing of [{ idSecret: '' }, { logoBaseUrl: '' }]) {
    let started = 0;
    const logs: string[] = [];
    const api = createApi(testConfig(missing), {
      startRefresher: () => {
        started++;
        return new FakeRefresher(fixtureResources());
      },
      log: (m) => void logs.push(m),
    });
    api.start();
    assert.equal(started, 0);
    assert.match(logs[0], /^not started: API_(ID_SECRET|LOGO_BASE_URL) not set; every request gets 503$/);
  }
});

test('the access log never shows a Discord ID from a path', () => {
  assert.equal(loggedPath('/api/v1/trainers/by-discord/1100000000000000001'), '/api/v1/trainers/by-discord/:discord_id');
  assert.equal(loggedPath('/api/v1/trainers/by-discord/1100000000000000001?x=1'), '/api/v1/trainers/by-discord/:discord_id?x=1');
  assert.equal(loggedPath('/api/v1/seasons'), '/api/v1/seasons');
});

test('the outage and recovery messages say what PokeTracker sees', () => {
  assert.equal(
    outageAlert(new Error('Quota exceeded.'), 10, '2026-11-27T12:00:00.000Z'),
    "**PKTR API**: the bot hasn't been able to read the League DB for about 10 minutes (10 failed reads in a row), " +
      'so PokeTracker is showing data from 2026-11-27T12:00:00.000Z. Last error: Quota exceeded. This is the only alert until it recovers.',
  );
  assert.match(outageAlert(new Error('x'), 10, undefined), /getting 503s \(no data loaded since the bot started\)/);
  assert.equal(
    recoveryAlert(42),
    '**PKTR API**: reading the League DB again after 42 failed reads (about 42 minutes); PokeTracker has current data.',
  );
});

test('the messages work out minutes from the refresh interval, and say 1 minute, not 1 minutes', () => {
  assert.match(outageAlert(new Error('x'), 1, undefined), /for about 1 minute \(1 failed read in a row\)/);
  assert.match(outageAlert(new Error('x'), 10, undefined, 30_000), /for about 5 minutes \(10 failed reads in a row\)/);
  assert.match(recoveryAlert(1), /after 1 failed read \(about 1 minute\)/);
  assert.match(recoveryAlert(4, 120_000), /after 4 failed reads \(about 8 minutes\)/);
});
