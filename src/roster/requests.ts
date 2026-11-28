// Roster requests rows and their staff approval cards (Roster Spec: "Making a request", "Approval").
import { getLeagueConfig } from '../config.js';
import { cachedRoles, editMessage, escapeMarkdown, listMessages, postMessage, type ActionRow, type Message } from '../discord.js';
import type { Row } from '../sheet-rows.js';
import { playerOrCoach } from '../roles.js';
import { findTrainer, mention, type League } from './league.js';

export type RosterRequest = Row<'rosterRequests'>;
export type RequestType = 'add' | 'remove' | 'update-trainer' | 'rebrand' | 'disband';

// R0001, R0002, ... in order, like gym IDs. Callers hold the 'requests' lock
// from reading the tab until the new row is written, so two requests can't share an ID.
export function nextRequestId(league: League): string {
  const max = Math.max(0, ...league.requests.map((r) => Number(/^R(\d+)$/.exec(r.values.request_id)?.[1] ?? 0)));
  return `R${String(max + 1).padStart(4, '0')}`;
}

// The `change` column: a JSON object, e.g. {"role":"non-playing"}, blank when
// empty. JSON because a rebrand's gym name can hold any character.
export const formatChange = (change: Record<string, string>) =>
  Object.keys(change).length ? JSON.stringify(change) : '';

export const parseChange = (change: string): Record<string, string> => (change ? JSON.parse(change) : {});

// Rebrand and disband change the gym itself and have no target trainer.
export const isGymRequest = (type: string) => type === 'rebrand' || type === 'disband';

// A leadership by its Discord role name.
export function leadershipTitle(leadership: string): string | undefined {
  const { roles } = getLeagueConfig();
  return ({ leader: roles.gymLeader, 'vice-leader': roles.gymViceLeader } as Record<string, string>)[leadership];
}

// Defined in src/roles.ts, which has no Discord imports so the API can share
// it; re-exported here for the roster code that imports it from this module.
export { playerOrCoach } from '../roles.js';

// An update-trainer's parts: the leadership it appoints, if any, and the move,
// if the role changes or the target steps down from leadership.
function trainerUpdate(req: RosterRequest) {
  const change = parseChange(req.change);
  const steppingDown = change.leadership === 'none';
  const from = (steppingDown && leadershipTitle(req.snapshot_leadership)) || playerOrCoach(req.snapshot_role);
  return {
    appoint: leadershipTitle(change.leadership),
    move: change.role || steppingDown ? `from ${from} to ${playerOrCoach(change.role ?? req.snapshot_role)}` : undefined,
  };
}

// An update-trainer as a phrase, for the post and replies or, in the past
// tense, the announcement.
export function describeUpdate(req: RosterRequest, past = false): string {
  const { appoint, move } = trainerUpdate(req);
  const target = mention(req.target);
  const [appointVerb, moveVerb] = past ? ['appointed', 'moved'] : ['appoint', 'move'];
  if (appoint) return `${appointVerb} ${target} as ${appoint}${move ? ` and ${moveVerb} them ${move}` : ''}`;
  return `${moveVerb} ${target} ${move}`;
}

// The same for the staff card, which names the trainer on its own line.
function cardUpdate(req: RosterRequest): string {
  const { appoint, move } = trainerUpdate(req);
  return [appoint && `appoint to ${appoint}`, move && `move ${move}`].filter(Boolean).join(' and ');
}

const rebrandedTo = (change: Record<string, string>) =>
  `${change.emote} **${escapeMarkdown(change.name)}** (${escapeMarkdown(change.abbreviation)})`;

// The change for the staff card, which names the gym and trainer on their own lines.
function cardChange(req: RosterRequest): string {
  const change = parseChange(req.change);
  switch (req.type as RequestType) {
    case 'add':
      return `add as ${playerOrCoach(change.role)}`;
    case 'remove':
      return 'remove from gym';
    case 'update-trainer':
      return cardUpdate(req);
    case 'rebrand':
      return `rebrand to ${rebrandedTo(change)}`;
    case 'disband':
      return 'disband';
  }
}

// The change in one line, for the post and the replies. `gym` is how to show the
// request's gym, usually its role mention (see gymMention).
export function describeChange(req: RosterRequest, gym: string): string {
  const change = parseChange(req.change);
  switch (req.type as RequestType) {
    case 'add':
      return `add ${mention(req.target)} to ${gym} as ${playerOrCoach(change.role)}`;
    case 'remove':
      return `remove ${mention(req.target)} from ${gym}`;
    case 'update-trainer':
      return describeUpdate(req);
    case 'rebrand':
      return `rebrand ${gym} to ${rebrandedTo(change)}`;
    case 'disband':
      return `disband ${gym}`;
  }
}

// A new pending request, with the target's current Trainers values as its snapshot.
export function newRequest(
  league: League, type: RequestType, requester: string, target: string, gymId: string, change: Record<string, string>,
): RosterRequest {
  const current = findTrainer(league, target);
  return {
    request_id: nextRequestId(league),
    type,
    requester,
    target,
    gym_id: gymId,
    change: formatChange(change),
    status: 'pending',
    created_at: new Date().toISOString(),
    decided_by: '',
    decided_at: '',
    refusal_message: '',
    snapshot_gym_id: current?.gym_id ?? '',
    snapshot_role: current?.role ?? '',
    snapshot_leadership: current?.leadership ?? '',
    snapshot_status: current?.status ?? '',
  };
}

// The gym's Discord role as a mention (shown as @Phoenix, never pinging),
// matched by exact name as in the import. Falls back to the plain name.
export async function gymMention(guildId: string, gymName: string): Promise<string> {
  const role = (await cachedRoles(guildId)).find((r) => r.name === gymName);
  return role ? `<@&${role.id}>` : escapeMarkdown(gymName);
}

export function staffChannelId(): string {
  const id = process.env.DISCORD_STAFF_CHANNEL_ID;
  if (!id) throw new Error('DISCORD_STAFF_CHANNEL_ID is not set');
  return id;
}

export const approvalButtons = (requestId: string, disabled = false): ActionRow[] => [
  {
    type: 1,
    components: [
      { type: 2, style: 3, label: 'Approve', custom_id: `approve:${requestId}`, disabled },
      { type: 2, style: 4, label: 'Reject', custom_id: `reject:${requestId}`, disabled },
    ],
  },
];

// `targetName` is undefined for a rebrand or disband, which have no target trainer.
export function cardText(req: RosterRequest, gym: string, targetName: string | undefined, warnings: string[]): string {
  return [
    `**Roster request ${req.request_id}**`,
    `Gym: ${gym}`,
    `Requester: ${mention(req.requester)}`,
    ...(targetName === undefined ? [] : [`Trainer: ${mention(req.target)} (${escapeMarkdown(targetName)})`]),
    `Change: ${cardChange(req)}`,
    ...warnings.map((w) => `Warning: ${w}`),
  ].join('\n');
}

export const postApprovalCard = (text: string, requestId: string) =>
  postMessage(staffChannelId(), text, approvalButtons(requestId));

export const postStaffNotice = (text: string) => postMessage(staffChannelId(), text);

// A staff notice that pings the alert role (config/league.json), or posts
// without a ping if the server has no role by that name.
export async function postStaffAlert(guildId: string, text: string): Promise<void> {
  const name = getLeagueConfig().alertRole;
  const role = (await cachedRoles(guildId)).find((r) => r.name === name);
  await postMessage(staffChannelId(), role ? `<@&${role.id}> ${text}` : text, undefined, role ? [role.id] : []);
}

// How many recent staff channel messages to search for a request's card.
const CARD_SEARCH_PAGES = 5;

// Shown in place of a card's buttons while a press on them is worked on.
export const CARD_PROCESSING = '⏳ Processing…';
const PROCESSING_LINE = `\n${CARD_PROCESSING}`;

const withoutProcessing = (content: string) =>
  content.endsWith(PROCESSING_LINE) ? content.slice(0, -PROCESSING_LINE.length) : content;

// The newest messages first, so a caller can stop as soon as it has what it needs.
async function* recentStaffMessages(channelId: string): AsyncGenerator<Message> {
  let before: string | undefined;
  for (let page = 0; page < CARD_SEARCH_PAGES; page++) {
    const messages = await listMessages(channelId, before);
    yield* messages;
    if (messages.length < 100) return;
    before = messages[messages.length - 1].id;
  }
}

// The request an undecided card is for: from its button, or from its title
// while it's on the processing line. Closed cards have neither.
function cardRequestId(m: Message): string | undefined {
  const button = m.components?.flatMap((row) => row.components).find((b) => b.custom_id?.startsWith('approve:'));
  if (button) return button.custom_id.slice('approve:'.length);
  return m.content.endsWith(PROCESSING_LINE) ? /^\*\*Roster request (R\d+)\*\*/.exec(m.content)?.[1] : undefined;
}

// Replaces a request's card text and removes its buttons, e.g. on a cancel.
// The card's message ID isn't stored, so it's found among the staff channel's
// recent messages. Returns false when it isn't found.
export async function closeApprovalCard(requestId: string, outcome: string): Promise<boolean> {
  return !(await closeApprovalCards(new Map([[requestId, outcome]]))).length;
}

// Closes several cards, request ID to outcome line, in one scan of the staff
// channel. Returns the IDs whose card wasn't found or couldn't be edited.
export async function closeApprovalCards(outcomes: Map<string, string>): Promise<string[]> {
  const channelId = staffChannelId();
  const left = new Map(outcomes);
  const failed: string[] = [];
  for await (const m of recentStaffMessages(channelId)) {
    const requestId = cardRequestId(m);
    const outcome = requestId && left.get(requestId);
    if (!requestId || !outcome) continue;
    left.delete(requestId);
    try {
      await editMessage(channelId, m.id, `${withoutProcessing(m.content)}\n${outcome}`, []);
    } catch (err) {
      console.error(`${requestId}: staff card could not be closed:`, err);
      failed.push(requestId);
    }
    if (!left.size) break;
  }
  return [...failed, ...[...left.keys()].map((id) => `${id} (not found)`)];
}

export interface ProcessingCard {
  requestId: string;
  messageId: string;
  text: string; // without the processing line
}

// Cards on the processing line, which only a running press clears.
export async function processingCards(): Promise<ProcessingCard[]> {
  const cards: ProcessingCard[] = [];
  for await (const m of recentStaffMessages(staffChannelId())) {
    const requestId = m.components?.length ? undefined : cardRequestId(m);
    if (requestId) cards.push({ requestId, messageId: m.id, text: withoutProcessing(m.content) });
  }
  return cards;
}

// Puts a pending request's buttons back on its card.
export const reopenCard = (card: ProcessingCard) =>
  editMessage(staffChannelId(), card.messageId, card.text, approvalButtons(card.requestId));

export const closeCard = (card: ProcessingCard, outcome: string) =>
  editMessage(staffChannelId(), card.messageId, `${card.text}\n${outcome}`, []);
