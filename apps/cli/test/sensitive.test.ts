import { describe, expect, test } from 'bun:test';
import type { DailySubmission } from '@standcast/core';
import { describeSensitive, findSensitive, isCnpj, isCpf, sensitiveKinds } from '../src/sensitive';

describe('sensitiveKinds', () => {
  test('finds credentials, emails, phones, CPFs and CNPJs', () => {
    expect(sensitiveKinds(`token ghp_${'a1B2'.repeat(9)}`)).toEqual(['credential']);
    expect(sensitiveKinds('password=hunter2hunter2')).toEqual(['credential']);
    expect(sensitiveKinds('sent it to maria.souza+bill@acme.com.br')).toEqual(['email']);
    expect(sensitiveKinds('called (95) 99123-4567')).toEqual(['phone']);
    expect(sensitiveKinds('called +55 95 99123-4567')).toEqual(['phone']);
    expect(sensitiveKinds('called 95 991234567')).toEqual(['phone']);
    expect(sensitiveKinds('customer 529.982.247-25')).toEqual(['cpf']);
    expect(sensitiveKinds('CPF: 52998224725')).toEqual(['cpf']);
    expect(sensitiveKinds('store 11.222.333/0001-81')).toEqual(['cnpj']);
    expect(sensitiveKinds('cnpj 11222333000181')).toEqual(['cnpj']);
    expect(sensitiveKinds('store 12.ABC.345/01DE-35')).toEqual(['cnpj']);
    expect(sensitiveKinds(`key sk_live_${'4eC39HqLyjWDarjtT1zdp7dc'}`)).toEqual(['credential']);
    expect(
      sensitiveKinds(`Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.${'s1gn4tur3'.repeat(2)}`),
    ).toEqual(['credential']);
  });

  test('finds a password of letters only when it is assigned with = or quoted', () => {
    for (const text of [
      'password=correcthorse',
      'Set DB_PASSWORD = correcthorse on staging',
      'password="correcthorse"',
      "pwd: 'correcthorse'",
      '{"password": "correcthorse"}',
    ]) {
      expect(sensitiveKinds(text)).toEqual(['credential']);
    }
  });

  test('finds a credential of letters only after a Basic or Bearer scheme', () => {
    for (const text of [
      'Authorization: Basic dXNlcjpwYXNz',
      'Authorization: Basic bWlhOsOnYWbDqWFh',
      'Sent auth Bearer AbCdEfGhIjKlMnOpQrStUv to the API',
    ]) {
      expect(sensitiveKinds(text)).toEqual(['credential']);
    }
  });

  test('a letters-only Bearer token counts from 20 letters that look random', () => {
    expect(sensitiveKinds('Authorization: Bearer AbCdEfGhIjKlMnOpQrSt')).toEqual(['credential']);
    expect(sensitiveKinds('Authorization: Bearer AbCdEfGhIjKlMnOpQrS')).toEqual([]);
    expect(sensitiveKinds('Authorization: Bearer aAaAaAaAaAaAaAaAaAaA')).toEqual([]);
  });

  test('finds a credential after a scheme inside a quoted value', () => {
    for (const text of [
      '{"Authorization":"Basic dXNlcjpwYXNz"}',
      '{"Authorization":"Basic bWlhOsOnYWbDqWFh"}',
      '{"Authorization": "Bearer abc123def456ghi789"}',
    ]) {
      expect(sensitiveKinds(text)).toEqual(['credential']);
    }
  });

  test('finds a Brazilian landline written with its area code', () => {
    for (const text of [
      'Call (95) 3222-1234',
      'called +55 11 2345-6789',
      'ligar no (11)23456789',
    ]) {
      expect(sensitiveKinds(text)).toEqual(['phone']);
    }
  });

  test('leaves ordinary work text alone', () => {
    for (const text of [
      'Moved rows 3222-1234 to the archive',
      'Sprint (12) closed on 2026-12-15',
      'Reviewed (42) 2024-12 issues',
      'Raised the batch (10) from 2000 to 4000',
      'Documented the "Authorization": "Bearer token" header',
      'Added the Authorization: Bearer header to the client',
      'Replaced Authorization: Basic with Bearer tokens',
      'Sent auth: Bearer JWT to the API',
      'Switched the client to Authorization: Bearer OAuth tokens',
      'Sent Authorization: Bearer GitHub token',
      'Fixed auth Bearer GitHub tokens',
      'Moved auth Bearer WhatsApp and LinkedIn tokens to the vault',
      'Added the Authorization: Bearer JavaScript client',
      'Set the auth Bearer PostgreSQL proxy',
      'Added Authorization: Bearer GitHubActions support',
      'Sent Authorization: Bearer MicrosoftTeams tokens',
      'Moved auth Bearer GoogleCloudPlatform keys to the vault',
      'Replaced Authorization: Basic GitHubActions login',
      'Fixed the password reset flow',
      'Password: added a rate limit to the reset flow',
      'Fixed the password: reset flow',
      'Handled the callback with token=expired',
      'Moved secret="staging" to the new vault',
      'Merged acme/api#8226 and moved ENG-1196 to review',
      'Order 12912345678 was refunded',
      'Merchant 52998224726 reprocessed',
      'Released v2.14.0 at 14:00 UTC, 3 commits',
      'Reviewed @maria pull request',
      'Commit 4f7793aa fixed the review window',
      'Bumped react@19.0.1 and @octokit/core@7.0.3',
      'Atualizei o next para next@15.1.0',
      'Rotacionei o secret DATABASE_PASSWORD no Vault',
      'Moved the token GITHUB_APP_PRIVATE_KEY to Vault',
      'Rotated the key ENG-1234',
      'Fixed token refresh2 bug',
      'Fixed the token: refresh flow',
      'Ran migration 20261214000048_add_index',
      'Customer 52998224725 reprocessed',
      'Store 11222333000181 synced',
    ]) {
      expect(sensitiveKinds(text)).toEqual([]);
    }
  });

  test('CPF and CNPJ need valid check digits', () => {
    expect(isCpf('529.982.247-25')).toBe(true);
    expect(isCpf('529.982.247-24')).toBe(false);
    expect(isCpf('111.111.111-11')).toBe(false);
    expect(isCnpj('11.222.333/0001-81')).toBe(true);
    expect(isCnpj('11.222.333/0001-80')).toBe(false);
    expect(isCnpj('00000000000000')).toBe(false);
    expect(isCnpj('12.ABC.345/01DE-35')).toBe(true);
    expect(isCnpj('12.ABC.345/01DE-36')).toBe(false);
  });
});

describe('findSensitive', () => {
  test('names each item that carries sensitive data', () => {
    const daily: DailySubmission = {
      org: 'acme',
      yesterday: [{ text: 'Fixed the login' }, { text: 'Talked to joao@acme.com' }],
      today: [{ text: 'Refund 529.982.247-25' }],
      blockers: [],
      support: [{ text: 'Need the key password=hunter2hunter2' }],
    };
    expect(describeSensitive('en', findSensitive(daily))).toEqual([
      'yesterday.1.text: looks like an email address; remove it before sending',
      'today.0.text: looks like a CPF; remove it before sending',
      'support.0.text: looks like an access token or password; remove it before sending',
    ]);
  });

  test('scans the title of each ref too', () => {
    const ref = (title: string) => ({
      kind: 'card' as const,
      url: 'https://linear.app/acme/issue/ENG-1196',
      title,
    });
    const daily: DailySubmission = {
      org: 'acme',
      yesterday: [{ text: 'Fixed the login', ref: ref('Contact alice@acme.com') }],
      today: [{ text: 'Review the queue', ref: ref('ENG-1196 Password reset flow') }],
      blockers: [{ text: 'Waiting on the refund', ref: ref('Refund 529.982.247-25') }],
      support: [{ text: 'Need a hand', ref: ref('fix(cli): bump react@19.0.1 (#285)') }],
    };
    expect(findSensitive(daily)).toEqual([
      { path: 'yesterday.0.ref.title', kind: 'email' },
      { path: 'blockers.0.ref.title', kind: 'cpf' },
    ]);
  });

  test('leaves ordinary ref titles alone', () => {
    const daily: DailySubmission = {
      org: 'acme',
      yesterday: [
        {
          text: 'Merged the review window fix',
          ref: {
            kind: 'pull_request',
            url: 'https://github.com/acme/api/pull/285',
            title: 'fix(github): count a draft review only when submitted in the window (#285)',
          },
        },
        {
          text: 'Released the API',
          ref: {
            kind: 'commit',
            url: 'https://github.com/acme/api/commit/4f7793aa',
            title: 'chore(main): release 2.14.0 on 2026-12-15',
          },
        },
      ],
      today: [
        {
          text: 'Finish the password reset flow',
          ref: {
            kind: 'issue',
            url: 'https://github.com/acme/api/issues/8226',
            title: 'Password: reset link expires after 15 minutes',
          },
        },
      ],
      blockers: [],
      support: [],
    };
    expect(findSensitive(daily)).toEqual([]);
  });
});
