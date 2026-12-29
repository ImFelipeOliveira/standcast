import { beforeEach, describe, expect, test } from 'bun:test';
import type { ReportSettings } from '@standcast/orchestrator';
import { QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { createQueryClient, reportSettingsQuery } from '../../api/queries';
import { applyLang } from '../../i18n';
import { failureReason } from './labels';
import {
  ChannelWarning,
  llmBody,
  ReportsTab,
  submitTeamReport,
  teamReportBody,
  teamReportProblem,
} from './ReportsTab';
import { tabsFor } from './SettingsTabs';

const report = {
  enabled: true,
  channel: '#sales',
  weekday: 'fri',
  time: '17:00',
  productionBranch: 'main',
  frequency: 'weekly',
  environments: 'production',
  stagingBranch: null,
} as const;

const admin: ReportSettings = {
  llm: {
    manage: true,
    settings: { provider: 'deepseek', model: 'deepseek-chat', keyLast4: '4321', rejected: true },
  },
  teams: [
    { team: 'backend', provider: 'slack', editable: true, report },
    { team: 'mobile', provider: 'google-chat', editable: false, report: null },
  ],
  orphans: ['old-team'],
};

const manager: ReportSettings = {
  llm: { manage: false },
  teams: [
    { team: 'backend', provider: 'slack', editable: true, report: null },
    { team: 'mobile', provider: 'google-chat', editable: false, report },
  ],
  orphans: [],
};

function render(data: ReportSettings): string {
  const queryClient = createQueryClient();
  queryClient.setQueryData(reportSettingsQuery(11).queryKey, data);
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <ReportsTab installationId={11} />
    </QueryClientProvider>,
  );
}

beforeEach(() => applyLang('en'));

describe('reports tab', () => {
  test('admin sees the DeepSeek card, the masked key hint and never the key', () => {
    const html = render(admin);
    expect(html).toContain('DeepSeek');
    expect(html).toContain('••••4321');
    expect(html).toContain('Key rejected by DeepSeek. Reports are not sent until you replace it.');
    expect(html).toContain('are sent to DeepSeek to write each item.');
    expect(html).not.toContain('Without a DeepSeek key');
    expect(html).toContain('old-team');
    expect(html).not.toContain('value="••');
  });

  test('without a saved key the DeepSeek card warns that reports are not sent', () => {
    const html = render({ ...admin, llm: { manage: true, settings: null } });
    expect(html).toContain('Without a DeepSeek key, reports are not sent.');
    expect(html).not.toContain('Key rejected');
  });

  test('a report_llm_unavailable failure has its own reason', () => {
    const reason = failureReason(
      (key) => (key === 'setup.failure.report_llm_unavailable' ? 'mapped' : 'other'),
      'report_llm_unavailable',
    );
    expect(reason.text).toBe('mapped');
  });

  test('a report_llm_failed failure has its own reason and keeps the error code and the pull request as detail', () => {
    const reason = failureReason(
      (key) => (key === 'setup.failure.report_llm_failed' ? 'mapped' : 'other'),
      'report_llm_failed: timeout api#12',
    );
    expect(reason).toEqual({ code: 'report_llm_failed', text: 'mapped', detail: 'timeout api#12' });
  });

  test('a report_item_skipped failure has its own reason and keeps the error code and the pull request as detail', () => {
    const reason = failureReason(
      (key) => (key === 'setup.failure.report_item_skipped' ? 'mapped' : 'other'),
      'report_item_skipped: bad_response api#2',
    );
    expect(reason).toEqual({
      code: 'report_item_skipped',
      text: 'mapped',
      detail: 'bad_response api#2',
    });
  });

  test('removing the key, a team report or an orphan report opens a confirmation first', () => {
    const html = render(admin);
    expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(3);
  });

  test('a manager sees only the editable team form and no DeepSeek card', () => {
    const html = render(manager);
    expect(html).not.toContain('DeepSeek');
    expect(html).toContain('backend');
    expect(html).toContain('every Friday at 17:00, channel #sales');
    expect(html.match(/type="time"/g)).toHaveLength(1);
  });

  test('the read-only summary says every workday for a daily report and the day for a weekly one', () => {
    const readonly = (frequency: 'daily' | 'weekly') =>
      render({
        llm: { manage: false },
        teams: [
          {
            team: 'mobile',
            provider: 'google-chat',
            editable: false,
            report: { ...report, frequency },
          },
        ],
        orphans: [],
      });
    const daily = readonly('daily');
    expect(daily).toContain('every workday at 17:00, channel #sales');
    expect(daily).not.toContain('Friday');
    expect(readonly('weekly')).toContain('every Friday at 17:00');
  });

  test('every input has a visible label', () => {
    const html = render(admin);
    const ids = [...html.matchAll(/<(?:input|button)[^>]* id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThanOrEqual(7);
    for (const id of ids as string[]) expect(html).toContain(`for="${id}"`);
  });

  test('builds the exact bodies to post', () => {
    expect(teamReportBody({ ...report, channel: ' #sales ' })).toEqual(report);
    expect(llmBody('deepseek-chat', '')).toEqual({ provider: 'deepseek', model: 'deepseek-chat' });
    expect(llmBody('deepseek-chat', ' sk-1 ')).toEqual({
      provider: 'deepseek',
      model: 'deepseek-chat',
      apiKey: 'sk-1',
    });
  });

  test('teamReportBody trims the staging branch and clears it for production only', () => {
    const form = { ...report };
    expect(
      teamReportBody({ ...form, environments: 'both', stagingBranch: ' homolog ' }).stagingBranch,
    ).toBe('homolog');
    expect(
      teamReportBody({ ...form, environments: 'production', stagingBranch: 'homolog' })
        .stagingBranch,
    ).toBeNull();
    expect(
      teamReportBody({ ...form, environments: 'staging', stagingBranch: '  ' }).stagingBranch,
    ).toBeNull();
  });

  test('teamReportBody sends the production branches separated by a comma and a space', () => {
    for (const productionBranch of ['main,master', ' main , master, ', 'main master']) {
      expect(teamReportBody({ ...report, productionBranch }).productionBranch).toBe('main, master');
    }
  });

  test('a saved branch name with a comma is kept when another setting or branch changes', async () => {
    const saved = { ...report, productionBranch: 'release,stable' };
    const sent: string[] = [];
    const save = async (body: Parameters<typeof teamReportBody>[0]) => {
      sent.push(body.productionBranch);
      return { report: body, channel: 'ok' as const };
    };
    const both = { ...saved, environments: 'both', stagingBranch: 'release' } as const;
    await submitTeamReport({ ...saved, time: '18:00' }, save, saved.productionBranch);
    await submitTeamReport(both, save, saved.productionBranch);
    const added = { ...saved, productionBranch: 'release,stable, main,master ' };
    await submitTeamReport(added, save, saved.productionBranch);
    expect(sent).toEqual(['release,stable', 'release,stable', 'release,stable, main, master']);
  });

  test('both with the same trimmed staging and production branch is caught before saving', () => {
    const both = { ...report, environments: 'both' } as const;
    expect(teamReportProblem({ ...both, stagingBranch: ' main ' })).toBe(
      'report.team.stagingBranchSame',
    );
    expect(teamReportProblem({ ...both, stagingBranch: 'homolog' })).toBeNull();
    expect(
      teamReportProblem({ ...both, environments: 'staging', stagingBranch: 'main' }),
    ).toBeNull();
    expect(teamReportProblem({ ...both, stagingBranch: null })).toBeNull();
  });

  test('with both, the staging branch cannot be any of the production branches', () => {
    const both = { ...report, environments: 'both', productionBranch: 'main, master' } as const;
    expect(teamReportProblem({ ...both, stagingBranch: 'master' })).toBe(
      'report.team.stagingBranchSame',
    );
    expect(teamReportProblem({ ...both, stagingBranch: 'homolog' })).toBeNull();
  });

  test('an empty production branch is caught before saving in every environment, also staging only', () => {
    for (const environments of ['production', 'staging', 'both'] as const) {
      for (const productionBranch of [' ', ' , ']) {
        expect(
          teamReportProblem({
            ...report,
            environments,
            stagingBranch: 'homolog',
            productionBranch,
          }),
        ).toBe('report.team.branchRequired');
      }
    }
  });

  test('the production branch field is described by a hint that shows several names', () => {
    const html = render(admin);
    const hint = /<p id="([^"]+)"[^>]*>E\.g\. main, master\./.exec(html)?.[1];
    expect(hint).toBeDefined();
    expect(html).toContain(`aria-describedby="${hint}"`);
  });

  test('submitting both environments with equal branches saves nothing, a different staging branch saves', async () => {
    const saved: unknown[] = [];
    const save = async (body: unknown) => {
      saved.push(body);
      return { report, channel: 'ok' as const };
    };
    const both = { ...report, environments: 'both', stagingBranch: 'main' } as const;
    expect(await submitTeamReport(both, save)).toEqual({
      problem: 'report.team.stagingBranchSame',
    });
    expect(saved).toEqual([]);
    const fixed = { ...both, stagingBranch: ' homolog ' };
    expect(await submitTeamReport(fixed, save)).toEqual({ saved: { report, channel: 'ok' } });
    expect(saved).toEqual([{ ...both, stagingBranch: 'homolog' }]);
  });

  test('a staging-only report with a cleared production branch is not sent, and saves once it is filled', async () => {
    const saved: unknown[] = [];
    const save = async (body: unknown) => {
      saved.push(body);
      return { report, channel: 'ok' as const };
    };
    const staging = { ...report, environments: 'staging', stagingBranch: 'homolog' } as const;
    expect(await submitTeamReport({ ...staging, productionBranch: '' }, save)).toEqual({
      problem: 'report.team.branchRequired',
    });
    expect(saved).toEqual([]);
    await submitTeamReport({ ...staging, productionBranch: ' main ' }, save);
    expect(saved).toEqual([staging]);
  });

  test('the weekday shows only for weekly and the staging branch only when staging is included and the production branch always', () => {
    const forTeam = (patch: Partial<typeof report> | Record<string, string>) =>
      render({
        llm: { manage: false },
        teams: [
          {
            team: 'backend',
            provider: 'slack',
            editable: true,
            report: { ...report, ...patch } as typeof report,
          },
        ],
        orphans: [],
      });
    const daily = forTeam({ frequency: 'daily', environments: 'production' });
    expect(daily).not.toContain('Day of the week');
    expect(daily).not.toContain('Staging branch');
    expect(daily).toContain('Production branch');
    const staging = forTeam({ frequency: 'weekly', environments: 'staging' });
    expect(staging).toContain('Day of the week');
    expect(staging).toContain('Staging branch');
    expect(staging).toContain('Production branch');
  });

  test('renders the not_member warning with the team channel copy', () => {
    const html = renderToStaticMarkup(
      <ChannelWarning team="backend" provider="slack" channel="#sales" result="not_member" />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('/invite @Standcast');
  });

  test('non-admins get General and Reports only', () => {
    expect(tabsFor(false).map((tab) => tab.tab)).toEqual(['general', 'reports']);
    expect(tabsFor(true)).toHaveLength(5);
  });
});
