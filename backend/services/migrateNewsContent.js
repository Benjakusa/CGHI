const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const db = require('../db');

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function looksLikeHtml(value) {
  return /<(p|h[1-6]|ul|ol|blockquote|figure|img|div)\b/i.test(String(value || '').trim());
}

function plainTextToParagraphs(text) {
  return String(text || '')
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => `<p>${escapeHtml(part).replace(/\n/g, '<br />')}</p>`)
    .join('');
}

function buildFigureHtml({ image_url, alt_text = '', caption = '', size = 'full', align = 'center' }) {
  if (!image_url) return '';
  const src = escapeHtml(image_url);
  const alt = escapeHtml(alt_text);
  const cap = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : '';
  return `<figure data-type="article-figure" data-size="${escapeHtml(size)}" data-align="${escapeHtml(align)}" class="rte-figure rte-size-${escapeHtml(size)} rte-align-${escapeHtml(align)}"><img src="${src}" alt="${alt}" />${cap}</figure>`;
}

function convertArticleToHtml(article, blocks = []) {
  const rawContent = String(article?.content || '').trim();
  if (rawContent && looksLikeHtml(rawContent)) {
    return { alreadyHtml: true, html: rawContent };
  }

  const sorted = [...blocks].sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || (a.id ?? 0) - (b.id ?? 0));
  const textBlocks = sorted.filter((b) => b.block_type !== 'image' && String(b.text || '').trim());
  const imageBlocks = sorted.filter((b) => b.block_type === 'image' && b.image_url);

  let html = '';
  if (sorted.length > 0 && textBlocks.length > 0) {
    // Wrap text blocks into <p> and append/keep image figures with captions
    const textHtml = textBlocks.map((b) => plainTextToParagraphs(b.text)).join('');
    const figHtml = imageBlocks.map((b) => buildFigureHtml(b)).join('');
    html = `${textHtml}${figHtml}`;
  } else {
    const textHtml = rawContent ? plainTextToParagraphs(rawContent) : '';
    const figHtml = imageBlocks.map((b) => buildFigureHtml(b)).join('');
    html = `${textHtml}${figHtml}`;
  }

  return { alreadyHtml: false, html };
}

async function migrateNewsToHtml({ dryRun = false, backupDir = null } = {}) {
  const articles = await db.all('SELECT * FROM news ORDER BY id ASC');
  const allBlocks = await db.all('SELECT * FROM article_blocks ORDER BY article_id ASC, position ASC, id ASC');
  const blocksByArticle = new Map();
  for (const b of allBlocks) {
    if (!blocksByArticle.has(b.article_id)) blocksByArticle.set(b.article_id, []);
    blocksByArticle.get(b.article_id).push(b);
  }

  const targetDir = backupDir || path.join(os.homedir(), 'cghi-erp-backups');
  fs.mkdirSync(targetDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(targetDir, `news_backup_${stamp}.json`);
  fs.writeFileSync(backupPath, JSON.stringify({ backed_up_at: new Date().toISOString(), news: articles, article_blocks: allBlocks }, null, 2));
  console.log(`[migrate-news] Backup written to ${backupPath} (${articles.length} articles, ${allBlocks.length} blocks)`);

  let migrated = 0;
  let skipped = 0;

  await db.withTransaction(async (client) => {
    for (const art of articles) {
      const blocks = blocksByArticle.get(art.id) || [];
      const { alreadyHtml, html } = convertArticleToHtml(art, blocks);
      if (alreadyHtml || !html) {
        skipped += 1;
        console.log(`[migrate-news] skip #${art.id} (${art.slug || art.title.slice(0, 40)}) — already HTML or empty`);
        continue;
      }
      console.log(`[migrate-news] convert #${art.id} (${art.slug || art.title.slice(0, 40)}) -> ${html.length} chars HTML`);
      if (!dryRun) {
        await client.query('UPDATE news SET content = $1, updated_at = $2 WHERE id = $3', [
          html,
          new Date().toISOString(),
          art.id,
        ]);
      }
      migrated += 1;
    }
  });

  return { backupPath, total: articles.length, migrated, skipped, dryRun };
}

if (require.main === module) {
  const dryRun = process.argv.includes('--dry-run');
  (async () => {
    const res = await migrateNewsToHtml({ dryRun });
    console.log('[migrate-news] Summary:', JSON.stringify(res));
    await db.pool.end();
  })().catch((err) => {
    console.error('[migrate-news] FAILED:', err.message);
    process.exit(1);
  });
}

module.exports = {
  escapeHtml,
  looksLikeHtml,
  plainTextToParagraphs,
  buildFigureHtml,
  convertArticleToHtml,
  migrateNewsToHtml,
};
