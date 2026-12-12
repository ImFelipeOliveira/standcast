import { expect, test } from 'bun:test';
import { refLabel } from './refLabel';

test('Jira URLs are labeled with their key', () => {
  expect(
    refLabel({
      kind: 'card',
      url: 'https://acme.atlassian.net/jira/software/projects/ENG/boards/3?selectedIssue=ENG-42',
    }),
  ).toBe('ENG-42');
});
