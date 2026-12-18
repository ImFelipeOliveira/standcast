import type { MemberRow } from '@standcast/db';
import { JIRA_ADMIN_SCOPES, jiraAuthorizeUrl } from '@standcast/jira';
import type { Deps } from '../../deps';
import { hashSessionToken, signState } from '../../state-token';
import { DomainError } from '../access/errors';
import type { MembershipCheck } from '../access/org-context';
import { requireAdmin } from '../access/require-admin';

export const jiraRedirectUri = (deps: Pick<Deps, 'env'>) =>
  `${deps.env.publicUrl}/oauth/jira/callback`;

export async function startJiraConnect(
  deps: Deps,
  isMember: MembershipCheck,
  member: MemberRow,
  input: { sessionToken: string; installationId: number | undefined },
): Promise<{ url: string }> {
  if (!deps.jira) throw new DomainError('jira_unavailable', 'Jira is not available');
  const { installation } = await requireAdmin(deps, isMember, member, input.installationId);
  const state = signState(
    deps.env.sessionSecret,
    {
      kind: 'jira',
      installationId: installation.id,
      sessionHash: hashSessionToken(input.sessionToken),
    },
    deps.now(),
  );
  return {
    url: jiraAuthorizeUrl({
      clientId: deps.jira.clientId,
      redirectUri: jiraRedirectUri(deps),
      state,
      scopes: JIRA_ADMIN_SCOPES,
    }),
  };
}
