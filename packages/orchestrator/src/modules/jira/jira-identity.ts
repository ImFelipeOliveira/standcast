import { memberOverrides, type StandcastConfig } from '@standcast/core';
import {
  clearJiraEmailIdentity,
  findMemberByIdentity,
  getIdentityByLogin,
  writeJiraIdentity,
} from '@standcast/db';
import { findUserByEmail, JiraAuthError, JiraRateLimitError } from '@standcast/jira';
import type { Deps } from '../../deps';
import { logError } from '../../log-error';
import { LinkStopped } from '../tracker/link-stopped';
import type { JiraAccess, JiraAccessDeps } from './jira-access';

export async function jiraAccountIdFor(
  deps: Pick<Deps, 'db'>,
  installationId: number,
  config: StandcastConfig,
  login: string,
): Promise<string | null> {
  return (
    memberOverrides(config, login).jira ??
    (await getIdentityByLogin(deps.db, installationId, 'jira', login))
  );
}

export async function loginForJiraAccount(
  deps: Pick<Deps, 'db'>,
  installationId: number,
  config: StandcastConfig,
  logins: ReadonlySet<string>,
  accountId: string,
): Promise<string | null> {
  const matches = Object.entries(config.members)
    .filter(([login, o]) => o.jira === accountId && logins.has(login.toLowerCase()))
    .map(([login]) => login);
  if (matches.length > 1) {
    logError('jira account matches several config overrides', new Error('ambiguous_override'), {
      installationId: String(installationId),
    });
    return null;
  }
  if (matches[0]) return matches[0].toLowerCase();
  const member = await findMemberByIdentity(deps.db, installationId, 'jira', accountId);
  if (!member || !logins.has(member.login.toLowerCase())) return null;
  return member.login.toLowerCase();
}

export async function linkJiraByEmail(
  deps: JiraAccessDeps,
  access: JiraAccess,
  installationId: number,
  config: StandcastConfig,
  member: { id: string; login: string; email: string | null },
): Promise<void> {
  if (memberOverrides(config, member.login).jira) return;
  if (!member.email) {
    await clearJiraEmailIdentity(deps.db, installationId, member.id);
    return;
  }
  let accountId: string | null;
  try {
    accountId = await findUserByEmail(access.client, member.email);
  } catch (error) {
    if (error instanceof JiraAuthError) {
      await access.invalidate();
      throw new LinkStopped('auth', { cause: error });
    }
    if (error instanceof JiraRateLimitError) {
      throw new LinkStopped('rate_limited', { cause: error });
    }
    throw error;
  }
  if (!accountId) {
    await clearJiraEmailIdentity(deps.db, installationId, member.id);
    return;
  }
  const written = await writeJiraIdentity(deps.db, {
    installationId,
    memberId: member.id,
    accountId,
    source: 'email',
  });
  if (written === 'not_connected') throw new LinkStopped('workspace_changed');
}
