import assert from 'node:assert/strict';
import { test } from 'node:test';
import { postFile } from '../src/discord.js';
import { postBattleReport } from '../src/match/announce.js';
import type { GymScore } from '../src/match/format.js';
import { REPORT_RANGE, renderReportPng, reportExportUrl } from '../src/match/report-image.js';
import { contentBox } from '../src/match/report-render.js';

const SHEET_ID = '1xaTNBCumylo92Q6-_DVXR-CQFw59i5BOu0Xf4aDS6fg';
const phoenix: GymScore = { gymId: 'G022', name: 'Phoenix', emote: ':phoenix~1:', score: 9 };
const summit: GymScore = { gymId: 'G025', name: 'Summit', emote: '', score: 10 };

// An RGBA image, white except a filled rectangle.
function image(width: number, height: number, fill?: { x: number; y: number; w: number; h: number }) {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  if (fill) {
    for (let y = fill.y; y < fill.y + fill.h; y++) {
      for (let x = fill.x; x < fill.x + fill.w; x++) data.set([140, 39, 39, 255], (y * width + x) * 4);
    }
  }
  return data;
}

// A one-page letter landscape PDF (792x612 pt) with one filled rectangle,
// x 100 to 300 and y 50 to 150 from the bottom-left corner.
function pdfWithRect(): Uint8Array {
  const content = '0.55 0.15 0.15 rg 100 50 200 100 re f';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 792 612] /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

const pngSize = (png: Uint8Array) => {
  const view = new DataView(png.buffer, png.byteOffset);
  return { width: view.getUint32(16), height: view.getUint32(20) };
};

test('the export URL asks for the report range of the tab as one fitted landscape PDF', () => {
  const url = new URL(reportExportUrl({ spreadsheetId: SHEET_ID, gid: '777' }));
  assert.equal(url.origin + url.pathname, `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export`);
  const p = Object.fromEntries(url.searchParams);
  assert.equal(p.format, 'pdf');
  assert.equal(p.gid, '777');
  assert.equal(p.range, REPORT_RANGE);
  assert.equal(p.portrait, 'false');
  assert.equal(p.fitw, 'true');
  assert.equal(p.gridlines, 'false');
});

test('contentBox finds the non-white area, and nothing on a blank page', () => {
  assert.deepEqual(contentBox(image(20, 10, { x: 3, y: 2, w: 5, h: 4 }), 20, 10), { x: 3, y: 2, width: 5, height: 4 });
  assert.deepEqual(contentBox(image(4, 4, { x: 0, y: 0, w: 4, h: 4 }), 4, 4), { x: 0, y: 0, width: 4, height: 4 });
  assert.equal(contentBox(image(20, 10), 20, 10), undefined);
});

test('the render process turns a PDF into a PNG cropped to its content', async () => {
  const png = await renderReportPng(pdfWithRect());
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'a PNG');
  // 200x100 pt at scale 2, give or take a pixel of antialiasing at each edge.
  const { width, height } = pngSize(png);
  assert.ok(Math.abs(width - 400) <= 2, `width ${width}`);
  assert.ok(Math.abs(height - 200) <= 2, `height ${height}`);
});

test('a render of something that is not a PDF fails with the reason', async () => {
  await assert.rejects(renderReportPng(new TextEncoder().encode('not a pdf')), /The report render failed: \S/);
});

test('the battle report posts the gyms in sheet order with the image attached', async () => {
  process.env.DISCORD_BATTLE_REPORTS_CHANNEL_ID = '900000000000000002';
  const posts: { channelId: string; content: string; name: string; type: string; size: number }[] = [];
  await postBattleReport('g', phoenix, summit, new Uint8Array([1, 2, 3]), {
    renderEmote: async (_g, e) => `<${e}123>`,
    postFile: async (channelId, content, f) => { posts.push({ channelId, content, name: f.name, type: f.type, size: f.data.length }); },
  });
  assert.deepEqual(posts, [{
    channelId: '900000000000000002', content: '<:phoenix~1:123> **Phoenix** vs **Summit**',
    name: 'match-report.png', type: 'image/png', size: 3,
  }]);
});

test('postFile sends the message and the file as multipart, with no pings', async (t) => {
  process.env.DISCORD_BOT_TOKEN ??= 'test-token';
  let sent: { url: string; headers: Record<string, string>; body: FormData } | undefined;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    sent = { url, headers: init.headers as Record<string, string>, body: init.body as FormData };
    return new Response('{}', { status: 200 });
  });
  await postFile('42', 'hello', { name: 'match-report.png', data: new Uint8Array([1, 2, 3]), type: 'image/png' });
  assert.equal(sent!.url, 'https://discord.com/api/v10/channels/42/messages');
  assert.equal(sent!.headers['Content-Type'], undefined, 'fetch sets the multipart boundary');
  const { nonce, ...payload } = JSON.parse(sent!.body.get('payload_json') as string);
  assert.match(nonce, /^[0-9a-f]{24}$/, "within Discord's 25 characters");
  assert.deepEqual(payload, {
    enforce_nonce: true, content: 'hello', allowed_mentions: { parse: [] }, attachments: [{ id: 0, filename: 'match-report.png' }],
  });
  const file = sent!.body.get('files[0]') as File;
  assert.equal(file.name, 'match-report.png');
  assert.equal(file.type, 'image/png');
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [1, 2, 3]);
});

const dropped = (code: string) => new TypeError('fetch failed', { cause: Object.assign(new Error(`write ${code}`), { code }) });
const upload = { name: 'a.png', data: new Uint8Array([1]), type: 'image/png' };

test('postFile retries a dropped connection with the same nonce, so it cannot post twice', async (t) => {
  process.env.DISCORD_BOT_TOKEN ??= 'test-token';
  const nonces: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    nonces.push(JSON.parse((init.body as FormData).get('payload_json') as string).nonce);
    if (nonces.length === 1) throw dropped('EPIPE');
    if (nonces.length === 2) throw dropped('ECONNRESET');
    return new Response('{}', { status: 200 });
  });
  await postFile('42', 'hello', upload);
  assert.equal(nonces.length, 3);
  assert.equal(new Set(nonces).size, 1);
});

test('postFile gives up after two retries, and does not retry other failures', async (t) => {
  process.env.DISCORD_BOT_TOKEN ??= 'test-token';
  let calls = 0;
  let fail: () => Response = () => { throw dropped('EPIPE'); };
  t.mock.method(globalThis, 'fetch', async () => { calls++; return fail(); });
  await assert.rejects(postFile('42', 'hello', upload), /fetch failed/);
  assert.equal(calls, 3);
  calls = 0;
  fail = () => new Response('no', { status: 403 });
  await assert.rejects(postFile('42', 'hello', upload), /403/);
  assert.equal(calls, 1);
});
