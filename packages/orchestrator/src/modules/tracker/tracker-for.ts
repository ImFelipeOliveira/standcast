import type { StandcastConfig, TeamConfig, TrackerProvider } from '@standcast/core';
import type { Deps } from '../../deps';
import type { DraftWarningSource } from '../daily/draft-warnings';
import type { JiraAccessDeps } from '../jira/jira-access';
import { createJiraTracker } from '../jira/jira-tracker';
import type { LinearAccessDeps } from '../linear/linear-access';
import { createLinearTracker } from '../linear/linear-tracker';
import { nullTracker, type ProjectTracker } from './project-tracker';

export type TrackerDeps = LinearAccessDeps & JiraAccessDeps & Pick<Deps, 'github'>;

export type TrackerFor = (
  installationId: number,
  owner: string,
  config: StandcastConfig,
  team: TeamConfig,
) => Promise<ProjectTracker>;

export function createTrackerFor(deps: TrackerDeps): TrackerFor {
  const linear = createLinearTracker(deps);
  const jira = createJiraTracker(deps);
  return async (installationId, owner, config, team) => {
    if (team.tracker?.provider === 'linear') return linear(installationId, owner, config, team);
    if (team.tracker?.provider === 'jira') return jira(installationId, owner, config, team);
    return nullTracker;
  };
}

export function teamForProvider(
  config: StandcastConfig,
  preferred: readonly TeamConfig[],
  provider: TrackerProvider,
): TeamConfig | null {
  const has = (team: TeamConfig) => team.tracker?.provider === provider;
  return preferred.find(has) ?? config.teams.find(has) ?? null;
}

export function trackerSource(
  team: TeamConfig | undefined,
  part: 'activity' | 'pending' | 'plan',
): DraftWarningSource {
  return team?.tracker?.provider === 'jira' ? `jira_${part}` : `linear_${part}`;
}
