import { describe, expect, test } from 'bun:test';
import { toPlainText } from '../src/message';
import {
  buildProductionReport,
  buildProductionReportItem,
  REPORT_MESSAGE_BUDGET,
  type ReportItem,
  type ReportItemKind,
  reportBranches,
} from '../src/production-report';

describe('buildProductionReport', () => {
  const item = (kind: ReportItemKind, title: string): ReportItem => ({
    kind,
    title,
    liveSince: '2026-11-18T13:00:00Z',
    links: [{ label: 'api#412', url: 'https://github.com/acme/api/pull/412' }],
  });

  test('pt-BR report lists New, then Fixed, then Removed with links and no author', () => {
    const [chunk] = buildProductionReport({
      lang: 'pt-BR',
      team: 'Pagamentos',
      from: '2026-11-17',
      to: '2026-11-21',
      environments: 'production',
      items: [
        item('fixed', 'Recibo duplicado'),
        item('new', 'Pix agendado'),
        item('removed', 'Boleto'),
      ],
    });
    const text = toPlainText(chunk?.message.blocks ?? []);
    expect(text).toContain('Em produção · Pagamentos · 17/11/2026 a 21/11/2026');
    expect(text.indexOf('Novidades')).toBeLessThan(text.indexOf('Correções'));
    expect(text.indexOf('Correções')).toBeLessThan(text.indexOf('Retirado do ar'));
    expect(text).toContain('api#412');
    expect(chunk?.items).toEqual([1, 0, 2]);
  });

  test('omits a section with no items', () => {
    const [chunk] = buildProductionReport({
      lang: 'en',
      team: 'T',
      from: '2026-11-17',
      to: '2026-11-21',
      environments: 'production',
      items: [item('new', 'A')],
    });
    const text = toPlainText(chunk?.message.blocks ?? []);
    expect(text).not.toContain('Fixed');
    expect(text).not.toContain('Removed');
  });

  test('splits into messages under the budget and keeps every item exactly once', () => {
    const items = Array.from({ length: 120 }, (_, i) =>
      item(i % 2 ? 'fixed' : 'new', `Item ${i} ${'x'.repeat(40)}`),
    );
    const chunks = buildProductionReport({
      lang: 'en',
      team: 'T',
      from: '2026-11-17',
      to: '2026-11-21',
      environments: 'production',
      items,
    });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks)
      expect(c.message.fallbackText.length).toBeLessThanOrEqual(REPORT_MESSAGE_BUDGET);
    expect(chunks.flatMap((c) => c.items).sort((a, b) => a - b)).toEqual(items.map((_, i) => i));
    expect(toPlainText(chunks[1]?.message.blocks ?? [])).toContain('(continued)');
  });

  const report = (items: ReportItem[]) =>
    buildProductionReport({
      lang: 'en',
      team: 'T',
      from: '2026-11-17',
      to: '2026-11-21',
      items,
      environments: 'production',
    });

  test('no items is no message', () => {
    expect(report([])).toEqual([]);
  });

  test('an item that fills the budget exactly is sent whole; a longer one drops its links and cuts its title', () => {
    const base = report([item('new', 'x')])[0]?.message.fallbackText.length ?? 0;
    const exact = item('new', 'x'.repeat(1 + REPORT_MESSAGE_BUDGET - base));
    const [whole] = report([exact]);
    expect(whole?.message.fallbackText.length).toBe(REPORT_MESSAGE_BUDGET);
    expect(whole?.message.fallbackText).toContain('api#412');

    const over = { ...exact, title: `${exact.title}${'x'.repeat(50)}` };
    const chunks = report([item('fixed', 'Before'), over, item('fixed', 'After')]);
    for (const c of chunks)
      expect(c.message.fallbackText.length).toBeLessThanOrEqual(REPORT_MESSAGE_BUDGET);
    const cut = chunks.find((c) => c.items.includes(1))?.message.fallbackText ?? '';
    expect(cut).not.toContain('api#412');
    expect(cut).toContain('x…');
    expect(chunks.flatMap((c) => c.items).sort()).toEqual([0, 1, 2]);
  });
});

describe('buildProductionReport environments', () => {
  const item = (kind: ReportItemKind, title: string): ReportItem => ({
    kind,
    title,
    liveSince: '2026-11-18T13:00:00Z',
    links: [],
  });
  const build = (
    items: ReportItem[],
    environments: 'production' | 'staging' | 'both',
    over: { lang?: 'en' | 'pt-BR'; from?: string; to?: string; team?: string } = {},
  ) =>
    buildProductionReport({
      lang: over.lang ?? 'pt-BR',
      team: over.team ?? 'Pagamentos',
      from: over.from ?? '2026-11-17',
      to: over.to ?? '2026-11-21',
      items,
      environments,
    });

  test('both lists staging first under its own heading, a divider, then production', () => {
    const [chunk] = build(
      [
        { ...item('new', 'Pix'), environment: 'production' },
        { ...item('fixed', 'Recibo'), environment: 'staging' },
      ],
      'both',
    );
    const text = toPlainText(chunk?.message.blocks ?? []);
    expect(text).toContain('Homologação e produção · Pagamentos · 17/11/2026 a 21/11/2026');
    expect(text.indexOf('Em homologação')).toBeLessThan(text.indexOf('Recibo'));
    expect(text.indexOf('Recibo')).toBeLessThan(text.indexOf('Em produção'));
    expect(text.indexOf('Em produção')).toBeLessThan(text.indexOf('Pix'));
    expect(chunk?.message.blocks.some((b) => b.type === 'divider')).toBe(true);
    expect(chunk?.items).toEqual([1, 0]);
  });

  test('a block with no items is left out and a single environment has no block heading', () => {
    const [onlyProd] = build([{ ...item('new', 'Pix'), environment: 'production' }], 'both');
    const prodText = toPlainText(onlyProd?.message.blocks ?? []);
    expect(prodText).not.toContain('Em homologação');
    expect(onlyProd?.message.blocks.some((b) => b.type === 'divider')).toBe(false);

    const [staging] = build([{ ...item('new', 'Pix'), environment: 'staging' }], 'staging');
    const text = toPlainText(staging?.message.blocks ?? []);
    expect(text.startsWith('Em homologação ·')).toBe(true);
    expect(text.split('Em homologação').length - 1).toBe(1);
  });

  test('an item without environment renders as production', () => {
    const [chunk] = build([item('new', 'Old')], 'both');
    const text = toPlainText(chunk?.message.blocks ?? []);
    expect(text.indexOf('Em produção')).toBeLessThan(text.indexOf('Old'));
  });

  test('a one-day window shows the date once', () => {
    const [chunk] = build([item('new', 'A')], 'production', {
      lang: 'en',
      team: 'T',
      from: '2026-11-21',
      to: '2026-11-21',
    });
    expect(toPlainText(chunk?.message.blocks ?? []).split('\n')[0]).toBe(
      'Live in production · T · 2026-11-21',
    );
  });

  test('a continued message repeats the environment heading and keeps every item once', () => {
    const items: ReportItem[] = [
      ...Array.from({ length: 120 }, (_, i) => ({
        ...item('new', `Item ${i} ${'x'.repeat(40)}`),
        environment: 'staging' as const,
      })),
      { ...item('new', 'P1'), environment: 'production' },
      { ...item('fixed', 'P2'), environment: 'production' },
    ];
    const chunks = build(items, 'both', { lang: 'en', team: 'T' });
    for (const c of chunks)
      expect(c.message.fallbackText.length).toBeLessThanOrEqual(REPORT_MESSAGE_BUDGET);
    const second = toPlainText(chunks[1]?.message.blocks ?? []);
    expect(second).toContain('(continued)');
    expect(second).toContain('In staging');
    expect(chunks.flatMap((c) => c.items).sort((a, b) => a - b)).toEqual(items.map((_, i) => i));
  });
});

describe('buildProductionReportItem', () => {
  test('a staging reply says In staging since', () => {
    const text = toPlainText(
      buildProductionReportItem({
        lang: 'pt-BR',
        timezone: 'UTC',
        item: {
          kind: 'new',
          environment: 'staging',
          title: 'Pix',
          liveSince: '2026-11-20T10:00:00Z',
          links: [],
        },
      }).blocks,
    );
    expect(text).toContain('Em homologação desde:');
  });

  test('fix reply shows only the fields present, live since in team time zone, and links', () => {
    const text = toPlainText(
      buildProductionReportItem({
        lang: 'pt-BR',
        timezone: 'America/Sao_Paulo',
        item: {
          kind: 'fixed',
          title: 'Recibo',
          liveSince: '2026-11-21T01:00:00Z',
          problem: 'Dois recibos',
          links: [
            { label: 'app#415', url: 'https://github.com/acme/app/pull/415' },
            { label: 'PAG-91', url: 'https://linear.app/acme/issue/PAG-91' },
          ],
        },
      }).blocks,
    );
    expect(text).toContain('Correção · Recibo');
    expect(text).toContain('Problema: Dois recibos');
    expect(text).not.toContain('Quem era afetado');
    expect(text).toContain('Em produção desde: 20/11/2026');
    expect(text).toContain('app#415');
  });

  test('removed reply says when it left production', () => {
    const text = toPlainText(
      buildProductionReportItem({
        lang: 'en',
        timezone: 'UTC',
        item: { kind: 'removed', title: 'Boleto', liveSince: '2026-11-20T10:00:00Z', links: [] },
      }).blocks,
    );
    expect(text).toContain('Removed · Boleto');
    expect(text).toContain('Removed since: 2026-11-20');
  });

  test('new item shows its ticket', () => {
    const text = toPlainText(
      buildProductionReportItem({
        lang: 'pt-BR',
        timezone: 'UTC',
        item: {
          kind: 'new',
          title: 'Pix',
          liveSince: '2026-11-20T10:00:00Z',
          ticket: 'PAG-1',
          links: [],
        },
      }).blocks,
    );
    expect(text).toContain('Chamado: PAG-1');
  });

  test('removed item ignores detail fields', () => {
    const text = toPlainText(
      buildProductionReportItem({
        lang: 'en',
        timezone: 'UTC',
        item: {
          kind: 'removed',
          title: 'Boleto',
          liveSince: '2026-11-20T10:00:00Z',
          problem: 'P',
          whatChanges: 'W',
          ticket: 'T-1',
          links: [],
        },
      }).blocks,
    );
    expect(text).not.toContain('Problem');
    expect(text).not.toContain('What changes');
    expect(text).not.toContain('Ticket');
  });
});

test('reportBranches lists staging first and only the configured environments', () => {
  const base = { productionBranch: 'main', stagingBranch: 'homolog' };
  expect(reportBranches({ ...base, environments: 'production' })).toEqual([
    { environment: 'production', branch: 'main' },
  ]);
  expect(reportBranches({ ...base, environments: 'staging' })).toEqual([
    { environment: 'staging', branch: 'homolog' },
  ]);
  expect(reportBranches({ ...base, environments: 'both' })).toEqual([
    { environment: 'staging', branch: 'homolog' },
    { environment: 'production', branch: 'main' },
  ]);
  expect(reportBranches({ ...base, stagingBranch: null, environments: 'both' })).toEqual([
    { environment: 'production', branch: 'main' },
  ]);
});
