import {
  getConnectionInfo,
  getInstallation,
  type MemberRow,
  writeJiraIdentity,
} from '@standcast/db';
import {
  exchangeJiraCode,
  getMyAccountId,
  JIRA_SELF_SCOPES,
  jiraAuthorizeUrl,
} from '@standcast/jira';
import type { Deps } from '../../deps';
import { logError } from '../../log-error';
import { hashSessionToken, signState, verifyState } from '../../state-token';
import { DomainError } from '../access/errors';
import { findMemberOrg, type MembershipCheck } from '../access/org-context';
import { jiraRedirectUri } from './start-jira-connect';

async function requireMembership(
  deps: Deps,
  isMember: MembershipCheck,
  member: MemberRow,
  installationId: number,
): Promise<void> {
  const installation = await getInstallation(deps.db, installationId);
  if (!installation || !(await isMember(installation, member))) {
    throw new DomainError('org_not_found', 'organization not found');
  }
}

async function requireConnection(deps: Deps, installationId: number): Promise<void> {
  const info = await getConnectionInfo(deps.db, installationId, 'jira');
  if (!info || info.invalidatedAt) {
    throw new DomainError('jira_not_connected', 'Jira is not connected');
  }
}

export async function startJiraSelfLink(
  deps: Deps,
  isMember: MembershipCheck,
  member: MemberRow,
  input: { sessionToken: string; org: string },
): Promise<{ url: string }> {
  if (!deps.jira) throw new DomainError('jira_unavailable', 'Jira is not available');
  const { installationId } = await findMemberOrg(deps, member, input.org);
  await requireMembership(deps, isMember, member, installationId);
  await requireConnection(deps, installationId);
  const state = signState(
    deps.env.sessionSecret,
    {
      kind: 'jira_identity',
      installationId,
      memberId: member.id,
      sessionHash: hashSessionToken(input.sessionToken),
    },
    deps.now(),
  );
  return {
    url: jiraAuthorizeUrl({
      clientId: deps.jira.clientId,
      redirectUri: jiraRedirectUri(deps),
      state,
      scopes: JIRA_SELF_SCOPES,
    }),
  };
}

export async function completeJiraSelfLink(
  deps: Deps,
  isMember: MembershipCheck,
  member: MemberRow,
  input: { sessionToken: string; code?: string; state?: string; error?: string },
): Promise<{ installationId: number }> {
  const { jira } = deps;
  if (!jira) throw new DomainError('jira_unavailable', 'Jira is not available');
  if (input.error === 'access_denied') {
    throw new DomainError('access_denied', 'Jira authorization was denied');
  }
  const state = input.state
    ? verifyState(deps.env.sessionSecret, input.state, 'jira_identity', deps.now())
    : null;
  if (
    !state ||
    !input.code ||
    state.sessionHash !== hashSessionToken(input.sessionToken) ||
    state.memberId !== member.id
  ) {
    throw new DomainError('invalid_state', 'invalid or expired jira link state');
  }
  const { installationId } = state;
  await requireMembership(deps, isMember, member, installationId);
  const accountId = await exchangeJiraCode(
    {
      clientId: jira.clientId,
      clientSecret: jira.clientSecret,
      code: input.code,
      redirectUri: jiraRedirectUri(deps),
    },
    jira.fetch,
  )
    .then((tokens) => getMyAccountId(tokens.accessToken, jira.fetch))
    .catch((error: unknown) => {
      logError('jira self link failed', error, { installationId: String(installationId) });
      throw new DomainError('jira_oauth_failed', 'Jira authorization failed');
    });
  const written = await writeJiraIdentity(deps.db, {
    installationId,
    memberId: member.id,
    accountId,
    source: 'self',
  });
  if (written === 'taken') {
    throw new DomainError('jira_account_taken', 'this Jira account is linked to another person');
  }
  if (written === 'not_connected') {
    throw new DomainError('jira_not_connected', 'Jira is not connected');
  }
  return { installationId };
}
