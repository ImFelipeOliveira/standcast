import {
  type ActivityItem,
  type CardTarget,
  type Pending,
  type PlanLookupResult,
  parseCardUrl,
  type Ref,
  type StandcastConfig,
  type TeamConfig,
} from '@standcast/core';
import {
  getIssueOwners,
  getIssueText,
  JiraAuthError,
  JiraNotFoundError,
  listAssignedOpen,
  listIssueActivity,
  listStaleInProgress,
  lookupPlannedIssues,
} from '@standcast/jira';
import { logError } from '../../log-error';
import { configPeople } from '../linear/tracker-identity';
import {
  type CardOwners,
  type CardText,
  nullTracker,
  type ProjectTracker,
  type StaleCards,
} from '../tracker/project-tracker';
import type { TrackerDeps, TrackerFor } from '../tracker/tracker-for';
import { type JiraAccess, jiraClientFor } from './jira-access';
import { jiraAccountIdFor, loginForJiraAccount } from './jira-identity';
import { sitePriorities } from './site-priorities';

class JiraTracker implements ProjectTracker {
  readonly connected = true;
  readonly provider = 'jira' as const;
  private people: Promise<Set<string>> | null = null;

  constructor(
    private readonly deps: TrackerDeps,
    private readonly access: JiraAccess,
    private readonly installationId: number,
    private readonly owner: string,
    private readonly config: StandcastConfig,
    private readonly projectKey: string,
  ) {}

  async cardOwners(ref: Ref): Promise<CardOwners | null> {
    const key = this.ownKey(ref.url);
    if (!key) return null;
    try {
      const issue = await getIssueOwners(this.access.client, key);
      if (!issue) return null;
      const people = await this.resolvePeople();
      const loginFor = (accountId: string | null) =>
        accountId
          ? loginForJiraAccount(this.deps, this.installationId, this.config, people, accountId)
          : Promise.resolve(null);
      const blockers: string[] = [];
      for (const blocker of issue.blockers) {
        const login = await loginFor(blocker.assignee);
        if (login && !blockers.includes(login)) blockers.push(login);
      }
      return {
        blockers,
        assignee: await loginFor(issue.assignee),
        creator: await loginFor(issue.reporter),
      };
    } catch (error) {
      if (error instanceof JiraAuthError) {
        await this.invalidateQuietly();
        return null;
      }
      logError('jira card lookup failed', error, { installationId: String(this.installationId) });
      return null;
    }
  }

  async cardText(identifier: string, workspace?: string): Promise<CardText | null> {
    if (!this.ownsKey(identifier)) return null;
    if (workspace !== undefined && workspace.toLowerCase() !== this.access.host.toLowerCase()) {
      return null;
    }
    try {
      return await getIssueText(this.access.client, this.access.host, identifier.toUpperCase());
    } catch (error) {
      if (error instanceof JiraAuthError) {
        await this.invalidateQuietly();
        return null;
      }
      if (error instanceof JiraNotFoundError) return null;
      throw error;
    }
  }

  async listActivity(login: string, since: Date): Promise<ActivityItem[]> {
    const accountId = await this.accountId(login);
    if (!accountId) return [];
    return this.guard(() =>
      listIssueActivity(this.access.client, {
        ...this.scope(accountId),
        since,
        now: this.deps.now(),
      }),
    );
  }

  async listStaleInProgress(login: string): Promise<StaleCards> {
    const accountId = await this.accountId(login);
    if (!accountId) return { cards: [], truncated: false };
    return this.guard(() => listStaleInProgress(this.access.client, this.scope(accountId)));
  }

  async listAssignedOpen(login: string): Promise<Pending> {
    const accountId = await this.accountId(login);
    if (!accountId) return { items: [], truncated: false };
    return this.guard(async () =>
      listAssignedOpen(this.access.client, {
        ...this.scope(accountId),
        priorities: await sitePriorities(this.access, this.deps.now()),
      }),
    );
  }

  async lookupCards(
    login: string,
    refs: CardTarget[],
    since: Date,
  ): Promise<Map<string, PlanLookupResult>> {
    const accountId = await this.accountId(login);
    if (!accountId) return new Map();
    const targets = refs.filter((ref) => this.ownKey(ref.url) !== null);
    if (targets.length === 0) return new Map();
    return this.guard(() =>
      lookupPlannedIssues(this.access.client, {
        host: this.access.host,
        accountId,
        since,
        targets,
      }),
    );
  }

  private scope(accountId: string) {
    return { host: this.access.host, projectKey: this.projectKey, accountId };
  }

  private ownsKey(key: string): boolean {
    return key.toUpperCase().startsWith(`${this.projectKey.toUpperCase()}-`);
  }

  private ownKey(url: string): string | null {
    const card = parseCardUrl(url);
    if (card?.provider !== 'jira') return null;
    if (card.workspace.toLowerCase() !== this.access.host.toLowerCase()) return null;
    return this.ownsKey(card.identifier) ? card.identifier : null;
  }

  private accountId(login: string): Promise<string | null> {
    return jiraAccountIdFor(this.deps, this.installationId, this.config, login);
  }

  private async guard<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof JiraAuthError) await this.invalidateQuietly();
      throw error;
    }
  }

  private async invalidateQuietly(): Promise<void> {
    try {
      await this.access.invalidate();
    } catch (failure) {
      logError('jira connection invalidation failed', failure, {
        installationId: String(this.installationId),
      });
    }
  }

  private resolvePeople(): Promise<Set<string>> {
    this.people ??= configPeople(this.deps, this.installationId, this.owner, this.config).catch(
      (error: unknown) => {
        this.people = null;
        throw error;
      },
    );
    return this.people;
  }
}

export function createJiraTracker(deps: TrackerDeps): TrackerFor {
  return async (
    installationId: number,
    owner: string,
    config: StandcastConfig,
    team: TeamConfig,
  ): Promise<ProjectTracker> => {
    const tracker = team.tracker;
    if (tracker?.provider !== 'jira') return nullTracker;
    try {
      const access = await jiraClientFor(deps, installationId);
      if (!access) return nullTracker;
      return new JiraTracker(deps, access, installationId, owner, config, tracker.team);
    } catch (error) {
      logError('jira tracker unavailable', error, { installationId: String(installationId) });
      return nullTracker;
    }
  };
}
