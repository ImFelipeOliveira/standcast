import type { SetupStatus } from '@standcast/orchestrator';

export type SetupStepId = 'github' | 'chat' | 'config' | 'linear' | 'jira' | 'team';
export type SetupStepState = 'done' | 'todo' | 'error';
export type SetupStep = { id: SetupStepId; state: SetupStepState; counted: boolean };

export const usesLinear = (status: SetupStatus) =>
  status.teams.some((team) => team.tracker === 'linear');

export const linearState = (status: SetupStatus): SetupStepState => {
  if (!status.linear.connected) return 'todo';
  return status.linear.invalid ? 'error' : 'done';
};

export const usesJira = (status: SetupStatus) =>
  status.teams.some((team) => team.tracker === 'jira');

export const jiraState = (status: SetupStatus): SetupStepState => {
  if (!status.jira.available) return 'error';
  if (!status.jira.connected) return 'todo';
  return status.jira.invalid ? 'error' : 'done';
};

const chatReady = (status: SetupStatus) => {
  const googleSpaces = status.googleChat.available ? status.googleChat.spaces : [];
  if (status.teams.length === 0) return status.slack.connected || googleSpaces.length > 0;
  const spaces = new Set(googleSpaces.map((space) => space.name));
  return status.teams.every((team) =>
    team.chat === 'slack'
      ? status.slack.connected
      : team.channel !== null && spaces.has(team.channel),
  );
};

const configState = (status: SetupStatus): SetupStepState =>
  status.config.status === 'configured'
    ? 'done'
    : status.config.status === 'invalid'
      ? 'error'
      : 'todo';

export function setupSteps(status: SetupStatus): SetupStep[] {
  return [
    { id: 'github', state: 'done', counted: true },
    { id: 'chat', state: chatReady(status) ? 'done' : 'todo', counted: true },
    { id: 'config', state: configState(status), counted: true },
    ...(usesLinear(status)
      ? [{ id: 'linear' as const, state: linearState(status), counted: true }]
      : []),
    ...(usesJira(status)
      ? [{ id: 'jira' as const, state: jiraState(status), counted: status.jira.available }]
      : []),
    { id: 'team', state: 'todo', counted: false },
  ];
}

export const nextStep = (steps: SetupStep[]): SetupStepId | null =>
  steps.find((step) => step.counted && step.state !== 'done')?.id ?? null;

export function setupProgress(status: SetupStatus): { done: number; total: number } {
  const counted = setupSteps(status).filter((step) => step.counted);
  return { done: counted.filter((step) => step.state === 'done').length, total: counted.length };
}
