// Posts the match results embed to DISCORD_MATCH_RESULTS_ANNOUNCEMENTS_CHANNEL_ID:
// the winner's emote and bold name, "defeated", the loser's, and the bold score,
// with the embed timestamp. And the report image to DISCORD_BATTLE_REPORTS_CHANNEL_ID.
import { postEmbed, postFile, renderEmote, type Embed, type Upload } from '../discord.js';
import { announcementText, battleReportText, type GymScore } from './format.js';

export function resultsChannelId(): string {
  const id = process.env.DISCORD_MATCH_RESULTS_ANNOUNCEMENTS_CHANNEL_ID;
  if (!id) throw new Error('DISCORD_MATCH_RESULTS_ANNOUNCEMENTS_CHANNEL_ID is not set');
  return id;
}

export function battleReportsChannelId(): string {
  const id = process.env.DISCORD_BATTLE_REPORTS_CHANNEL_ID;
  if (!id) throw new Error('DISCORD_BATTLE_REPORTS_CHANNEL_ID is not set');
  return id;
}

// The Discord calls this needs; tests pass stubs.
export interface AnnounceClient {
  renderEmote: (guildId: string, emote: string) => Promise<string>;
  postEmbed: (channelId: string, embed: Embed) => Promise<unknown>;
}

// The Gyms emote column holds :name: as staff type it; a bot message needs
// <:name:id>. A blank emote stays blank.
const withEmote = async (render: AnnounceClient['renderEmote'], guildId: string, g: GymScore) =>
  ({ ...g, emote: g.emote.trim() ? await render(guildId, g.emote) : '' });

export async function announceResult(
  guildId: string, left: GymScore, right: GymScore, now = new Date(), discord: AnnounceClient = { renderEmote, postEmbed },
): Promise<void> {
  const channelId = resultsChannelId();
  const [l, r] = await Promise.all([withEmote(discord.renderEmote, guildId, left), withEmote(discord.renderEmote, guildId, right)]);
  await discord.postEmbed(channelId, { description: announcementText(l, r), timestamp: now.toISOString() });
}

export interface BattleReportClient {
  renderEmote: AnnounceClient['renderEmote'];
  postFile: (channelId: string, content: string, file: Upload) => Promise<unknown>;
}

// "<emote> **Left gym** vs <emote> **Right gym**" with the report image under it.
export async function postBattleReport(
  guildId: string, left: GymScore, right: GymScore, png: Uint8Array<ArrayBuffer>, discord: BattleReportClient = { renderEmote, postFile },
): Promise<void> {
  const channelId = battleReportsChannelId();
  const [l, r] = await Promise.all([withEmote(discord.renderEmote, guildId, left), withEmote(discord.renderEmote, guildId, right)]);
  await discord.postFile(channelId, battleReportText(l, r), { name: 'match-report.png', data: png, type: 'image/png' });
}
