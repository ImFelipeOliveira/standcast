import { type JiraPriority, listPriorities } from '@standcast/jira';
import type { JiraAccess } from './jira-access';

export const PRIORITY_CACHE_MS = 24 * 60 * 60 * 1000;

const cache = new Map<string, { at: number; priorities: JiraPriority[] }>();

export async function sitePriorities(access: JiraAccess, now: Date): Promise<JiraPriority[]> {
  const hit = cache.get(access.cloudId);
  if (hit && now.getTime() - hit.at <= PRIORITY_CACHE_MS) return hit.priorities;
  const priorities = await listPriorities(access.client);
  cache.set(access.cloudId, { at: now.getTime(), priorities });
  return priorities;
}
