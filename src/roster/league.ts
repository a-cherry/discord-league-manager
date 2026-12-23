// The League DB data a roster request is checked against, read in one request.
import { activeSeason, todayUtc, type Season } from '../seasons.js';
import { readTabs, type Row, type SheetRow } from '../sheet-rows.js';

export type Trainer = Row<'trainers'>;
export type Gym = Row<'gyms'>;

export interface League {
  trainers: SheetRow<'trainers'>[];
  gyms: SheetRow<'gyms'>[];
  requests: SheetRow<'rosterRequests'>[];
  history: SheetRow<'rosterHistory'>[];
  season: Season | undefined;
  today: string; // YYYY-MM-DD, UTC
}

export async function loadLeague(): Promise<League> {
  const [trainers, gyms, requests, history, seasons] = await readTabs(
    'trainers', 'gyms', 'rosterRequests', 'rosterHistory', 'seasons',
  );
  for (const r of requests) rememberRequest(r.values);
  return { trainers, gyms, requests, history, season: activeSeason(seasons), today: todayUtc() };
}

// A request's gym and type never change, so they're kept from every read.
// A staff button needs the gym to pick its lock before it reads the sheet.
const known = new Map<string, { gym_id: string; type: string }>();

export function rememberRequest(req: { request_id: string; gym_id: string; type: string }): void {
  known.set(req.request_id, { gym_id: req.gym_id, type: req.type });
}

// Reads Roster requests only for a request this process hasn't seen.
export async function requestInfo(requestId: string): Promise<{ gym_id: string; type: string } | undefined> {
  if (!known.has(requestId)) {
    const [requests] = await readTabs('rosterRequests');
    for (const r of requests) rememberRequest(r.values);
  }
  return known.get(requestId);
}

export const findTrainer = (league: League, discordId: string) =>
  league.trainers.find((t) => t.values.discord_id === discordId)?.values;

export const findGym = (league: League, gymId: string) =>
  league.gyms.find((g) => g.values.gym_id === gymId)?.values;

export const gymName = (league: League, gymId: string) => findGym(league, gymId)?.name ?? gymId;

export const mention = (discordId: string) => `<@${discordId}>`;

export interface SeasonMoves {
  gyms: string[]; // gym_ids the trainer has been on since the start date, in order
  left: Map<string, string>; // gym_id -> date (YYYY-MM-DD) they last left it this season
  syncedOff: string; // gym_id the nightly sync took them off, if that was their latest move, else ''
  rejoined: string; // gym_id they left and came back to this season, else ''
}

// From Roster history: their gym at the start date, plus every gym joined or left
// since. Import rows count as their gym at the start whatever their timestamp,
// so the import never counts as the season's one switch (Bot Spec: "Initial population").
export function seasonMoves(league: League, discordId: string, start: string): SeasonMoves {
  const rows = league.history
    .map((r) => r.values)
    .filter((r) => r.discord_id === discordId)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  let atStart = '';
  const joined: string[] = [];
  const left = new Map<string, string>();
  let syncedOff = '';
  let rejoined = '';
  for (const r of rows) {
    const date = r.timestamp.slice(0, 10);
    if (r.source === 'import' || date < start) {
      atStart = r.after_gym_id;
      continue;
    }
    if (r.after_gym_id !== r.before_gym_id) {
      syncedOff = r.source === 'sync' ? r.before_gym_id : '';
      if (left.has(r.after_gym_id)) rejoined = r.after_gym_id;
    }
    if (r.after_gym_id && r.after_gym_id !== r.before_gym_id) joined.push(r.after_gym_id);
    if (r.before_gym_id && r.before_gym_id !== r.after_gym_id) left.set(r.before_gym_id, date);
  }
  return { gyms: [...new Set([atStart, ...joined].filter(Boolean))], left, syncedOff, rejoined };
}
