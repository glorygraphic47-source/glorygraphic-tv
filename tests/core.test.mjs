import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHANNELS,
  COUNTRIES,
  DEFAULT_WORKSPACE,
  buildContactLinks,
  isValidEmail,
  matchesMarkets,
  normalizePhone,
  sanitizeHttpUrl,
  scoreChannel,
  validateWorkspaceState,
} from '../src/data/catalog.ts';
import {
  checkChannelAccessibility,
  discoverWithBraveSearch,
} from '../api/_lib/pubHandlers.ts';

test('catalog exposes 18 countries and 11 documented channels', () => {
  assert.equal(COUNTRIES.length, 18);
  assert.equal(CHANNELS.length, 11);
  assert.ok(COUNTRIES.some((c) => c.code === 'BJ'));
  assert.ok(COUNTRIES.some((c) => c.code === 'FR'));
  assert.ok(COUNTRIES.some((c) => c.code === 'CA'));
});

test('normalizePhone enforces international format and Benin 01 10-digit numbering', () => {
  assert.equal(normalizePhone('+229 01 97 12 34 56'), '2290197123456');
  assert.equal(normalizePhone('002290197123456'), '2290197123456');
  assert.equal(normalizePhone('+229 97 12 34 56'), null);
  assert.equal(normalizePhone('0197123456'), null);
  assert.equal(normalizePhone('+33 6 12 34 56 78'), '33612345678');
  assert.equal(normalizePhone('+1 (514) 555-0199'), '15145550199');
});

test('isValidEmail and sanitizeHttpUrl reject unsafe schemes and credentials', () => {
  assert.equal(isValidEmail('contact@glorygraphic.bj'), true);
  assert.equal(isValidEmail('not-an-email'), false);
  assert.equal(isValidEmail('bad\r\nheader@example.com'), false);

  assert.equal(sanitizeHttpUrl('https://glorygraphic.example.com/work'), 'https://glorygraphic.example.com/work');
  assert.equal(sanitizeHttpUrl('http://example.com'), 'http://example.com/');
  assert.equal(sanitizeHttpUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeHttpUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeHttpUrl('https://user:secret@example.com'), null);
});

test('buildContactLinks generates WhatsApp and mailto links only from valid contact data', () => {
  const links = buildContactLinks(
    {
      brand: 'GLORY GRAPHIC',
      email: 'studio@glorygraphic.example',
      phone: '+229 01 97 00 11 22',
      home: 'BJ',
      portfolio: 'https://portfolio.example.com',
    },
    'Identité visuelle',
    'France, Canada'
  );

  assert.ok(links.whatsapp?.startsWith('https://wa.me/2290197001122?text='));
  assert.ok(links.email?.startsWith('mailto:studio@glorygraphic.example?subject='));

  const emptyLinks = buildContactLinks(DEFAULT_WORKSPACE.contact, '', 'France');
  assert.equal(emptyLinks.whatsapp, null);
  assert.equal(emptyLinks.email, null);
});

test('matchesMarkets and scoreChannel compute deterministic transparent scores', () => {
  const leboncoin = CHANNELS.find((ch) => ch.id === 'leboncoin');
  const fiverr = CHANNELS.find((ch) => ch.id === 'fiverr');
  assert.ok(leboncoin && fiverr);

  assert.equal(matchesMarkets(leboncoin, ['FR']), true);
  assert.equal(matchesMarkets(leboncoin, ['CA']), false);
  assert.equal(matchesMarkets(fiverr, ['CA']), true);

  const lbcScore = scoreChannel(leboncoin, 'graphisme', ['FR'], true);
  const fiverrDirect = scoreChannel(fiverr, 'graphisme', ['FR'], true);
  const fiverrAny = scoreChannel(fiverr, 'graphisme', ['FR'], false);

  assert.equal(lbcScore.total, 80);
  assert.equal(fiverrDirect.contact, 0);
  assert.equal(fiverrAny.contact, 10);
});

test('validateWorkspaceState accepts valid workspaces and rejects malformed inputs', () => {
  const valid = validateWorkspaceState({
    contact: {
      brand: 'GLORY GRAPHIC',
      email: 'bonjour@glory.example',
      phone: '+229 01 97 12 34 56',
      home: 'BJ',
      portfolio: 'https://glory.example',
    },
    markets: ['FR', 'BJ'],
    campaigns: [
      {
        id: 'camp-1',
        title: 'Création de logos',
        body: 'Pack identité visuelle complète à distance.',
        countries: ['FR', 'CA'],
        platforms: ['leboncoin', 'linkedin'],
        at: '2026-12-03T12:00:00.000Z',
      },
    ],
  });

  assert.equal(valid.contact.home, 'BJ');
  assert.equal(valid.campaigns.length, 1);

  assert.throws(() =>
    validateWorkspaceState({
      ...DEFAULT_WORKSPACE,
      contact: { ...DEFAULT_WORKSPACE.contact, portfolio: 'javascript:alert(1)' },
    })
  );

  assert.throws(() =>
    validateWorkspaceState({
      ...DEFAULT_WORKSPACE,
      contact: { ...DEFAULT_WORKSPACE.contact, phone: '+229 97 00 00 00' },
    })
  );
});

test('checkChannelAccessibility only checks known catalog IDs', async () => {
  const res = await checkChannelAccessibility('https://127.0.0.1:8080');
  assert.equal(res.status, 404);
});

test('discoverWithBraveSearch validates query and returns empty unconfigured state when key is absent', async () => {
  const missingQuery = await discoverWithBraveSearch('   ', 'FR');
  assert.equal(missingQuery.status, 400);

  const prevKey = process.env.BRAVE_SEARCH_API_KEY;
  delete process.env.BRAVE_SEARCH_API_KEY;
  try {
    const res = await discoverWithBraveSearch('graphisme', 'FR');
    assert.equal(res.status, 200);
    assert.equal(res.body.configured, false);
    assert.deepEqual(res.body.results, []);
  } finally {
    if (prevKey !== undefined) process.env.BRAVE_SEARCH_API_KEY = prevKey;
  }
});
