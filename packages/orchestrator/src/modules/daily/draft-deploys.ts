import { type ActivityItem, type ReportEnvironment, reportBranches } from '@standcast/core';
import { getTeamReport, listAuthorPullRequestsReached } from '@standcast/db';
import type { Deps } from '../../deps';
import type { OrgContext } from '../access/org-context';

async function reportEnvironments(
  deps: Deps,
  ctx: OrgContext,
): Promise<Map<string, ReportEnvironment>> {
  const reports = await Promise.all(
    ctx.mine.map((team) => getTeamReport(deps.db, ctx.installationId, team.name)),
  );
  const environments = new Map<string, ReportEnvironment>();
  for (const report of reports) {
    if (!report?.enabled) continue;
    for (const { environment, branch } of reportBranches(report)) {
      if (!environments.has(branch)) environments.set(branch, environment);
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
  return rows.flatMap((row): ActivityItem[] => {
    const environment = environments.get(row.branch);
    if (!environment) return [];
    return [
      {
        kind: 'pr_deployed',
        title: `${row.repository}#${row.number}`,
        url: row.url,
        repo: `${ctx.owner}/${row.repository}`,
        at: row.reachedAt,
        branch: row.branch,
        environment,
      },
    ];
  });
}
