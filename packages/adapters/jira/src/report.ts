import { z } from 'zod';
import type { JiraClient } from './client';

export const REPORT_BATCH_MAX = 90;

export type AccountReport = {
  closed: string[];
  updated: string[];
  cyclePeriodDays: number | null;
};

const answer = z.object({ accounts: z.array(z.unknown()) });

const entry = z.object({
  accountId: z.string(),
  status: z.enum(['closed', 'updated']),
});

export async function reportAccounts(
  client: JiraClient,
  accounts: { accountId: string; updatedAt: Date }[],
): Promise<AccountReport> {
  if (accounts.length > REPORT_BATCH_MAX) {
    throw new Error(`report at most ${REPORT_BATCH_MAX} accounts at a time`);
  }
  const res = await client.post<unknown>('/app/report-accounts/', {
    accounts: accounts.map((a) => ({
      accountId: a.accountId,
      updatedAt: a.updatedAt.toISOString(),
    })),
  });
  const header = res.headers.get('cycle-period');
  const days = header !== null && /^\d+$/.test(header.trim()) ? Number(header) : null;
  const report: AccountReport = {
    closed: [],
    updated: [],
    cyclePeriodDays: days !== null && days >= 1 && days <= 30 ? days : null,
  };
  if (res.status === 200) {
    const list = answer.safeParse(res.data);
    if (!list.success) throw new Error('jira invalid response');
    for (const item of list.data.accounts) {
      const a = entry.safeParse(item);
      if (a.success) report[a.data.status].push(a.data.accountId);
    }
  }
  return report;
}
