import { localDate } from './calendar';
import type { Language } from './config';
import { formatDate, type MessageKey, t } from './i18n';
import { type Block, type Inline, type Message, toPlainText } from './message';

export type ReportItemKind = 'new' | 'fixed' | 'removed';

export type ReportLink = { label: string; url: string };

export type ReportItem = {
  kind: ReportItemKind;
  environment?: ReportEnvironment;
  title: string;
  liveSince: string;
  links: ReportLink[];
  whatChanges?: string;
  whoFor?: string;
  whereToFind?: string;
  problem?: string;
  whoWasAffected?: string;
  customerAction?: string;
  ticket?: string;
};

export type ReportEnvironment = 'staging' | 'production';
export type ReportEnvironments = 'production' | 'staging' | 'both';
export type ReportFrequency = 'daily' | 'weekly';

export function reportBranches(report: {
  environments: ReportEnvironments;
  productionBranch: string;
  stagingBranch: string | null;
}): { environment: ReportEnvironment; branch: string }[] {
  const out: { environment: ReportEnvironment; branch: string }[] = [];
  if (report.environments !== 'production' && report.stagingBranch)
    out.push({ environment: 'staging', branch: report.stagingBranch });
  if (report.environments !== 'staging')
    out.push({ environment: 'production', branch: report.productionBranch });
  return out;
}

export const REPORT_MESSAGE_BUDGET = 2800;

const KINDS: ReportItemKind[] = ['new', 'fixed', 'removed'];

const FIELDS = {
  new: ['whatChanges', 'whoFor', 'whereToFind', 'ticket'],
  fixed: ['problem', 'whoWasAffected', 'customerAction', 'ticket'],
  removed: [],
} as const satisfies Record<ReportItemKind, readonly (keyof ReportItem)[]>;

const linkInlines = (links: ReportLink[]): Inline[] =>
  links.flatMap((l, i): Inline[] => [
    ...(i > 0 ? [' · '] : []),
    { link: { text: l.label, url: l.url } },
  ]);

function line(item: ReportItem): Inline[] {
  if (item.links.length === 0) return [item.title];
  return [`${item.title} (`, ...linkInlines(item.links), ')'];
}

type Section = {
  environment: ReportEnvironment;
  kind: ReportItemKind;
  lines: Inline[][];
  indexes: number[];
};

const ENVIRONMENTS: ReportEnvironment[] = ['staging', 'production'];

export function buildProductionReport(input: {
  lang: Language;
  team: string;
  from: string;
  to: string;
  items: ReportItem[];
  environments: ReportEnvironments;
}): { message: Message; items: number[] }[] {
  const { lang, team } = input;
  const env = t(lang, `report.env.${input.environments}`);
  const first =
    input.from === input.to
      ? t(lang, 'report.titleDay', { env, team, date: formatDate(lang, input.from) })
      : t(lang, 'report.title', {
          env,
          team,
          from: formatDate(lang, input.from),
          to: formatDate(lang, input.to),
        });
  const continued = t(lang, 'report.titleContinued', { env, team });

  const render = (heading: string, sections: Section[]): Block[] => [
    { type: 'heading', text: heading },
    ...sections.flatMap((s, i): Block[] => {
      const starts = s.environment !== sections[i - 1]?.environment;
      return [
        ...(input.environments === 'both' && starts
          ? [
              ...(i > 0 ? [{ type: 'divider' } as const] : []),
              { type: 'heading', text: t(lang, `report.env.${s.environment}`) } as const,
            ]
          : []),
        { type: 'heading', text: t(lang, `report.section.${s.kind}`) },
        { type: 'list', items: s.lines },
      ];
    }),
  ];

  const fits = (heading: string, sections: Section[]): boolean =>
    toPlainText(render(heading, sections)).length <= REPORT_MESSAGE_BUDGET;

  // An item too long for a message of its own loses its links (its reply keeps them), then title text.
  const fitted = (heading: string, base: Omit<Section, 'lines'>, item: ReportItem): Inline[] => {
    const alone = (l: Inline[]): Section[] => [{ ...base, lines: [l] }];
    if (fits(heading, alone(line(item)))) return line(item);
    const over = toPlainText(render(heading, alone([item.title]))).length - REPORT_MESSAGE_BUDGET;
    return over > 0
      ? [`${item.title.slice(0, Math.max(0, item.title.length - over - 1))}…`]
      : [item.title];
  };

  const chunks: { message: Message; items: number[] }[] = [];
  let sections: Section[] = [];
  const flush = () => {
    if (sections.length === 0) return;
    const blocks = render(chunks.length === 0 ? first : continued, sections);
    chunks.push({
      message: { fallbackText: toPlainText(blocks), blocks },
      items: sections.flatMap((s) => s.indexes),
    });
    sections = [];
  };

  for (const environment of ENVIRONMENTS) {
    for (const kind of KINDS) {
      input.items.forEach((item, index) => {
        if (item.kind !== kind || (item.environment ?? 'production') !== environment) return;
        const heading = chunks.length === 0 ? first : continued;
        const add = (): Section[] => {
          const last = sections[sections.length - 1];
          if (last?.kind === kind && last.environment === environment) {
            return [
              ...sections.slice(0, -1),
              { ...last, lines: [...last.lines, line(item)], indexes: [...last.indexes, index] },
            ];
          }
          return [...sections, { environment, kind, lines: [line(item)], indexes: [index] }];
        };
        const next = add();
        if (!fits(heading, next)) {
          flush();
          const own = chunks.length === 0 ? first : continued;
          sections = [
            {
              environment,
              kind,
              lines: [fitted(own, { environment, kind, indexes: [] }, item)],
              indexes: [index],
            },
          ];
          return;
        }
        sections = next;
      });
    }
  }
  flush();
  return chunks;
}

export function buildProductionReportItem(input: {
  lang: Language;
  timezone: string;
  item: ReportItem;
}): Message {
  const { lang, item } = input;
  const label = (key: MessageKey) => t(lang, key);
  const blocks: Block[] = [
    { type: 'heading', text: `${label(`report.item.${item.kind}`)} · ${item.title}` },
  ];
  for (const field of FIELDS[item.kind]) {
    const value = item[field];
    if (value) {
      blocks.push({
        type: 'paragraph',
        content: [`${label(`report.field.${field}`)}: ${value}`],
      });
    }
  }
  const since =
    item.kind === 'removed'
      ? 'report.field.removedSince'
      : item.environment === 'staging'
        ? 'report.field.stagingSince'
        : 'report.field.liveSince';
  blocks.push({
    type: 'paragraph',
    content: [
      `${label(since)}: ${formatDate(lang, localDate(new Date(item.liveSince), input.timezone))}`,
    ],
  });
  if (item.links.length > 0) {
    blocks.push({
      type: 'paragraph',
      content: [`${label('report.field.links')}: `, ...linkInlines(item.links)],
    });
  }
  return { fallbackText: toPlainText(blocks), blocks };
}
