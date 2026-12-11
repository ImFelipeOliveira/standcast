import { z } from 'zod';
import type { TeamConfig } from './config';

function isUnsafeChar(code: number): boolean {
  const control = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
  const bidi = (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);
  return control || bidi || code === 0x2028 || code === 0x2029;
}

export function hasUnsafeChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (isUnsafeChar(text.charCodeAt(i))) return true;
  }
  return false;
}

export const TITLE_MAX = 200;

export function stripUnsafeChars(text: string): string {
  return Array.from(text)
    .filter((char) => !isUnsafeChar(char.charCodeAt(0)))
    .join('');
}

export function clampTitle(text: string): string {
  const chars = Array.from(stripUnsafeChars(text));
  if (chars.length <= TITLE_MAX) return chars.join('');
  return `${chars.slice(0, TITLE_MAX - 1).join('')}…`;
}

const safe = <T extends z.ZodType<string>>(schema: T) =>
  schema.refine((value) => !hasUnsafeChars(value), {
    message: 'must not contain control, bidi or line separator characters',
  });

const RefSchema = z.object({
  kind: z.enum(['pull_request', 'issue', 'commit', 'card']),
  url: safe(z.string()).pipe(z.url({ protocol: /^https?$/ })),
  title: safe(z.string().max(TITLE_MAX)).optional(),
});

const ItemSchema = z.object({
  text: safe(z.string().min(1).max(500)),
  ref: RefSchema.optional(),
});

export const MENTIONS_MAX = 5;

const MentionLoginSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,38})$/);

const MentionedItemBase = ItemSchema.extend({
  mentions: z
    .array(MentionLoginSchema)
    .transform((logins) => [...new Set(logins)])
    .pipe(z.array(z.string()).max(MENTIONS_MAX))
    .describe(
      'GitHub logins of the people the author picked to resolve this blocker or support request, from standcast_list_people or GET /v1/people. At most 5 people; an empty list means nobody was picked, and a blocker is still routed to reviewers, owners or managers.',
    )
    .optional(),
});

type MentionedItem = z.output<typeof MentionedItemBase>;

export const MentionedItemSchema = MentionedItemBase.transform(
  ({ mentions, ...item }): MentionedItem => (mentions?.length ? { ...item, mentions } : item),
);

export const DailySubmissionSchema = z.object({
  org: z.string().min(1),
  yesterday: z.array(ItemSchema).max(30),
  today: z.array(ItemSchema).min(1).max(30),
  blockers: z.array(MentionedItemSchema).max(10),
  support: z.array(MentionedItemSchema).max(10).default([]),
});

export type Ref = z.infer<typeof RefSchema>;
export type Item = z.infer<typeof MentionedItemSchema>;
export type DailySubmission = z.output<typeof DailySubmissionSchema>;
export type DailySubmissionInput = z.input<typeof DailySubmissionSchema>;
export type DailyConfirmation = 'agent' | 'human';
export type DailyContent = Omit<DailySubmission, 'support'> & { support?: Item[] };
export type StoredDaily = DailyContent & { confirmation?: DailyConfirmation };

export type MemberTeam = TeamConfig & { memberLogins: string[] };

export type ManagerTeam = TeamConfig & { managerLogins: string[] };

export type ResolvedTeam = MemberTeam & ManagerTeam;

export function teamsForMember<T extends MemberTeam>(login: string, teams: T[]): T[] {
  const wanted = login.toLowerCase();
  return teams.filter((t) => t.memberLogins.includes(wanted));
}

export function managesTeam(login: string, team: ManagerTeam): boolean {
  return team.managerLogins.includes(login.toLowerCase());
}
