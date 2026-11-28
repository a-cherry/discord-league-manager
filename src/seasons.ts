// In season vs off-season (Roster Spec: "Checks"). In season means today falls
// between the active season's start and end dates, both inclusive, in UTC.
import type { SheetRow } from './sheet-rows.js';

export interface Season {
  season: number;
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD
}

// Google Sheets day 0 is 1899-12-30.
const SHEETS_EPOCH = Date.UTC(1899, 11, 30);
const DAY_MS = 24 * 60 * 60 * 1000;

// A date cell as YYYY-MM-DD. Staff-typed dates read as serial numbers (see
// readTabs); dates written as text are expected as YYYY-MM-DD already.
export function sheetDate(value: string): string {
  if (/^\d+(\.\d+)?$/.test(value)) {
    return new Date(SHEETS_EPOCH + Math.floor(Number(value)) * DAY_MS).toISOString().slice(0, 10);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  throw new Error(`not a date: "${value}"`);
}

// A checkbox cell as a boolean. Unformatted reads give TRUE or FALSE; text
// typed into the cell counts only if it says true, in any case.
export const sheetBoolean = (value: string) => value.toLowerCase() === 'true';

export const todayUtc = () => new Date().toISOString().slice(0, 10);

// A YYYY-MM-DD date as shown in Discord: "October 10, 2026". Written out because
// the league is international and 10/11/2026 reads differently by country.
export const formatDate = (isoDate: string) =>
  new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric',
  });

// The Seasons row marked active, if any. More than one is a sheet mistake staff must fix.
export function activeSeason(rows: SheetRow<'seasons'>[]): Season | undefined {
  const active = rows.filter((r) => sheetBoolean(r.values.active));
  if (active.length > 1) {
    throw new Error(`Seasons has ${active.length} active rows (sheet rows ${active.map((r) => r.rowNumber).join(', ')})`);
  }
  if (!active.length) return undefined;
  const v = active[0].values;
  return { season: Number(v.season), start: sheetDate(v.start_date), end: sheetDate(v.end_date) };
}

// ISO dates compare correctly as strings.
export const isInSeason = (season: Season | undefined, today = todayUtc()) =>
  season !== undefined && season.start <= today && today <= season.end;
