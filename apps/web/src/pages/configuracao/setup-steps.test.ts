import { describe, expect, test } from 'bun:test';
import type { SetupStatus } from '@standcast/orchestrator';
import { nextStep, type SetupStep, setupProgress, setupSteps } from './setup-steps';

type Team = SetupStatus['teams'][number];

const team = (over: Partial<Team>): Team => ({
  name: 'backend',
  channel: '#daily',
  chat: 'slack',
  remindAt: '09:00',
  digestAt: '10:00',
  tracker: null,
  ...over,
});

const status = (over: Partial<SetupStatus> = {}) =>
  ({
    slack: { connected: false },
    googleChat: { available: true, spaces: [] },
    config: { status: 'unconfigured', reason: 'no_repo' },
    teams: [],
    linear: { connected: false },
    ...over,
  }) as SetupStatus;

const state = (s: SetupStatus, id: SetupStep['id']) =>
  setupSteps(s).find((x) => x.id === id)?.state;

describe('setupSteps', () => {
  test('github is always done and team is last and uncounted', () => {
    const steps = setupSteps(status());
    expect(steps[0]).toEqual({ id: 'github', state: 'done', counted: true });
    expect(steps.at(-1)?.id).toBe('team');
    expect(steps.at(-1)?.counted).toBe(false);
  });

  test('chat without teams follows Slack or a linked space', () => {
    expect(state(status({ slack: { connected: true, workspace: 'a' } }), 'chat')).toBe('done');
    const space = { name: 'spaces/A', displayName: 'A' };
    expect(state(status({ googleChat: { available: true, spaces: [space] } }), 'chat')).toBe(
      'done',
    );
    expect(state(status(), 'chat')).toBe('todo');
  });

  test('chat with teams needs every team ready', () => {
    const teams = [team({}), team({ name: 'g', chat: 'google-chat', channel: 'spaces/A' })];
    const slack = { connected: true as const, workspace: 'a' };
    expect(state(status({ teams, slack }), 'chat')).toBe('todo');
    const googleChat = { available: true, spaces: [{ name: 'spaces/A', displayName: 'A' }] };
    expect(state(status({ teams, slack, googleChat }), 'chat')).toBe('done');
  });

  test('chat ignores a linked space that is not the team one', () => {
    const teams = [team({ chat: 'google-chat', channel: 'spaces/A' })];
    const googleChat = { available: true, spaces: [{ name: 'spaces/B', displayName: 'B' }] };
    expect(state(status({ teams, googleChat }), 'chat')).toBe('todo');
  });

  test('chat is todo for a Google Chat team without a channel', () => {
    const teams = [team({ chat: 'google-chat', channel: null })];
    const googleChat = { available: true, spaces: [{ name: 'spaces/A', displayName: 'A' }] };
    expect(state(status({ teams, googleChat }), 'chat')).toBe('todo');
  });

  test('linked spaces do not count while Google Chat is unavailable', () => {
    const spaces = [{ name: 'spaces/A', displayName: 'A' }];
    const googleChat = { available: false, spaces };
    expect(state(status({ googleChat }), 'chat')).toBe('todo');
    const teams = [team({ chat: 'google-chat', channel: 'spaces/A' })];
    expect(state(status({ teams, googleChat }), 'chat')).toBe('todo');
  });

  test('config maps its status', () => {
    expect(state(status({ config: { status: 'configured' } }), 'config')).toBe('done');
    const invalid: SetupStatus['config'] = { status: 'invalid', errors: [], lastValid: false };
    expect(state(status({ config: invalid }), 'config')).toBe('error');
    expect(state(status(), 'config')).toBe('todo');
  });

  test('linear only appears for a Linear team', () => {
    expect(state(status(), 'linear')).toBeUndefined();
    const teams = [team({ tracker: 'linear' })];
    expect(state(status({ teams }), 'linear')).toBe('todo');
    const bad = { connected: true, workspace: 'w', urlKey: 'k', invalid: true } as const;
    expect(state(status({ teams, linear: bad }), 'linear')).toBe('error');
    const ok = { ...bad, invalid: false };
    expect(state(status({ teams, linear: ok }), 'linear')).toBe('done');
  });
});

describe('nextStep', () => {
  test('is the first counted step that is not done', () => {
    expect(nextStep(setupSteps(status()))).toBe('chat');
    const invalid: SetupStatus['config'] = { status: 'invalid', errors: [], lastValid: false };
    const s = status({ slack: { connected: true, workspace: 'a' }, config: invalid });
    expect(nextStep(setupSteps(s))).toBe('config');
  });

  test('is null when every counted step is done', () => {
    const s = status({
      slack: { connected: true, workspace: 'a' },
      config: { status: 'configured' },
    });
    expect(nextStep(setupSteps(s))).toBeNull();
  });
});

describe('setupProgress', () => {
  test('counts only the counted steps', () => {
    const s = status({ slack: { connected: true, workspace: 'a' } });
    expect(setupProgress(s)).toEqual({ done: 2, total: 3 });
    expect(setupProgress({ ...s, teams: [team({ tracker: 'linear' })] })).toEqual({
      done: 2,
      total: 4,
    });
  });
});
