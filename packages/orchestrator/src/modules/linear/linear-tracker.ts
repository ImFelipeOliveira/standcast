import {
  type ActivityItem,
  type CardTarget,
  type Pending,
  type PlanLookupResult,
  parseLinearIssueUrl,
  type Ref,
  type StandcastConfig,
  type TeamConfig,
} from '@standcast/core';
import { getIdentityByLogin } from '@standcast/db';
import {
  getIssue,
  getIssueText,
  LinearAuthError,
  LinearGraphqlError,
  type LinearIssue,
  type LinearUser,
  listAssignedOpen,
  listCardActivity,
  listStaleInProgress,
  lookupPlannedCards,
} from '@standcast/linear';
import type { Deps } from '../../deps';
import { logError } from '../../log-error';
import { type LinearAccess, type LinearAccessDeps, linearClientFor } from './linear-access';
import {
  type CardOwners,
  type CardText,
  nullTracker,
  type ProjectTracker,
  type StaleCards,
} from './project-tracker';
import { configPeople, loginForLinearUser } from './tracker-identity';

export type TrackerDeps = LinearAccessDeps & Pick<Deps, 'github'>;

export type TrackerFor = (
  installationId: number,
  owner: string,
  config: StandcastConfig,
  team: TeamConfig,
) => Promise<ProjectTracker>;

const FINAL_GRAPHQL_CODES = new Set(['FORBIDDEN', 'INVALID_INPUT']);

class LinearTracker implements ProjectTracker {
  readonly connected = true;
  private people: Promise<Set<string>> | null = null;

  constructor(
    private readonly deps: TrackerDeps,
    private readonly access: LinearAccess,
    private readonly installationId: number,
    private readonly owner: string,
    private readonly config: StandcastConfig,
    private readonly teamKey: string,
  ) {}

  async cardOwners(ref: Ref): Promise<CardOwners | null> {
    const parsed = parseLinearIssueUrl(ref.url);
    if (!parsed) return null;
    if (!this.inWorkspace(parsed.workspace)) return null;
    const extra = { installationId: String(this.installationId) };
    let issue: LinearIssue | null;
    try {
      issue = await getIssue(this.access.client, parsed.identifier);
    } catch (error) {
      logError('linear card lookup failed', error, extra);
      if (error instanceof LinearAuthError) await this.invalidateQuietly();
      return null;
    }
    if (!issue) return null;
    try {
      const people = await this.resolvePeople();
      const loginFor = (user: LinearUser | null) =>
        user
          ? loginForLinearUser(this.deps, this.installationId, this.config, people, user)
          : Promise.resolve(null);
      const blockers: string[] = [];
      for (const blocker of issue.blockedBy) {
        const login = await loginFor(blocker.assignee);
        if (login && !blockers.includes(login)) blockers.push(login);
      }
      return {
        blockers,
        assignee: await loginFor(issue.assignee),
        creator: await loginFor(issue.creator),
      };
    } catch (error) {
      logError('tracker people resolution failed', error, extra);
      return null;
    }
  }

  async cardText(identifier: string, workspace?: string): Promise<CardText | null> {
    if (!this.ownsCard(identifier)) return null;
    if (workspace !== undefined && !this.inWorkspace(workspace)) return null;
    let card: CardText | null;
    try {
      card = await getIssueText(this.access.client, identifier);
    } catch (error) {
      logError('linear card text failed', error, { installationId: String(this.installationId) });
      if (error instanceof LinearAuthError) await this.invalidateQuietly();
      // only auth and forbidden or invalid input are final; anything else can succeed later, so the report job retries
      const final =
        error instanceof LinearAuthError ||
        (error instanceof LinearGraphqlError && FINAL_GRAPHQL_CODES.has(error.code ?? ''));
      if (!final) throw error;
      return null;
    }
    return card && this.ownsCard(card.identifier) ? card : null;
  }

  private inWorkspace(workspace: string): boolean {
    return workspace.toLowerCase() === this.access.organization.urlKey.toLowerCase();
  }

  private ownsCard(identifier: string): boolean {
    return identifier.toUpperCase().startsWith(`${this.teamKey.toUpperCase()}-`);
  }

  async listActivity(login: string, since: Date): Promise<ActivityItem[]> {
    const userId = await this.linearUserId(login);
    if (!userId) return [];
    return this.guard(() =>
      listCardActivity(this.access.client, { userId, teamKey: this.teamKey, since }),
    );
  }

  async listStaleInProgress(login: string): Promise<StaleCards> {
    const userId = await this.linearUserId(login);
    if (!userId) return { cards: [], truncated: false };
    return this.guard(() =>
      listStaleInProgress(this.access.client, { userId, teamKey: this.teamKey }),
    );
  }

  async listAssignedOpen(login: string): Promise<Pending> {
    const userId = await this.linearUserId(login);
    if (!userId) return { items: [], truncated: false };
    return this.guard(() =>
      listAssignedOpen(this.access.client, { userId, teamKey: this.teamKey }),
    );
  }

  async lookupCards(
    login: string,
    refs: CardTarget[],
    since: Date,
  ): Promise<Map<string, PlanLookupResult>> {
    const userId = await this.linearUserId(login);
    if (!userId) return new Map();
    const workspace = this.access.organization.urlKey.toLowerCase();
    const targets = refs.filter(
      (ref) => parseLinearIssueUrl(ref.url)?.workspace.toLowerCase() === workspace,
    );
    if (targets.length === 0) return new Map();
    return this.guard(() => lookupPlannedCards(this.access.client, { userId, since, targets }));
  }

  private linearUserId(login: string): Promise<string | null> {
    return getIdentityByLogin(this.deps.db, this.installationId, 'linear', login);
  }

  private async guard<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof LinearAuthError) await this.invalidateQuietly();
      throw error;
    }
  }

  private async invalidateQuietly(): Promise<void> {
    try {
      await this.access.invalidate();
    } catch (failure) {
      logError('linear connection invalidation failed', failure, {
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

export function createTrackerFor(deps: TrackerDeps): TrackerFor {
  return async (installationId, owner, config, team) => {
    const tracker = team.tracker;
    if (tracker?.provider !== 'linear') return nullTracker;
    try {
      const access = await linearClientFor(deps, installationId);
      if (!access) return nullTracker;
      return new LinearTracker(deps, access, installationId, owner, config, tracker.team);
    } catch (error) {
      logError('linear tracker unavailable', error, { installationId: String(installationId) });
      return nullTracker;
    }
  };
}
