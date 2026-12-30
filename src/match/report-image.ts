// The match report image for #battle-reports: the tab's report area exported
// as a one-page PDF (Sheets has no image export), then turned into a cropped
// PNG by report-render.ts in a separate process. Nothing is stored.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { retryDropped } from '../dropped.js';
import { accessToken } from '../google.js';
import { withLock } from '../locks.js';
import type { SheetLink } from '../sheet-links.js';

// The report's cells on the S5 template: row 4 is its top maroon edge, row 46
// its bottom one, column B its left edge and V its right. Everything outside
// is the tab's gray filler, which an export would include. Like the anchors in
// parse.ts, a layout edit to the template must update this.
export const REPORT_RANGE = 'B4:V46';

// What File > Download > PDF gives for the report alone: one landscape page,
// fitted to its width, no gridlines, titles or page numbers.
export function reportExportUrl({ spreadsheetId, gid }: SheetLink, range = REPORT_RANGE): string {
  const params = new URLSearchParams({
    format: 'pdf',
    gid: gid ?? '',
    range,
    size: 'letter',
    portrait: 'false',
    fitw: 'true',
    gridlines: 'false',
    printtitle: 'false',
    sheetnames: 'false',
    pagenum: 'UNDEFINED',
    fzr: 'false',
    top_margin: '0.25',
    bottom_margin: '0.25',
    left_margin: '0.25',
    right_margin: '0.25',
  });
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?${params}`;
}

// Takes 1.5 to 3 seconds in testing.
const EXPORT_TIMEOUT_MS = 60_000;
// Takes under a second in testing.
const RENDER_TIMEOUT_MS = 30_000;
// A report PNG is about 300 KB; anything near Discord's upload limit is wrong.
const MAX_PNG_BYTES = 8 * 1024 * 1024;

export async function fetchReportPdf(link: SheetLink): Promise<Uint8Array> {
  const token = await accessToken();
  const res = await retryDropped(() => fetch(reportExportUrl(link), {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(EXPORT_TIMEOUT_MS),
  }));
  if (!res.ok) throw new Error(`The report export failed: ${res.status}`);
  if (!res.headers.get('content-type')?.includes('application/pdf')) {
    throw new Error(`The report export returned ${res.headers.get('content-type')}, not a PDF`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

// report-render next to this module: .js when built, .ts under tsx (dev and
// tests), which then needs tsx's loader flags from this process.
function renderCommand(): string[] {
  const self = fileURLToPath(import.meta.url);
  const script = self.replace(/report-image\.(ts|js)$/, 'report-render.$1');
  return self.endsWith('.ts') ? [...process.execArgv.filter((a) => !a.startsWith('--inspect')), script] : [script];
}

// One render at a time: each takes about 270 MB at its peak, on top of the bot.
export function renderReportPng(pdf: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  return withLock('report-render', () => new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    const child = spawn(process.execPath, renderCommand(), { stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => child.kill('SIGKILL'), RENDER_TIMEOUT_MS);
    child.stdout.on('data', (b: Buffer) => {
      size += b.length;
      if (size > MAX_PNG_BYTES) child.kill('SIGKILL');
      else out.push(b);
    });
    child.stderr.on('data', (b: Buffer) => err.push(b));
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) return resolve(new Uint8Array(Buffer.concat(out)));
      const why = signal ? `stopped (${signal}, over ${RENDER_TIMEOUT_MS / 1000}s or too large)` : Buffer.concat(err).toString().trim();
      reject(new Error(`The report render failed: ${why || `exit ${code}`}`));
    });
    // A child that dies early closes stdin; its exit code says why.
    child.stdin.on('error', () => {});
    child.stdin.end(pdf);
  }));
}

export async function battleReportImage(link: SheetLink): Promise<Uint8Array<ArrayBuffer>> {
  return renderReportPng(await fetchReportPdf(link));
}
