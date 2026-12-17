import { deleteJiraConnection, type MemberRow } from '@standcast/db';
import type { Deps } from '../../deps';
import type { MembershipCheck } from '../access/org-context';
import { requireAdmin } from '../access/require-admin';

export async function disconnectJira(
  deps: Deps,
  isMember: MembershipCheck,
  member: MemberRow,
  installationId: number,
): Promise<void> {
  const { installation } = await requireAdmin(deps, isMember, member, installationId);
  await deleteJiraConnection(deps.db, installation.id);
}
