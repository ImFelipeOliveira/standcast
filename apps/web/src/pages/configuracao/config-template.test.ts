import { afterEach, describe, expect, test } from 'bun:test';
import { parseConfig } from '@standcast/core';
import type { SetupStatus } from '@standcast/orchestrator';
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
});

describe('browserTimezone', () => {
  const original = Intl.DateTimeFormat;
  afterEach(() => {
    Intl.DateTimeFormat = original;
  });

  const stub = (timeZone: string) => {
    class Fake {
      constructor(_locale?: unknown, opts?: { timeZone?: string }) {
        if (opts?.timeZone === 'Not/AZone') throw new RangeError('invalid');
      }
      resolvedOptions() {
        return { timeZone };
      }
    }
    Intl.DateTimeFormat = Fake as unknown as typeof Intl.DateTimeFormat;
  };

  test('returns the resolved zone', () => {
    expect(browserTimezone()).toBe(original().resolvedOptions().timeZone || 'UTC');
  });

  test('falls back to UTC for an empty or invalid zone', () => {
    stub('');
    expect(browserTimezone()).toBe('UTC');
    stub('Not/AZone');
    expect(browserTimezone()).toBe('UTC');
  });
});
