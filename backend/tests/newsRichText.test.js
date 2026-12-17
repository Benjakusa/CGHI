const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const {
  db,
  resetAndSeedTestDb,
  startTestServer,
  completeTotpEnrollmentAndLogin,
} = require('./testHelper');
const {
  plainTextToParagraphs,
  convertArticleToHtml,
  migrateNewsToHtml,
} = require('../services/migrateNewsContent');

let srv;

test.before(async () => {
  await resetAndSeedTestDb();
  srv = await startTestServer();
});

test.after(async () => {
  if (srv) await srv.close();
  await db.pool.end();
});

test('Migration helper wraps plain-text paragraphs, preserves line breaks, appends images with captions, and is idempotent', async () => {
  const html = plainTextToParagraphs('Line one\nLine two\n\nSecond paragraph');
  assert.equal(html, '<p>Line one<br />Line two</p><p>Second paragraph</p>');

  const converted = convertArticleToHtml(
    { id: 99, content: '' },
    [
      { block_type: 'text', position: 0, text: 'First para\n\nSecond para' },
      { block_type: 'image', position: 1, image_url: '/uploads/field.jpg', caption: 'Field team', alt_text: 'Team photo' },
    ],
  );
  assert.equal(converted.alreadyHtml, false);
  assert.ok(converted.html.includes('<p>First para</p><p>Second para</p>'));
  assert.ok(converted.html.includes('<figure data-type="article-figure"'));
  assert.ok(converted.html.includes('<img src="/uploads/field.jpg" alt="Team photo" />'));
  assert.ok(converted.html.includes('<figcaption>Field team</figcaption>'));

  // Insert legacy article into test DB and run migrateNewsToHtml twice
  const art = (await db.query(
    `INSERT INTO news (type, title, slug, excerpt, content, published)
     VALUES ('news', 'Legacy Article', 'legacy-article', 'Summary', 'Para A\n\nPara B\nLine B2', 1) RETURNING id`,
  )).rows[0];
  await db.query(
    `INSERT INTO article_blocks (article_id, position, block_type, text, image_url, caption, alt_text)
     VALUES ($1, 0, 'text', 'Para A\n\nPara B\nLine B2', '', '', ''),
            ($1, 1, 'image', '', '/uploads/legacy.png', 'Legacy caption', 'Legacy alt')`,
    [art.id],
  );

  const tmpBackup = fs.mkdtempSync(`${os.tmpdir()}/news-mig-`);
  const run1 = await migrateNewsToHtml({ backupDir: tmpBackup });
  assert.equal(run1.migrated, 1);
  assert.ok(fs.existsSync(run1.backupPath));

  const updated = await db.get('SELECT content FROM news WHERE id = $1', [art.id]);
  assert.equal(
    updated.content,
    '<p>Para A</p><p>Para B<br />Line B2</p><figure data-type="article-figure" data-size="full" data-align="center" class="rte-figure rte-size-full rte-align-center"><img src="/uploads/legacy.png" alt="Legacy alt" /><figcaption>Legacy caption</figcaption></figure>',
  );

  // Second run must be idempotent
  const run2 = await migrateNewsToHtml({ backupDir: tmpBackup });
  assert.equal(run2.migrated, 0);
  assert.equal(run2.skipped, 1);
});

test('News API stores and returns rich HTML body with multiple captioned figures in exact order', async () => {
  const token = await completeTotpEnrollmentAndLogin(srv.baseUrl, 'superadmin@cghpi.org', 'SuperAdmin#2026!');

  const bodyHtml = [
    '<h2>Executive Briefing</h2>',
    '<p>This has <strong>bold</strong>, <em>italic</em>, <span style="color: #0175a2">brand blue</span> and <a href="https://cghpi.org" target="_blank" rel="noopener noreferrer">a link</a>.</p>',
    '<figure data-type="article-figure" data-size="full" data-align="center" class="rte-figure rte-size-full rte-align-center"><img src="/uploads/one.jpg" alt="One"><figcaption>Caption 1</figcaption></figure>',
    '<p>Between images one and two.</p>',
    '<figure data-type="article-figure" data-size="50" data-align="left" class="rte-figure rte-size-50 rte-align-left"><img src="/uploads/two.png" alt="Two"><figcaption>Caption 2</figcaption></figure>',
    '<p>Between images two and three.</p>',
    '<figure data-type="article-figure" data-size="33" data-align="right" class="rte-figure rte-size-33 rte-align-right"><img src="/uploads/three.webp" alt="Three"><figcaption>Caption 3</figcaption></figure>',
  ].join('');

  const createRes = await fetch(`${srv.baseUrl}/api/news/admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      type: 'news',
      title: 'Rich Text Verification Story',
      excerpt: 'Testing rich text storage and order.',
      cover_image: '/uploads/cover.jpg',
      category: 'Research',
      published: 1,
      status: 'published',
      content: bodyHtml,
    }),
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.content, bodyHtml);

  const publicRes = await fetch(`${srv.baseUrl}/api/news/slug/${created.slug}`);
  assert.equal(publicRes.status, 200);
  const fetched = await publicRes.json();
  assert.equal(fetched.content, bodyHtml);
  const idx1 = fetched.content.indexOf('Caption 1');
  const idx2 = fetched.content.indexOf('Caption 2');
  const idx3 = fetched.content.indexOf('Caption 3');
  assert.ok(idx1 > 0 && idx1 < idx2 && idx2 < idx3);
});
