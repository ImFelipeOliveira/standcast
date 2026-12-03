import { afterEach, describe, expect, test } from 'bun:test';
import { parseConfig } from '@standcast/core';
import type { SetupStatus } from '@standcast/orchestrator';
import { newConfigFileUrl, newConfigRepoUrl } from './ConfigFile';
import { browserTimezone, standcastYmlTemplate, templateChat } from './config-template';

const status = (slack: boolean, spaces: { name: string; displayName: string }[]) =>
  ({ slack: { connected: slack }, googleChat: { available: true, spaces } }) as SetupStatus;

const render = (chat: ReturnType<typeof templateChat>, timezone = 'Europe/Lisbon') =>
  standcastYmlTemplate({ login: 'alice', teamName: 'Team', lang: 'en', timezone, chat });

describe('standcastYmlTemplate', () => {
  test('has a single team in the given timezone', () => {
    const template = render({ provider: 'slack', channel: '#daily' });
    expect(template.match(/- name:/g)).toHaveLength(1);
    expect(template).toContain('timezone: Europe/Lisbon');
    expect(template).toContain('language: en');
  });

  test('parses as a valid config for both providers', () => {
    for (const chat of [
      { provider: 'slack', channel: '#daily' },
      { provider: 'google-chat', channel: 'spaces/AAA1' },
    ] as const) {
      const result = parseConfig(render(chat));
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.config.teams[0]?.chat).toEqual(chat);
    }
  });
});

describe('templateChat', () => {
  const spaces = [{ name: 'spaces/AAA1', displayName: 'Daily' }];

  test('uses the linked Google Chat space when Slack is not connected', () => {
    expect(templateChat(status(false, spaces))).toEqual({
      provider: 'google-chat',
      channel: 'spaces/AAA1',
    });
  });

  test('uses Slack when connected or when no space is linked', () => {
    expect(templateChat(status(true, spaces))).toEqual({ provider: 'slack', channel: '#daily' });
    expect(templateChat(status(false, []))).toEqual({ provider: 'slack', channel: '#daily' });
  });

  test('ignores linked spaces while Google Chat is unavailable', () => {
    const off = {
      ...status(false, spaces),
      googleChat: { available: false, spaces },
    } as SetupStatus;
    expect(templateChat(off)).toEqual({ provider: 'slack', channel: '#daily' });
  });
});

describe('browserTimezone', () => {
  const original = Intl.DateTimeFormat;
  afterEach(() => {
    Intl.DateTimeFormat = original;
  });

  const stub = (timeZone: string) => {
    function Fake(_locale?: unknown, opts?: { timeZone?: string }) {
      if (opts?.timeZone === 'Not/AZone') throw new RangeError('invalid');
      return { resolvedOptions: () => ({ timeZone }) };
    }
    Intl.DateTimeFormat = Fake as unknown as typeof Intl.DateTimeFormat;
  };

  test('falls back to UTC for an empty zone', () => {
    stub('');
    expect(browserTimezone()).toBe('UTC');
  });

  test('falls back to UTC for an invalid zone', () => {
    stub('Not/AZone');
    expect(browserTimezone()).toBe('UTC');
  });

  test('returns a valid zone', () => {
    stub('Europe/Lisbon');
    expect(browserTimezone()).toBe('Europe/Lisbon');
  });
});

describe('config repository urls', () => {
  test('creates the file in the given repository and branch', () => {
    expect(newConfigFileUrl('acme', '.github-private', 'main', 'teams: []')).toBe(
      'https://github.com/acme/.github-private/new/main?filename=standcast.yml&value=teams%3A%20%5B%5D',
    );
    expect(newConfigFileUrl('a b', 'r', 'feat/x', '')).toBe(
      'https://github.com/a%20b/r/new/feat%2Fx?filename=standcast.yml&value=',
    );
  });

  test('suggests a private repository owned by the organization', () => {
    expect(newConfigRepoUrl('acme', '.github-private')).toBe(
      'https://github.com/new?owner=acme&name=.github-private&visibility=private',
    );
  });
});
