import { reportJiraAccounts, type WorkerDeps } from '@standcast/orchestrator';

export function reportJiraAccountsJob(deps: WorkerDeps): () => Promise<void> {
  return () => reportJiraAccounts(deps);
}
