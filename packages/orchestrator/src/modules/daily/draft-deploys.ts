import { type ActivityItem, type ReportEnvironment, reportBranches } from '@standcast/core';
import { getTeamReport, listAuthorPullRequestsReached } from '@standcast/db';
import type { Deps } from '../../deps';
import type { OrgContext } from '../access/org-context';

async function reportEnvironments(
  deps: Deps,
  ctx: OrgContext,
): Promise<Map<string, Set<ReportEnvironment>>> {
  const reports = await Promise.all(
    ctx.mine.map((team) => getTeamReport(deps.db, ctx.installationId, team.name)),
  );
  const environments = new Map<string, Set<ReportEnvironment>>();
  for (const report of reports) {
    if (!report?.enabled) continue;
    for (const { environment, branches } of reportBranches(report)) {
      for (const branch of branches) {
        environments.set(branch, (environments.get(branch) ?? new Set()).add(environment));
      }
    }
  }
  return environments;
}

export async function listDeploys(
  deps: Deps,
  ctx: OrgContext,
  since: Date,
): Promise<ActivityItem[]> {
  const environments = await reportEnvironments(deps, ctx);
  if (environments.size === 0) return [];
  const rows = await listAuthorPullRequestsReached(deps.db, {
    installationId: ctx.installationId,
    authorLogin: ctx.member.login,
    since,
    branches: [...environments.keys()],
  });
  return rows.flatMap((row) =>
    [...(environments.get(row.branch) ?? [])].map(
      (environment): ActivityItem => ({
        kind: 'pr_deployed',
        title: `${row.repository}#${row.number}`,
        url: row.url,
        repo: `${ctx.owner}/${row.repository}`,
        at: row.reachedAt,
        branch: row.branch,
        environment,
      }),
    ),
  );
}
