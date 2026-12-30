// Gyms rows as the API serves them, with each gym's division by season and its
// regroup in the active one. Pure: no Sheets or Discord imports.
import type { Season } from '../../seasons.js';
import type { Row } from '../../sheet-rows.js';
import { wholeNumber } from './season.js';

export interface GymResource {
  id: string;
  name: string;
  abbreviation: string | null;
  status: string;
  division: string | null; // in the active season
  divisions: { season: number; division: string }[];
  regroup: string | null; // in the active season, null until staff fill it in
  logo_url: string;
}

// The statuses the Gyms tab holds. A filter for anything else is a 400.
export const GYM_STATUSES = ['active', 'inactive', 'relegated'] as const;

export function mapGyms(
  gyms: Row<'gyms'>[], divisions: Row<'divisions'>[], active: Season | undefined, logoBaseUrl: string,
): GymResource[] {
  const base = logoBaseUrl.replace(/\/+$/, '');
  return gyms.map((g) => {
    const own = divisions
      .filter((d) => d.gym_id === g.gym_id)
      .map((d) => ({ season: wholeNumber(d.season, 'Divisions season'), division: d.division, regroup: d.regroup }))
      .sort((a, b) => a.season - b.season);
    const current = own.find((d) => d.season === active?.season);
    return {
      id: g.gym_id,
      name: g.name,
      abbreviation: g.abbreviation || null,
      status: g.status,
      division: current?.division ?? null,
      divisions: own.map(({ season, division }) => ({ season, division })),
      regroup: current?.regroup || null,
      // Built unconditionally: a missing logo is a broken image PKTR handles.
      logo_url: `${base}/${g.gym_id}.png`,
    };
  });
}
