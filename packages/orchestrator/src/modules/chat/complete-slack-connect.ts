import { ChatDeliveryError } from '@standcast/core';
import { type MemberRow, saveConnection } from '@standcast/db';
import type { Deps } from '../../deps';
import { hashSessionToken, verifyState } from '../../state-token';
import { DomainError } from '../access/errors';
import type { MembershipCheck } from '../access/org-context';
import { requireAdmin } from '../access/require-admin';
import { enqueueLinkChatIdentities } from './link-chat-identities-job';

export async function completeSlackConnect(
  deps: Deps,
  isMember: MembershipCheck,
  member: MemberRow,
  input: {
    sessionToken: string;
    code: string | undefined;
    state: string | undefined;
    error?: string | undefined;
  },
): Promise<{ installationId: number }> {
  if (input.error === 'access_denied') {
    throw new DomainError('access_denied', 'Slack authorization was denied');
  }
  const state = input.state
    ? verifyState(deps.env.sessionSecret, input.state, 'slack', deps.now())
    : null;
  if (!state || !input.code || state.sessionHash !== hashSessionToken(input.sessionToken)) {
    throw new DomainError('invalid_state', 'invalid or expired slack connection state');
  }
  const { installation } = await requireAdmin(deps, isMember, member, state.installationId);
  const { teamId, teamName, botToken } = await deps.slack
    .exchangeCode({
      clientId: deps.env.slackClientId,
      clientSecret: deps.env.slackClientSecret,
      code: input.code,
      redirectUri: `${deps.env.publicUrl}/oauth/slack/callback`,
    })
    .catch((error: unknown) => {
      if (error instanceof ChatDeliveryError) {
        throw new DomainError('slack_oauth_failed', 'Slack authorization failed');
      }
      throw error;
    });
  await saveConnection(
    deps.db,
    installation.id,
    'slack',
    teamId,
    botToken,
    deps.encryptionKey,
    teamName,
  );
  await enqueueLinkChatIdentities(deps, installation.id);
  return { installationId: installation.id };
}
