export type DomainErrorCode =
  | 'unauthorized'
  | 'invalid_request'
  | 'invalid_daily'
  | 'org_not_found'
  | 'org_not_configured'
  | 'not_in_team'
  | 'forbidden'
  | 'invalid_state'
  | 'installation_pending'
  | 'access_denied'
  | 'slack_oauth_failed'
  | 'linear_oauth_failed'
  | 'jira_oauth_failed'
  | 'jira_unavailable'
  | 'jira_no_site'
  | 'jira_account_taken'
  | 'jira_not_connected'
  | 'rate_limited'
  | 'insufficient_scope'
  | 'not_found'
  | 'suggestion_already_decided'
  | 'invalid_beta_request'
  | 'invalid_code'
  | 'space_already_linked'
  | 'too_many_spaces'
  | 'blocker_not_current'
  | 'invalid_away_period'
  | 'away_overlap';

export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    message: string,
    readonly details?: unknown,
    readonly fields?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}
