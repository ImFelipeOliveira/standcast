import { linkInstallationChatIdentities, type WorkerDeps } from '@standcast/orchestrator';
import { z } from 'zod';

const schema = z.object({ installationId: z.number().int() });

export function linkChatIdentitiesJob(deps: WorkerDeps): (data: object) => Promise<void> {
  return (data) => linkInstallationChatIdentities(deps, schema.parse(data).installationId);
}
