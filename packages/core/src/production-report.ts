import type { Language } from './config';
import { formatDate, t } from './i18n';
import { type Block, type Message, toPlainText } from './message';

export type ReportItemKind = 'new' | 'fixed' | 'removed';

export type ReportLink = { label: string; url: string };

export type ReportItem = {
  kind: ReportItemKind;
  environment?: ReportEnvironment;
  title: string;
  liveSince: string;
  links: ReportLink[];
  summary?: string;
  line?: string;
};

export type ReportEnvironment = 'staging' | 'production';
export type ReportEnvironments = 'production' | 'staging' | 'both';
export type ReportFrequency = 'daily' | 'weekly';

export type ReportBranches = { environment: ReportEnvironment; branches: string[] };

export const branchNames = (text: string): string[] => [
  ...new Set(text.split(/[,\s]+/).filter(Boolean)),
];

export function reportBranches(report: {
  environments: ReportEnvironments;
  productionBranch: string;
  stagingBranch: string | null;
}): ReportBranches[] {
  const out: ReportBranches[] = [];
  if (report.environments !== 'production' && report.stagingBranch)
    out.push({ environment: 'staging', branches: [report.stagingBranch] });
  if (report.environments !== 'staging')
    out.push({ environment: 'production', branches: branchNames(report.productionBranch) });
  return out;
}

export const REPORT_MESSAGE_BUDGET = 2800;

const escapedLength = (blocks: Block[]): number =>
  toPlainText(blocks).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .length;

type Section = { environment: ReportEnvironment; removed: boolean; lines: string[] };

const ENVIRONMENTS: ReportEnvironment[] = ['production', 'staging'];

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

  const chunks: Message[] = [];
  const render = (sections: Section[]): Block[] => [
    { type: 'heading', text: chunks.length === 0 ? first : continued },
    ...sections.flatMap((s, i): Block[] => {
      const starts = s.environment !== sections[i - 1]?.environment;
      return [
        ...(input.environments === 'both' && starts
          ? [
              ...(i > 0 ? [{ type: 'divider' } as const] : []),
              { type: 'heading', text: t(lang, `report.env.${s.environment}`) } as const,
            ]
          : []),
        ...(s.removed
          ? [{ type: 'heading', text: t(lang, 'report.section.removed') } as const]
          : []),
        { type: 'list', items: s.lines.map((line) => [line]) },
      ];
    }),
  ];

  let sections: Section[] = [];
  const flush = () => {
    if (sections.length === 0) return;
    const blocks = render(sections);
    chunks.push({ fallbackText: toPlainText(blocks), blocks });
    sections = [];
  };

  for (const environment of ENVIRONMENTS) {
    for (const removed of [false, true]) {
      const lines = input.items
        .filter((item) => (item.environment ?? 'production') === environment)
        .filter((item) => (item.kind === 'removed') === removed)
        .filter((item, i, all) => !item.line || all.findIndex((o) => o.line === item.line) === i)
        .map((item) => item.line ?? item.title);
      for (const line of lines) {
        const own = { environment, removed, lines: [line] };
        const last = sections.at(-1);
        const next =
          last?.environment === environment && last.removed === removed
            ? [...sections.slice(0, -1), { ...last, lines: [...last.lines, line] }]
            : [...sections, own];
        if (escapedLength(render(next)) <= REPORT_MESSAGE_BUDGET) {
          sections = next;
        } else {
          flush();
          sections = [own];
        }
      }
    }
  }
  flush();
  return chunks;
}
