import type { Language } from './config';
import { formatDate, t } from './i18n';
import { type Block, type Inline, type Message, toPlainText } from './message';

export type ReportItemKind = 'new' | 'fixed' | 'removed';

export type ReportLink = { label: string; url: string };

export type ReportItem = {
  kind: ReportItemKind;
  environment?: ReportEnvironment;
  title: string;
  liveSince: string;
  links: ReportLink[];
  summary?: string;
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

const escapedLength = (blocks: Block[]): number =>
  toPlainText(blocks).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .length;

const KINDS: ReportItemKind[] = ['new', 'fixed', 'removed'];

const linkInlines = (links: ReportLink[]): Inline[] =>
  links.flatMap((l, i): Inline[] => [
    ...(i > 0 ? [' · '] : []),
    { link: { text: l.label, url: l.url } },
  ]);

const lineText = (item: ReportItem): string =>
  item.summary && item.kind !== 'removed' ? `${item.title} — ${item.summary}` : item.title;

function line(item: ReportItem): Inline[] {
  const text = lineText(item);
  if (item.links.length === 0) return [text];
  return [`${text} (`, ...linkInlines(item.links), ')'];
}

type Section = {
  environment: ReportEnvironment;
  kind: ReportItemKind;
  lines: Inline[][];
};

const ENVIRONMENTS: ReportEnvironment[] = ['staging', 'production'];

export function buildProductionReport(input: {
  lang: Language;
  team: string;
  from: string;
  to: string;
  items: ReportItem[];
  environments: ReportEnvironments;
}): Message[] {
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
    escapedLength(render(heading, sections)) <= REPORT_MESSAGE_BUDGET;

  const fitted = (heading: string, base: Omit<Section, 'lines'>, item: ReportItem): Inline[] => {
    const alone = (l: Inline[]): Section[] => [{ ...base, lines: [l] }];
    if (fits(heading, alone(line(item)))) return line(item);
    const text = lineText(item);
    const over = escapedLength(render(heading, alone([text]))) - REPORT_MESSAGE_BUDGET;
    return over > 0 ? [`${text.slice(0, Math.max(0, text.length - over - 1))}…`] : [text];
  };

  const chunks: Message[] = [];
  let sections: Section[] = [];
  const flush = () => {
    if (sections.length === 0) return;
    const blocks = render(chunks.length === 0 ? first : continued, sections);
    chunks.push({ fallbackText: toPlainText(blocks), blocks });
    sections = [];
  };

  for (const environment of ENVIRONMENTS) {
    for (const kind of KINDS) {
      input.items.forEach((item) => {
        if (item.kind !== kind || (item.environment ?? 'production') !== environment) return;
        const heading = chunks.length === 0 ? first : continued;
        const add = (): Section[] => {
          const last = sections[sections.length - 1];
          if (last?.kind === kind && last.environment === environment) {
            return [...sections.slice(0, -1), { ...last, lines: [...last.lines, line(item)] }];
          }
          return [...sections, { environment, kind, lines: [line(item)] }];
        };
        const next = add();
        if (!fits(heading, next)) {
          flush();
          const own = chunks.length === 0 ? first : continued;
          sections = [
            {
              environment,
              kind,
              lines: [fitted(own, { environment, kind }, item)],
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
