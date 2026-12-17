import type { ConfigNotice, SetupStatus, TrackerNotice } from '@standcast/orchestrator';
import { ApiError } from '../../api/client';
import type {
  ApiKeyScope,
  WebhookDelivery,
  WebhookEndpoint,
  WebhookEvent,
} from '../../api/mutations';
import type { Lang, MessageKey } from '../../i18n';

export type Translate = (key: MessageKey, vars?: Record<string, string>) => string;

export const API_KEY_SCOPES: readonly ApiKeyScope[] = [
  'teams:read',
  'dailies:read',
  'digests:read',
  'blockers:read',
];

export const WEBHOOK_EVENTS: readonly WebhookEvent[] = [
  'daily.submitted',
  'blocker.opened',
  'digest.sent',
];

export const SCOPE_LABELS: Record<ApiKeyScope, MessageKey> = {
  'teams:read': 'setup.apiKeys.scope.teams_read',
  'dailies:read': 'setup.apiKeys.scope.dailies_read',
  'digests:read': 'setup.apiKeys.scope.digests_read',
  'blockers:read': 'setup.apiKeys.scope.blockers_read',
};

export const EVENT_LABELS: Record<WebhookEvent, MessageKey> = {
  'daily.submitted': 'setup.webhooks.event.daily_submitted',
  'blocker.opened': 'setup.webhooks.event.blocker_opened',
  'digest.sent': 'setup.webhooks.event.digest_sent',
};

export const DELIVERY_LABELS: Record<WebhookDelivery['status'], MessageKey> = {
  pending: 'setup.webhooks.delivery.pending',
  delivered: 'setup.webhooks.delivery.delivered',
  failed: 'setup.webhooks.delivery.failed',
};

export type DisabledReason = NonNullable<WebhookEndpoint['disabledReason']>;

type FailureKind =
  | SetupStatus['teamFailures'][number]['kind']
  | SetupStatus['personFailures'][number]['kind'];

export const FAILURE_KIND_LABELS: Record<FailureKind, MessageKey> = {
  digest: 'setup.failed.kind.digest',
  late_daily: 'setup.failed.kind.late_daily',
  daily: 'setup.failed.kind.daily',
  production_report: 'setup.failed.kind.production_report',
  production_report_post: 'setup.failed.kind.production_report_post',
  production_report_item: 'setup.failed.kind.production_report_item',
  reminder: 'setup.failed.kind.reminder',
  blocker_route: 'setup.failed.kind.blocker_route',
};

const FAILURE_REASONS: Record<string, MessageKey> = {
  not_in_channel: 'setup.failure.not_in_channel',
  channel_not_found: 'setup.failure.channel_not_found',
  is_archived: 'setup.failure.is_archived',
  invalid_auth: 'setup.failure.chat_invalid',
  not_authed: 'setup.failure.chat_invalid',
  token_revoked: 'setup.failure.chat_invalid',
  account_inactive: 'setup.failure.chat_invalid',
  user_not_found: 'setup.failure.user_not_found',
  user_disabled: 'setup.failure.user_disabled',
  ratelimited: 'setup.failure.ratelimited',
  timeout: 'setup.failure.timeout',
  deadline_exceeded: 'setup.failure.deadline_exceeded',
  request_failed: 'setup.failure.request_failed',
  http_error: 'setup.failure.http_error',
  invalid_response: 'setup.failure.invalid_response',
  unknown_error: 'setup.failure.unknown_error',
  no_chat_connection: 'setup.failure.no_chat_connection',
  no_chat_identity: 'setup.failure.no_chat_identity',
  no_route_target: 'setup.failure.no_route_target',
  unsupported_provider: 'setup.failure.unsupported_provider',
  internal_error: 'setup.failure.internal_error',
  worker_died: 'setup.failure.worker_died',
  space_not_linked: 'setup.failure.space_not_linked',
  no_dm_space: 'setup.failure.no_dm_space',
  report_llm_unavailable: 'setup.failure.report_llm_unavailable',
  report_llm_failed: 'setup.failure.report_llm_failed',
  report_item_skipped: 'setup.failure.report_item_skipped',
};

const DETAILED_REASONS = ['no_chat_identity', 'report_llm_failed', 'report_item_skipped'];

export type FailureReason = { code: string; text: string | null; detail: string | null };

export function failureReason(t: Translate, error: string): FailureReason {
  const separator = error.indexOf(':');
  const code = (separator === -1 ? error : error.slice(0, separator)).trim();
  const rest = separator === -1 ? '' : error.slice(separator + 1).trim();
  const key = Object.hasOwn(FAILURE_REASONS, code) ? FAILURE_REASONS[code] : undefined;
  if (!key) return { code: error, text: null, detail: null };
  const detail = DETAILED_REASONS.includes(code) && rest ? rest : null;
  return { code, text: t(key), detail };
}

export const TRACKER_NOTICES: Record<TrackerNotice, MessageKey> = {
  linear_not_connected: 'setup.tracker.notConnected',
  jira_not_connected: 'setup.tracker.jiraNotConnected',
  jira_unavailable: 'setup.tracker.jiraUnavailable',
};

export const CONFIG_NOTICES: Record<ConfigNotice, MessageKey> = {
  public_identity_overrides: 'setup.config.notice.publicIdentityOverrides',
};

export type TeamNotice = SetupStatus['teamNotices'][number];

const TEAM_NOTICES: Record<TeamNotice['kind'], MessageKey> = {
  missing: 'setup.teams.missing',
  truncated: 'setup.teams.truncated',
  managers_missing: 'setup.teams.managersMissing',
  managers_truncated: 'setup.teams.managersTruncated',
  managers_unavailable: 'setup.teams.managersUnavailable',
  channel_not_found: 'setup.teams.channelNotFound',
  channel_not_member: 'setup.teams.channelNotMember',
  space_not_linked: 'setup.teams.spaceNotLinked',
  space_not_found: 'setup.teams.spaceNotFound',
  space_not_member: 'setup.teams.spaceNotMember',
};

export function noticeText(t: Translate, notice: TeamNotice): string {
  return t(TEAM_NOTICES[notice.kind], { team: notice.team, reference: notice.reference });
}

export const CONFIG_REASONS: Record<string, MessageKey> = {
  no_repo: 'setup.config.reason.no_repo',
  no_file: 'setup.config.reason.no_file',
  no_access: 'setup.config.reason.no_access',
};

export function reasonText(t: Translate, reason: string): string {
  const key = Object.hasOwn(CONFIG_REASONS, reason) ? CONFIG_REASONS[reason] : undefined;
  return key ? t(key) : '';
}

export function formatDate(lang: Lang, value: Date | string): string {
  return new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' }).format(
    new Date(value),
  );
}

export function errorMessage(t: Translate, error: unknown): string {
  return error instanceof ApiError && error.code === 'invalid_request'
    ? t('error.invalidRequest')
    : t('setup.actionFailed');
}

const LINK_ERRORS: Record<string, MessageKey> = {
  invalid_code: 'setup.googleChat.invalidCode',
  space_already_linked: 'setup.googleChat.alreadyLinked',
  too_many_spaces: 'setup.googleChat.tooManySpaces',
  rate_limited: 'setup.googleChat.rateLimited',
  forbidden: 'setup.googleChat.forbidden',
};

export function linkErrorMessage(t: Translate, error: unknown): string {
  const key =
    error instanceof ApiError && Object.hasOwn(LINK_ERRORS, error.code)
      ? LINK_ERRORS[error.code]
      : undefined;
  return key ? t(key) : errorMessage(t, error);
}
