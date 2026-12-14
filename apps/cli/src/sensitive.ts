import type { DailySubmission } from '@standcast/core';
import { hasCredential } from './draft/redact';

export type SensitiveKind = 'credential' | 'email' | 'phone' | 'cpf' | 'cnpj';

export type SensitiveIssue = { path: string; kind: SensitiveKind };

const SECTIONS = ['yesterday', 'today', 'blockers', 'support'] as const;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/;
const PHONE = /(?:\+55\s?\(?\d{2}\)?[\s-]?|\(\d{2}\)\s?|\b\d{2}[\s-])9\d{4}[\s-]?\d{4}\b/;
const CPF = /(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g;
const CNPJ = /(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g;
const CNPJ_FIRST = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const CNPJ_SECOND = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

const LABELS: Record<SensitiveKind, string> = {
  credential: 'an access token or password',
  email: 'an email address',
  phone: 'a phone number',
  cpf: 'a CPF',
  cnpj: 'a CNPJ',
};

function digitsOf(text: string): number[] {
  return [...text.replace(/\D/g, '')].map(Number);
}

function allSame(digits: number[]): boolean {
  return digits.every((digit) => digit === digits[0]);
}

function cpfDigit(digits: number[], length: number): number {
  let sum = 0;
  for (let i = 0; i < length; i++) sum += (digits[i] ?? 0) * (length + 1 - i);
  const rest = (sum * 10) % 11;
  return rest === 10 ? 0 : rest;
}

export function isCpf(text: string): boolean {
  const digits = digitsOf(text);
  if (digits.length !== 11 || allSame(digits)) return false;
  return cpfDigit(digits, 9) === digits[9] && cpfDigit(digits, 10) === digits[10];
}

function cnpjDigit(digits: number[], weights: number[]): number {
  const sum = weights.reduce((total, weight, i) => total + weight * (digits[i] ?? 0), 0);
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

export function isCnpj(text: string): boolean {
  const digits = digitsOf(text);
  if (digits.length !== 14 || allSame(digits)) return false;
  return (
    cnpjDigit(digits, CNPJ_FIRST) === digits[12] && cnpjDigit(digits, CNPJ_SECOND) === digits[13]
  );
}

export function sensitiveKinds(text: string): SensitiveKind[] {
  const kinds: SensitiveKind[] = [];
  if (hasCredential(text)) kinds.push('credential');
  if (EMAIL.test(text)) kinds.push('email');
  if ([...text.matchAll(CNPJ)].some((match) => isCnpj(match[0]))) kinds.push('cnpj');
  if ([...text.matchAll(CPF)].some((match) => isCpf(match[0]))) kinds.push('cpf');
  if (PHONE.test(text)) kinds.push('phone');
  return kinds;
}

export function findSensitive(daily: DailySubmission): SensitiveIssue[] {
  return SECTIONS.flatMap((section) =>
    daily[section].flatMap((item, index) =>
      sensitiveKinds(item.text).map((kind) => ({ path: `${section}.${index}.text`, kind })),
    ),
  );
}

export function describeSensitive(issues: SensitiveIssue[]): string[] {
  return issues.map(
    (issue) => `${issue.path}: looks like ${LABELS[issue.kind]}; remove it before sending`,
  );
}
