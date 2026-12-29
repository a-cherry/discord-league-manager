// Makes the #battle-reports image for one match tab, as /match submit does,
// and saves it instead of posting it. Reads only. Use it to check the image
// after a layout change to the match template (see REPORT_RANGE).
//
//   npm run report-image -- <tab link> [--out dir]
//
// Writes <out>/report.pdf (the export as Google returns it) and
// <out>/report.png (what would be posted). <out> defaults to report-smoke.
import './load-env.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fetchReportPdf, renderReportPng } from '../src/match/report-image.js';
import { parseSheetLink } from '../src/sheet-links.js';

const { values, positionals } = parseArgs({ allowPositionals: true, strict: false, options: { out: { type: 'string' } } });
const link = positionals[0] ? parseSheetLink(positionals[0]) : undefined;
if (!link?.spreadsheetId || !link.gid) throw new Error('Usage: npm run report-image -- <tab link, with #gid=> [--out dir]');
const out = typeof values.out === 'string' ? values.out : 'report-smoke';

let started = Date.now();
const pdf = await fetchReportPdf({ spreadsheetId: link.spreadsheetId, gid: link.gid });
console.log(`export: ${Math.round(pdf.length / 1024)} KB in ${Date.now() - started} ms`);
started = Date.now();
const png = await renderReportPng(pdf);
console.log(`render: ${Math.round(png.length / 1024)} KB in ${Date.now() - started} ms`);

await mkdir(out, { recursive: true });
await writeFile(join(out, 'report.pdf'), pdf);
await writeFile(join(out, 'report.png'), png);
console.log(`wrote ${join(out, 'report.pdf')} and ${join(out, 'report.png')}`);
