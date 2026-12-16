import { describe, expect, test } from 'bun:test';
import { type Block, type Inline, toPlainText } from '../src/message';
import {
  buildProductionReport,
  REPORT_MESSAGE_BUDGET,
  type ReportItem,
  type ReportItemKind,
  reportBranches,
} from '../src/production-report';

const lines = (chunks: { blocks: Block[] }[]): Inline[][] =>
  chunks.flatMap((c) => c.blocks.flatMap((b) => (b.type === 'list' ? b.items : [])));

const titles = (chunks: { blocks: Block[] }[]): string[] =>
  lines(chunks).map((l) => String(l[0]).replace(/ \($/, ''));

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
    const text = toPlainText(chunk?.blocks ?? []);
    expect(text).toContain('Em produção · Pagamentos · 17/11/2026 a 21/11/2026');
    expect(text.indexOf('Novidades')).toBeLessThan(text.indexOf('Correções'));
    expect(text.indexOf('Correções')).toBeLessThan(text.indexOf('Retirado do ar'));
    expect(text).toContain('api#412');
    expect(text.match(/api#412/g)).toHaveLength(3);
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
    const text = toPlainText(chunk?.blocks ?? []);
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
      expect(c.fallbackText.length).toBeLessThanOrEqual(REPORT_MESSAGE_BUDGET);
    expect(titles(chunks).sort()).toEqual(items.map((i) => i.title).sort());
    expect(toPlainText(chunks[1]?.blocks ?? [])).toContain('(continued)');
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
    const base = report([item('new', 'x')])[0]?.fallbackText.length ?? 0;
    const exact = item('new', 'x'.repeat(1 + REPORT_MESSAGE_BUDGET - base));
    const [whole] = report([exact]);
    expect(whole?.fallbackText.length).toBe(REPORT_MESSAGE_BUDGET);
    expect(whole?.fallbackText).toContain('api#412');

    const over = { ...exact, title: `${exact.title}${'x'.repeat(50)}` };
    const chunks = report([item('fixed', 'Before'), over, item('fixed', 'After')]);
    for (const c of chunks)
      expect(c.fallbackText.length).toBeLessThanOrEqual(REPORT_MESSAGE_BUDGET);
    const cut = chunks.find((c) => c.fallbackText.includes('x…'))?.fallbackText ?? '';
    expect(cut).not.toContain('api#412');
    expect(cut).toContain('x…');
    expect(titles(chunks)).toEqual([expect.stringMatching(/^x+…$/), 'Before', 'After']);
  });
});

describe('item lines', () => {
  const build = (item: ReportItem) =>
    toPlainText(
      buildProductionReport({
        lang: 'en',
        team: 'T',
        from: '2026-11-17',
        to: '2026-11-17',
        environments: 'production',
        items: [item],
      })[0]?.blocks ?? [],
    );
  const base = {
    kind: 'new' as const,
    title: 'Export to CSV',
    liveSince: '2026-11-18T13:00:00Z',
    links: [{ label: 'api#1', url: 'https://github.com/acme/api/pull/1' }],
  };

  test('a described item renders as title, em dash, summary, then its links', () => {
    expect(
      build({ ...base, summary: 'Managers can download the board as a spreadsheet.' }),
    ).toContain('Export to CSV — Managers can download the board as a spreadsheet. (api#1');
  });

  test('a removed item or an item without a summary renders as title and links only', () => {
    expect(build(base)).toContain('Export to CSV (api#1');
    const removed = build({ ...base, kind: 'removed', summary: 'Ignored.' });
    expect(removed).toContain('Export to CSV (api#1');
    expect(removed).not.toContain('Ignored.');
  });

  test('a stored item with old detail fields and no summary still renders as title and links', () => {
    const old = { ...base, whatChanges: 'detail' } as ReportItem;
    expect(build(old)).toContain('Export to CSV (api#1');
    expect(build(old)).not.toContain('detail');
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
    const text = toPlainText(chunk?.blocks ?? []);
    expect(text).toContain('Homologação e produção · Pagamentos · 17/11/2026 a 21/11/2026');
    expect(text.indexOf('Em homologação')).toBeLessThan(text.indexOf('Recibo'));
    expect(text.indexOf('Recibo')).toBeLessThan(text.indexOf('Em produção'));
    expect(text.indexOf('Em produção')).toBeLessThan(text.indexOf('Pix'));
    expect(chunk?.blocks.some((b) => b.type === 'divider')).toBe(true);
  });

  test('a block with no items is left out and a single environment has no block heading', () => {
    const [onlyProd] = build([{ ...item('new', 'Pix'), environment: 'production' }], 'both');
    const prodText = toPlainText(onlyProd?.blocks ?? []);
    expect(prodText).not.toContain('Em homologação');
    expect(onlyProd?.blocks.some((b) => b.type === 'divider')).toBe(false);

    const [staging] = build([{ ...item('new', 'Pix'), environment: 'staging' }], 'staging');
    const text = toPlainText(staging?.blocks ?? []);
    expect(text.startsWith('Em homologação ·')).toBe(true);
    expect(text.split('Em homologação').length - 1).toBe(1);
  });

  test('an item without environment renders as production', () => {
    const [chunk] = build([item('new', 'Old')], 'both');
    const text = toPlainText(chunk?.blocks ?? []);
    expect(text.indexOf('Em produção')).toBeLessThan(text.indexOf('Old'));
  });

  test('a one-day window shows the date once', () => {
    const [chunk] = build([item('new', 'A')], 'production', {
      lang: 'en',
      team: 'T',
      from: '2026-11-21',
      to: '2026-11-21',
    });
    expect(toPlainText(chunk?.blocks ?? []).split('\n')[0]).toBe(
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
      expect(c.fallbackText.length).toBeLessThanOrEqual(REPORT_MESSAGE_BUDGET);
    const second = toPlainText(chunks[1]?.blocks ?? []);
    expect(second).toContain('(continued)');
    expect(second).toContain('In staging');
    expect(titles(chunks).sort()).toEqual(items.map((i) => i.title).sort());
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
