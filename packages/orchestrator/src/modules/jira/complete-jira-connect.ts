import { deletePendingConnection, type MemberRow, savePendingConnection } from '@standcast/db';
import { exchangeJiraCode, type JiraSite, type JiraTokens, listJiraSites } from '@standcast/jira';
import type { Deps } from '../../deps';
import { logError } from '../../log-error';
import { hashSessionToken, verifyState } from '../../state-token';
import { DomainError } from '../access/errors';
import type { MembershipCheck } from '../access/org-context';
import { requireAdmin } from '../access/require-admin';
import { enqueueLinkTrackerIdentities } from '../linear/tracker-identity';
import { saveJiraSite } from './choose-jira-site';
import { jiraRedirectUri } from './start-jira-connect';

export const PENDING_TTL_MS = 10 * 60 * 1000;

export type JiraConnectOutcome = 'connected' | 'choose_site';

async function authorize(
  deps: Deps,
  jira: NonNullable<Deps['jira']>,
  code: string,
): Promise<{ tokens: JiraTokens; sites: JiraSite[] }> {
  const tokens = await exchangeJiraCode(
    {
      clientId: jira.clientId,
      clientSecret: jira.clientSecret,
      code,
      redirectUri: jiraRedirectUri(deps),
    },
    jira.fetch,
  );
  return { tokens, sites: await listJiraSites(tokens.accessToken, jira.fetch) };
}

export async function completeJiraConnect(
  deps: Deps,
  isMember: MembershipCheck,
  member: MemberRow,
  input: { sessionToken: string; code?: string; state?: string; error?: string },
): Promise<{ installationId: number; outcome: JiraConnectOutcome }> {
  if (!deps.jira) throw new DomainError('jira_unavailable', 'Jira is not available');
  if (input.error === 'access_denied') {
    throw new DomainError('access_denied', 'Jira authorization was denied');
  }
  const state = input.state
    ? verifyState(deps.env.sessionSecret, input.state, 'jira', deps.now())
    : null;
  if (!state || !input.code || state.sessionHash !== hashSessionToken(input.sessionToken)) {
    throw new DomainError('invalid_state', 'invalid or expired jira connection state');
  }
  const { installation } = await requireAdmin(deps, isMember, member, state.installationId);
  const { tokens, sites } = await authorize(deps, deps.jira, input.code).catch((error: unknown) => {
    logError('jira connect failed', error, { installationId: String(installation.id) });
    throw new DomainError('jira_oauth_failed', 'Jira authorization failed');
  });
  const [only] = sites;
  if (!only) throw new DomainError('jira_no_site', 'no Jira site is available for this account');
  if (sites.length === 1) {
    await saveJiraSite(deps, installation.id, only, tokens);
    await deletePendingConnection(deps.db, installation.id, 'jira');
    await enqueueLinkTrackerIdentities(deps, installation.id);
    return { installationId: installation.id, outcome: 'connected' };
  }
  await savePendingConnection(
    deps.db,
    {
      installationId: installation.id,
      provider: 'jira',
      secret: JSON.stringify(tokens),
      choices: sites,
      expiresAt: new Date(deps.now().getTime() + PENDING_TTL_MS),
    },
    deps.encryptionKey,
  );
  return { installationId: installation.id, outcome: 'choose_site' };
}
