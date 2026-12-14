import type { JiraClient } from './client';
import { JiraNotFoundError } from './errors';
import type { JiraPriority } from './search';

export async function listPriorities(client: JiraClient): Promise<JiraPriority[]> {
  try {
    const res = await client.get<unknown>('/priority');
    if (!Array.isArray(res.data)) return [];
    return res.data.flatMap((p: { id?: unknown; name?: unknown }) =>
      typeof p?.id === 'string' && typeof p.name === 'string' ? [{ id: p.id, name: p.name }] : [],
    );
  } catch (err) {
    if (err instanceof JiraNotFoundError) return [];
    throw err;
  }
}
