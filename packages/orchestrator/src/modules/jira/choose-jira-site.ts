import {
  deletePendingConnection,
  getPendingConnection,
  type MemberRow,
  saveConnection,
} from '@standcast/db';
import type { JiraSite, JiraTokens } from '@standcast/jira';
import type { Deps } from '../../deps';
import { DomainError } from '../access/errors';
import type { MembershipCheck } from '../access/org-context';
import { requireAdmin } from '../access/require-admin';
import { enqueueLinkTrackerIdentities } from '../linear/tracker-identity';

export async function saveJiraSite(
  deps: Pick<Deps, 'db' | 'encryptionKey'>,
  installationId: number,
  site: JiraSite,
  tokens: JiraTokens,
): Promise<void> {
  await saveConnection(
    deps.db,
    installationId,
    'jira',
    site.cloudId,
    JSON.stringify(tokens),
    deps.encryptionKey,
    site.name,
    site.host,
  );
}

export async function chooseJiraSite(
  deps: Deps,
  isMember: MembershipCheck,
  member: MemberRow,
  input: { installationId: number; cloudId: string },
): Promise<void> {
  const { installation } = await requireAdmin(deps, isMember, member, input.installationId);
  const pending = await getPendingConnection(
    deps.db,
    installation.id,
    'jira',
    deps.encryptionKey,
    deps.now(),
  );
  const site = pending?.choices.find((choice) => choice.cloudId === input.cloudId);
  if (!pending || !site) throw new DomainError('invalid_request', 'site was not offered');
  await saveJiraSite(deps, installation.id, site, JSON.parse(pending.secret) as JiraTokens);
  await deletePendingConnection(deps.db, installation.id, 'jira');
  await enqueueLinkTrackerIdentities(deps, installation.id);
}
