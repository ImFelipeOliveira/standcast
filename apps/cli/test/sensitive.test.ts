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
    expect(sensitiveKinds('customer 52998224725')).toEqual(['cpf']);
    expect(sensitiveKinds('store 11.222.333/0001-81')).toEqual(['cnpj']);
    expect(sensitiveKinds('store 11222333000181')).toEqual(['cnpj']);
  });

  test('leaves ordinary work text alone', () => {
    for (const text of [
      'Merged acme/api#8226 and moved PIGZTEC-1196 to review',
      'Order 12912345678 was refunded',
      'Merchant 52998224726 reprocessed',
      'Released v2.14.0 at 14:00 UTC, 3 commits',
      'Reviewed @maria pull request',
      'Commit 4f7793aa fixed the review window',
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
    expect(describeSensitive(findSensitive(daily))).toEqual([
      'yesterday.1.text: looks like an email address; remove it before sending',
      'today.0.text: looks like a CPF; remove it before sending',
      'support.0.text: looks like an access token or password; remove it before sending',
    ]);
  });
});
