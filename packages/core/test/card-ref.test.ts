import { expect, test } from 'bun:test';
import { parseCardUrl } from '../src/card-ref';

const ENG_42 = {
  provider: 'jira',
  workspace: 'acme.atlassian.net',
  identifier: 'ENG-42',
  url: 'https://acme.atlassian.net/browse/ENG-42',
};

test('every Jira Cloud form of an issue parses to its browse URL', () => {
  for (const url of [
    'https://acme.atlassian.net/browse/ENG-42',
    'https://Acme.atlassian.net/browse/eng-42/?focusedCommentId=10',
    'https://acme.atlassian.net/jira/software/c/projects/ENG/issues/ENG-42',
    'https://acme.atlassian.net/jira/servicedesk/projects/ENG/queues/custom/1/ENG-42',
    'https://acme.atlassian.net/jira/software/projects/ENG/boards/3?selectedIssue=ENG-42',
  ]) {
    expect(parseCardUrl(url)).toEqual(ENG_42 as never);
  }
});

test('other hosts and pages without an issue are not cards', () => {
  for (const url of [
    'http://acme.atlassian.net/browse/ENG-42',
    'https://acme.atlassian.net.evil.com/browse/ENG-42',
    'https://jira.acme.com/browse/ENG-42',
    'https://acme.atlassian.net/jira/software/projects/ENG/boards/3',
    'https://acme.atlassian.net/browse/ENG',
  ]) {
    expect(parseCardUrl(url)).toBeNull();
  }
});

test('Linear issue URLs keep their workspace and URL', () => {
  expect(parseCardUrl(' https://linear.app/acme/issue/eng-12/fix-login ')).toEqual({
    provider: 'linear',
    workspace: 'acme',
    identifier: 'ENG-12',
    url: 'https://linear.app/acme/issue/eng-12/fix-login',
  });
});
