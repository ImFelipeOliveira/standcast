import { describe, expect, test } from 'bun:test';
import { type Block, toPlainText } from '../src/message';
import {
  branchNames,
  buildProductionReport,
  REPORT_MESSAGE_BUDGET,
  type ReportEnvironment,
  type ReportEnvironments,
  type ReportItem,
  reportBranches,
} from '../src/production-report';

const item = (title: string, over: Partial<ReportItem> = {}): ReportItem => ({
  kind: 'new',
  title,
  liveSince: '2026-11-18T13:00:00Z',
  links: [{ label: 'api#412', url: 'https://github.com/acme/api/pull/412' }],
  ...over,
});

const inside = (environment: ReportEnvironment, title: string, over: Partial<ReportItem> = {}) =>
  item(title, { environment, ...over });

const report = (
  items: ReportItem[],
  environments: ReportEnvironments = 'production',
  over: { lang?: 'en' | 'pt-BR'; from?: string; to?: string } = {},
) =>
  buildProductionReport({
    lang: 'en',
    team: 'Payments',
    from: '2026-11-17',
    to: '2026-11-17',
    items,
    environments,
    ...over,
  });

const texts = (chunks: { blocks: Block[] }[]): string[] => chunks.map((c) => toPlainText(c.blocks));

const lines = (chunks: { blocks: Block[] }[]): string[] =>
  chunks.flatMap((c) =>
    c.blocks.flatMap((b) => (b.type === 'list' ? b.items.map((i) => i.join('')) : [])),
  );

describe('buildProductionReport', () => {
  test('production comes first, each environment is one list, and removed items have their own heading', () => {
    const [text] = texts(
      report(
        [
          inside('staging', 'Transferência entre lojas'),
          inside('production', 'Exportar em CSV', { kind: 'removed' }),
          inside('production', 'Recibo com CNPJ da loja', { kind: 'fixed' }),
          inside('production', 'Pix agendado'),
        ],
        'both',
        { lang: 'pt-BR' },
      ),
    );
    expect(text).toBe(
      [
        'Produção e homologação · Payments · 17/11/2026',
        'Em produção',
        '- Recibo com CNPJ da loja',
        '- Pix agendado',
        'Retirado do ar',
        '- Exportar em CSV',
        '---',
        'Em homologação',
        '- Transferência entre lojas',
      ].join('\n'),
    );
  });

  test('items that share a line show it once, and an item without a line shows its title', () => {
    const line = 'Printing: warning when it fails, reprint of a single item';
    const chunks = report([
      item('Printing warning', { line }),
      item('Reprint one item', { line, kind: 'fixed' }),
      item('Export to CSV'),
    ]);
    expect(lines(chunks)).toEqual([line, 'Export to CSV']);
  });

  test('two changes with the same title and no line are both listed', () => {
    const other = { links: [{ label: 'api#413', url: 'https://github.com/acme/api/pull/413' }] };
    const chunks = report([item('Export to CSV'), item('Export to CSV', other)]);
    expect(lines(chunks)).toEqual(['Export to CSV', 'Export to CSV']);
  });

  test('a line has no summary and no links', () => {
    const [text] = texts(
      report([item('Export to CSV', { summary: 'Managers can download the board.' })]),
    );
    expect(text).toBe('Live in production · Payments · 2026-11-17\n- Export to CSV');
  });

  test('the title of a window with more than one day has the first and the last', () => {
    const [text] = texts(report([item('A')], 'production', { lang: 'pt-BR', to: '2026-11-19' }));
    expect(text).toStartWith('Em produção · Payments · 17/11/2026 a 19/11/2026\n');
  });

  test('an environment with no items is left out and a single one has no heading of its own', () => {
    expect(texts(report([inside('production', 'Pix')], 'both'))).toEqual([
      'Production and staging · Payments · 2026-11-17\nLive in production\n- Pix',
    ]);
    expect(texts(report([inside('staging', 'Pix')], 'staging'))).toEqual([
      'In staging · Payments · 2026-11-17\n- Pix',
    ]);
  });

  test('an item without environment renders as production', () => {
    const [text] = texts(report([item('Old'), inside('staging', 'New')], 'both'));
    expect(text).toContain('Live in production\n- Old\n');
  });

  test('no items is no message', () => {
    expect(report([])).toEqual([]);
  });

  test('a long report continues in more messages, each with its headings, and keeps every line once', () => {
    const items = [
      ...Array.from({ length: 120 }, (_, i) => inside('production', `Item ${i} ${'x'.repeat(40)}`)),
      inside('staging', 'S1'),
      inside('staging', 'S2', { kind: 'fixed' }),
    ];
    const chunks = report(items, 'both');
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks)
      expect(c.fallbackText.length).toBeLessThanOrEqual(REPORT_MESSAGE_BUDGET);
    expect(texts(chunks)[1]).toStartWith(
      'Production and staging · Payments (continued)\nLive in production\n- Item',
    );
    expect(lines(chunks)).toEqual(items.map((i) => i.title));
  });
});

test('the message budget counts characters the way chat sends them, escaped', () => {
  const chunks = report(Array.from({ length: 40 }, (_, i) => item(`${i} ${'<&>'.repeat(15)}`)));
  for (const { fallbackText } of chunks) {
    const sent = fallbackText.replace(
      /[<>&]/g,
      (c) => ({ '<': '&lt;', '>': '&gt;' })[c] ?? '&amp;',
    );
    expect(sent.length).toBeLessThanOrEqual(REPORT_MESSAGE_BUDGET);
  }
  expect(lines(chunks)).toHaveLength(40);
});

test('reportBranches lists staging first and only the configured environments', () => {
  const base = { productionBranch: 'main', stagingBranch: 'homolog' };
  expect(reportBranches({ ...base, environments: 'production' })).toEqual([
    { environment: 'production', branches: ['main'] },
  ]);
  expect(reportBranches({ ...base, environments: 'staging' })).toEqual([
    { environment: 'staging', branches: ['homolog'] },
  ]);
  expect(reportBranches({ ...base, environments: 'both' })).toEqual([
    { environment: 'staging', branches: ['homolog'] },
    { environment: 'production', branches: ['main'] },
  ]);
  expect(reportBranches({ ...base, stagingBranch: null, environments: 'both' })).toEqual([
    { environment: 'production', branches: ['main'] },
  ]);
});

test('reportBranches gives every production branch in one entry', () => {
  expect(
    reportBranches({
      productionBranch: 'main, master',
      stagingBranch: 'homolog',
      environments: 'both',
    }),
  ).toEqual([
    { environment: 'staging', branches: ['homolog'] },
    { environment: 'production', branches: ['main', 'master'] },
  ]);
});

test('branchNames splits on spaces, with or without a comma, without blanks or repeats', () => {
  expect(branchNames(' main, master  release/1 , main ')).toEqual(['main', 'master', 'release/1']);
  expect(branchNames(' , ')).toEqual([]);
});

test('branchNames keeps a comma inside a name, because only a space can never be part of one', () => {
  expect(branchNames('release,stable')).toEqual(['release,stable']);
});
