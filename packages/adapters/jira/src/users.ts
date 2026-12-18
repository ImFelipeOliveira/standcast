import { z } from 'zod';
import type { JiraClient } from './client';

const users = z.array(
  z.object({
    accountId: z.string(),
    accountType: z.string().nullish(),
    emailAddress: z.string().nullish(),
  }),
);

export async function findUserByEmail(client: JiraClient, email: string): Promise<string | null> {
  const res = await client.get<unknown>('/user/search', { query: email, maxResults: '10' });
  const parsed = users.safeParse(res.data);
  if (!parsed.success) return null;
  const wanted = email.toLowerCase();
  const match = parsed.data.find(
    (u) => u.accountType === 'atlassian' && u.emailAddress?.toLowerCase() === wanted,
  );
  return match?.accountId ?? null;
}
