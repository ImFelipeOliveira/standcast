import { ChatDeliveryError, memberOverrides } from '@standcast/core';
import {
  getIdentities,
  getInstallation,
  listInstallationMembers,
  operationalConfig,
} from '@standcast/db';
import type { Deps } from '../../deps';
import { linkProvider } from '../../identity';
import { logError } from '../../log-error';
import { chatOverrideFor } from './chat-identity';

export const LINK_CHAT_IDENTITIES_JOB = 'link-chat-identities';

export type LinkChatIdentitiesJob = { installationId: number };

export async function enqueueLinkChatIdentities(
  deps: Pick<Deps, 'queue'>,
  installationId: number,
): Promise<void> {
  const data: LinkChatIdentitiesJob = { installationId };
  await deps.queue
    .enqueue(LINK_CHAT_IDENTITIES_JOB, data, { singletonKey: `link-chat:${installationId}` })
    .catch((error: unknown) => {
      logError('link chat identities enqueue failed', error, {
        installationId: String(installationId),
      });
    });
}

export async function linkInstallationChatIdentities(
  deps: Pick<Deps, 'db' | 'chatFor'>,
  installationId: number,
): Promise<void> {
  const config = operationalConfig(await getInstallation(deps.db, installationId));
  if (!config) return;
  const linked = await getIdentities(deps.db, installationId, 'slack');
  const candidates = await listInstallationMembers(deps.db, installationId);
  for (const member of candidates) {
    if (linked.has(member.login.toLowerCase())) continue;
    try {
      const override = chatOverrideFor(memberOverrides(config, member.login), 'slack');
      await linkProvider(deps, installationId, 'slack', member.id, override, member.email);
    } catch (error) {
      if (error instanceof ChatDeliveryError && error.code === 'ratelimited') throw error;
      logError('chat identity link failed', error, { installationId: String(installationId) });
    }
  }
}
