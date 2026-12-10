import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { applyLang } from '../i18n';
import { GoogleChatSpaceLink, spaceLinkTarget } from './GoogleChatSpaceLink';

describe('spaceLinkTarget', () => {
  test('no code means none', () => {
    expect(spaceLinkTarget([{ id: 1 }], '')).toEqual({ kind: 'none' });
  });

  test('one installation redirects with the encoded code', () => {
    expect(spaceLinkTarget([{ id: 7 }], 'AB C&1')).toEqual({
      kind: 'redirect',
      to: '/orgs/7/settings?link_code=AB%20C%261',
    });
  });

  test('several installations pick', () => {
    expect(spaceLinkTarget([{ id: 1 }, { id: 2 }], 'ABC12345')).toEqual({ kind: 'pick' });
  });

  test('no installations means none', () => {
    expect(spaceLinkTarget([], 'ABC12345')).toEqual({ kind: 'none' });
  });
});

describe('GoogleChatSpaceLink', () => {
  const installations = [
    { id: 1, owner: 'acme' },
    { id: 2, owner: 'globex' },
  ];

  test('lists each organization with the code in its link', () => {
    applyLang('en');
    const html = renderToStaticMarkup(
      <GoogleChatSpaceLink code="ABC12345" installations={installations} />,
    );
    expect(html).toContain('Which organization should this Google Chat space join?');
    expect(html).toContain('href="/orgs/1/settings?link_code=ABC12345"');
    expect(html).toContain('href="/orgs/2/settings?link_code=ABC12345"');
    expect(html).toContain('acme');
    expect(html).toContain('globex');
  });

  test('shows the install screen without installations', () => {
    applyLang('en');
    expect(
      renderToStaticMarkup(<GoogleChatSpaceLink code="ABC12345" installations={[]} />),
    ).toContain('Install Standcast on your organization');
  });

  test('says the link is incomplete without a code', () => {
    applyLang('en');
    expect(
      renderToStaticMarkup(<GoogleChatSpaceLink code="" installations={installations} />),
    ).toContain('This link is incomplete');
  });
});
