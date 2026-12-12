import type {
  ConfigError,
  LlmProvider,
  MessageRef,
  Ref,
  ReportEnvironments,
  ReportFrequency,
  ReportItem,
  SignalKind,
  StandcastConfig,
  StoredDaily,
  Weekday,
} from '@standcast/core';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { IdentitySource, SiteChoice } from './repo/jira';

export type Provider = 'slack' | 'google-chat' | 'linear' | 'jira';

const installationId = () => bigint('installation_id', { mode: 'number' });
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const installations = pgTable('installations', {
  id: bigint('id', { mode: 'number' }).primaryKey(),
  accountLogin: text('account_login').notNull(),
  accountType: text('account_type').$type<'Organization' | 'User'>().notNull(),
  accountId: bigint('account_id', { mode: 'number' }),
  status: text('status')
    .$type<'unconfigured' | 'configured' | 'invalid'>()
    .notNull()
    .default('unconfigured'),
  config: jsonb('config').$type<StandcastConfig>(),
  configErrors: jsonb('config_errors').$type<ConfigError[]>(),
  unconfiguredReason: text('unconfigured_reason'),
  accessWarning: text('access_warning'),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const members = pgTable(
  'members',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    githubUserId: bigint('github_user_id', { mode: 'number' }).notNull().unique(),
    login: text('login').notNull(),
    email: text('email'),
    verifiedEmails: text('verified_emails').array().notNull().default(sql`'{}'::text[]`),
    verifiedEmailsSyncedAt: timestamp('verified_emails_synced_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('members_login_lower_idx').on(sql`lower(${t.login})`),
    index('members_email_lower_idx').on(sql`lower(${t.email})`),
    index('members_verified_emails_idx').using('gin', t.verifiedEmails),
  ],
);

const installationRef = () =>
  installationId()
    .notNull()
    .references(() => installations.id, { onDelete: 'cascade' });
const memberRef = (name = 'member_id') =>
  uuid(name)
    .notNull()
    .references(() => members.id, { onDelete: 'cascade' });

export const memberInstallations = pgTable(
  'member_installations',
  { memberId: memberRef(), installationId: installationRef() },
  (t) => [primaryKey({ columns: [t.memberId, t.installationId] })],
);

export const memberIdentities = pgTable(
  'member_identities',
  {
    installationId: installationRef(),
    memberId: memberRef(),
    provider: text('provider').$type<Provider>().notNull(),
    externalId: text('external_id').notNull(),
    source: text('source').$type<IdentitySource>(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.installationId, t.memberId, t.provider] })],
);

export const connections = pgTable(
  'connections',
  {
    installationId: installationRef(),
    provider: text('provider').$type<Provider>().notNull(),
    externalId: text('external_id').notNull(),
    externalName: text('external_name'),
    externalKey: text('external_key'),
    secretCiphertext: text('secret_ciphertext').notNull(),
    invalidatedAt: timestamp('invalidated_at', { withTimezone: true }),
    reportDueAt: timestamp('report_due_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.installationId, t.provider] })],
);

export const pendingConnections = pgTable(
  'pending_connections',
  {
    installationId: installationRef(),
    provider: text('provider').$type<Provider>().notNull(),
    secretCiphertext: text('secret_ciphertext').notNull(),
    choices: jsonb('choices').$type<SiteChoice[]>().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.installationId, t.provider] })],
);

export const googleChatSpaces = pgTable(
  'google_chat_spaces',
  {
    spaceName: text('space_name').primaryKey(),
    installationId: installationId().references(() => installations.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    linkCodeHash: text('link_code_hash'),
    linkCodeExpiresAt: timestamp('link_code_expires_at', { withTimezone: true }),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
    linkedAt: timestamp('linked_at', { withTimezone: true }),
  },
  (t) => [
    index('google_chat_spaces_installation_idx').on(t.installationId),
    uniqueIndex('google_chat_spaces_link_code_idx').on(t.linkCodeHash),
  ],
);

export const googleChatSignInTokens = pgTable(
  'google_chat_sign_in_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    chatUserId: text('chat_user_id').notNull(),
    chatEmail: text('chat_email'),
    installationId: installationId()
      .notNull()
      .references(() => installations.id, { onDelete: 'cascade' }),
    spaceName: text('space_name').notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [index('google_chat_sign_in_tokens_user_idx').on(t.installationId, t.chatUserId)],
);

export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  memberId: memberRef(),
  kind: text('kind').$type<'cli' | 'web'>().notNull(),
  createdAt: createdAt(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
});

export const dailies = pgTable(
  'dailies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    installationId: installationRef(),
    memberId: memberRef(),
    date: date('date', { mode: 'string' }).notNull(),
    payload: jsonb('payload').$type<StoredDaily>().notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull(),
    firstSubmittedAt: timestamp('first_submitted_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => [unique().on(t.installationId, t.memberId, t.date)],
);

export type DeliveryKind =
  | 'digest'
  | 'late_daily'
  | 'daily'
  | 'reminder'
  | 'blocker_route'
  | 'suggestion_dm'
  | 'signal_scan'
  | 'blocker_alert'
  | 'blocker_alert_post'
  | 'away_notice'
  | 'production_report'
  | 'production_report_post'
  | 'production_report_item';

export const deliveries = pgTable(
  'deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    installationId: installationRef(),
    teamName: text('team_name').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    kind: text('kind').$type<DeliveryKind>().notNull(),
    subject: text('subject').notNull().default(''),
    status: text('status').$type<'pending' | 'sent' | 'failed'>().notNull(),
    attempts: integer('attempts').notNull().default(0),
    ref: jsonb('ref').$type<MessageRef>(),
    error: text('error'),
    missingLogins: text('missing_logins').array(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.installationId, t.teamName, t.date, t.kind, t.subject)],
);

export type SuggestionState = 'pending' | 'confirmed' | 'ignored' | 'resolved';

export const suggestions = pgTable(
  'suggestions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    installationId: installationRef(),
    memberId: memberRef(),
    kind: text('kind').$type<SignalKind>().notNull(),
    ref: jsonb('ref').$type<Ref>().notNull(),
    fingerprint: text('fingerprint').notNull(),
    state: text('state').$type<SuggestionState>().notNull().default('pending'),
    createdAt: createdAt(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    notifiedAt: timestamp('notified_at', { withTimezone: true }),
  },
  (t) => [unique().on(t.installationId, t.memberId, t.fingerprint)],
);

export const blockerStates = pgTable(
  'blocker_states',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    installationId: installationRef(),
    blockerId: text('blocker_id').notNull(),
    authorMemberId: memberRef('author_member_id'),
    text: text('text').notNull(),
    ref: jsonb('ref').$type<Ref>(),
    openedOn: date('opened_on', { mode: 'string' }).notNull(),
    lastSeenOn: date('last_seen_on', { mode: 'string' }).notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedByMemberId: uuid('resolved_by_member_id').references(() => members.id, {
      onDelete: 'set null',
    }),
    resolvedOn: date('resolved_on', { mode: 'string' }),
    alertedAt: timestamp('alerted_at', { withTimezone: true }),
    alertedTeams: text('alerted_teams').array().notNull().default(sql`'{}'::text[]`),
  },
  (t) => [unique().on(t.installationId, t.authorMemberId, t.blockerId)],
);

export const awayPeriods = pgTable(
  'away_periods',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    installationId: installationRef(),
    login: text('login').notNull(),
    fromDate: date('from_date', { mode: 'string' }).notNull(),
    untilDate: date('until_date', { mode: 'string' }).notNull(),
    createdBy: memberRef('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by').references(() => members.id, { onDelete: 'set null' }),
  },
  (t) => [index('away_periods_login_idx').on(t.installationId, t.login, t.untilDate)],
);

export const API_KEY_SCOPES = [
  'teams:read',
  'dailies:read',
  'digests:read',
  'blockers:read',
] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    installationId: installationRef(),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    secretHash: text('secret_hash').notNull().unique(),
    scopes: text('scopes').array().$type<ApiKeyScope[]>().notNull(),
    createdBy: uuid('created_by').references(() => members.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('api_keys_installation_idx').on(t.installationId)],
);

export const WEBHOOK_EVENTS = ['daily.submitted', 'blocker.opened', 'digest.sent'] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];
export type WebhookDeliveryEvent = WebhookEventType | 'ping';
export type WebhookDeliveryStatus = 'pending' | 'delivered' | 'failed';
export type WebhookDisabledReason = 'manual' | 'failures';

export const webhookEndpoints = pgTable(
  'webhook_endpoints',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    installationId: installationRef(),
    url: text('url').notNull(),
    secretCiphertext: text('secret_ciphertext').notNull(),
    events: text('events').array().$type<WebhookEventType[]>().notNull(),
    active: boolean('active').notNull().default(true),
    disabledReason: text('disabled_reason').$type<WebhookDisabledReason>(),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('webhook_endpoints_installation_idx').on(t.installationId)],
);

export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
    event: text('event').$type<WebhookDeliveryEvent>().notNull(),
    eventId: uuid('event_id').notNull(),
    payload: jsonb('payload').$type<unknown>().notNull(),
    status: text('status').$type<WebhookDeliveryStatus>().notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull(),
    lastStatusCode: integer('last_status_code'),
    lastError: text('last_error'),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.endpointId, t.eventId),
    index('webhook_deliveries_endpoint_created_idx').on(t.endpointId, t.createdAt),
    index('webhook_deliveries_pending_idx').on(t.nextAttemptAt).where(sql`${t.status} = 'pending'`),
  ],
);

export type InstallationRow = typeof installations.$inferSelect;
export type WebhookDeliveryRow = typeof webhookDeliveries.$inferSelect;
export type MemberRow = typeof members.$inferSelect;
export type DeliveryRow = typeof deliveries.$inferSelect;
export type AwayPeriodRow = typeof awayPeriods.$inferSelect;
export type BlockerStateRow = typeof blockerStates.$inferSelect;

export const rateLimits = pgTable(
  'rate_limits',
  {
    key: text('key').notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.key, t.windowStart] }),
    index('rate_limits_window_start_idx').on(t.windowStart),
  ],
);

export const betaRequests = pgTable(
  'beta_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    teamSize: text('team_size').notNull(),
    chat: text('chat').notNull(),
    tracker: text('tracker').notNull(),
    locale: text('locale').notNull(),
    createdAt: createdAt(),
    notifiedAt: timestamp('notified_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('beta_requests_email_idx').on(t.email),
    index('beta_requests_created_at_idx').on(t.createdAt),
  ],
);

export const llmSettings = pgTable('llm_settings', {
  installationId: installationRef().primaryKey(),
  provider: text('provider').$type<LlmProvider>().notNull(),
  model: text('model').notNull(),
  keyCiphertext: text('key_ciphertext').notNull(),
  keyLast4: text('key_last4').notNull(),
  rejectedAt: timestamp('rejected_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const teamReports = pgTable(
  'team_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    installationId: installationRef(),
    teamName: text('team_name').notNull(),
    enabled: boolean('enabled').notNull(),
    channel: text('channel').notNull(),
    weekday: text('weekday').$type<Weekday>().notNull(),
    time: text('time').notNull(),
    productionBranch: text('production_branch').notNull().default('main'),
    frequency: text('frequency').$type<ReportFrequency>().notNull().default('weekly'),
    environments: text('environments').$type<ReportEnvironments>().notNull().default('production'),
    stagingBranch: text('staging_branch'),
    cutoffAt: timestamp('cutoff_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.installationId, t.teamName)],
);

export const productionPullRequests = pgTable(
  'production_pull_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    installationId: installationRef(),
    repository: text('repository').notNull(),
    number: integer('number').notNull(),
    url: text('url').notNull(),
    authorLogin: text('author_login').notNull(),
    branch: text('branch').notNull(),
    isRevert: boolean('is_revert').notNull().default(false),
    reachedAt: timestamp('reached_at', { withTimezone: true }).notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.installationId, t.repository, t.number, t.branch),
    index('production_pull_requests_window_idx').on(t.installationId, t.branch, t.recordedAt),
  ],
);

export const productionReports = pgTable(
  'production_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    installationId: installationRef(),
    teamName: text('team_name').notNull(),
    date: date('date', { mode: 'string' }).notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    windowEnd: timestamp('window_end', { withTimezone: true }).notNull(),
    items: jsonb('items').$type<ReportItem[]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.installationId, t.teamName, t.date)],
);
