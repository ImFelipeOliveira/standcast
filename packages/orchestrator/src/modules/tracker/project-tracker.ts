import type {
  ActivityItem,
  CardSnapshot,
  CardTarget,
  Pending,
  PlanLookupResult,
  Ref,
  TrackerProvider,
} from '@standcast/core';

export type CardOwners = { blockers: string[]; assignee: string | null; creator: string | null };

export type CardText = {
  identifier: string;
  url: string;
  title: string;
  description: string;
  labels: string[];
};

export type StaleCards = { cards: CardSnapshot[]; truncated: boolean };

export interface ProjectTracker {
  readonly connected: boolean;
  readonly provider: TrackerProvider | null;
  cardOwners(ref: Ref): Promise<CardOwners | null>;
  cardText(identifier: string, workspace?: string): Promise<CardText | null>;
  listActivity(login: string, since: Date): Promise<ActivityItem[]>;
  listStaleInProgress(login: string): Promise<StaleCards>;
  listAssignedOpen(login: string): Promise<Pending>;
  lookupCards(
    login: string,
    refs: CardTarget[],
    since: Date,
  ): Promise<Map<string, PlanLookupResult>>;
}

export const nullTracker: ProjectTracker = {
  connected: false,
  provider: null,
  cardOwners: async () => null,
  cardText: async () => null,
  listActivity: async () => [],
  listStaleInProgress: async () => ({ cards: [], truncated: false }),
  listAssignedOpen: async () => ({ items: [], truncated: false }),
  lookupCards: async () => new Map(),
};
