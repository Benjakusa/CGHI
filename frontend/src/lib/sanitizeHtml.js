import DOMPurify from 'dompurify';

const ALLOWED_TAGS = [
  'p', 'br', 'h2', 'h3', 'strong', 'b', 'em', 'i', 'u', 's', 'del',
  'ul', 'ol', 'li', 'blockquote', 'a', 'figure', 'figcaption', 'img', 'span',
];

const ALLOWED_ATTR = [
  'href', 'target', 'rel', 'src', 'alt', 'class', 'style',
  'data-type', 'data-size', 'data-align', 'loading',
];

const SAFE_ALIGN = new Set(['left', 'center', 'right', 'justify']);
const SAFE_COLOR_RE = /^(#[0-9a-f]{3,8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|[a-z]{3,20})$/i;

function filterInlineStyle(rawStyle) {
  const parts = String(rawStyle || '').split(';');
  const kept = [];
  for (const part of parts) {
    const idx = part.indexOf(':');
    if (idx === -1) continue;
    const prop = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (prop === 'color' && SAFE_COLOR_RE.test(val)) {
      kept.push(`color: ${val}`);
    } else if (prop === 'text-align' && SAFE_ALIGN.has(val.toLowerCase())) {
      kept.push(`text-align: ${val.toLowerCase()}`);
    }
  }
  return kept.join('; ');
}

export function validateLinkUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(trimmed)) return trimmed;
  try {
    const withProto = /^[a-z]+:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function isAllowedMediaSrc(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  if (s.startsWith('/') && !s.startsWith('//')) return true;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

let hooksConfigured = false;
function ensureHooks() {
  if (hooksConfigured || typeof window === 'undefined') return;
  hooksConfigured = true;

  DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
    if (data.attrName === 'style') {
      const cleaned = filterInlineStyle(data.attrValue);
      if (cleaned) data.attrValue = cleaned;
      else data.keepAttr = false;
    }
    if (node.tagName === 'A' && data.attrName === 'href') {
      const valid = validateLinkUrl(data.attrValue);
      if (!valid) {
        data.keepAttr = false;
      } else {
        data.attrValue = valid;
      }
    }
    if (node.tagName === 'IMG' && data.attrName === 'src') {
      if (!isAllowedMediaSrc(data.attrValue)) {
        data.keepAttr = false;
      }
    }
  });

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      const href = node.getAttribute('href') || '';
      if (/^https?:/i.test(href)) {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      } else {
        node.removeAttribute('target');
        node.removeAttribute('rel');
      }
    }
    if (node.tagName === 'IMG') {
      if (!node.getAttribute('loading')) node.setAttribute('loading', 'lazy');
      if (!node.hasAttribute('alt')) node.setAttribute('alt', '');
    }
  });
}

export function sanitizeArticleHtml(html) {
  if (!html) return '';
  ensureHooks();
  return DOMPurify.sanitize(String(html), {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
  });
}

export function stripHtml(html) {
  if (!html) return '';
  return String(html)
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function plainTextToParagraphs(text) {
  return String(text || '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br />')}</p>`)
    .join('');
}

export function looksLikeHtml(value) {
  return /<(p|h[1-6]|ul|ol|blockquote|figure|img|div)\b/i.test(String(value || ''));
}

/**
 * Resolves an article's body into HTML, converting legacy blocks or plain text
 * safely when loading older articles in the editor or public views.
 */
export function resolveArticleHtml(article) {
  if (!article) return '';
  if (article.content && looksLikeHtml(article.content)) {
    return article.content;
  }
  const blocks = Array.isArray(article.blocks) ? article.blocks : [];
  if (blocks.length > 0) {
    return blocks
      .map((b) => {
        const type = b.block_type || b.type;
        if (type === 'image') {
          if (!b.image_url) return '';
          const src = escapeHtml(b.image_url);
          const alt = escapeHtml(b.alt_text || '');
          const cap = b.caption ? `<figcaption>${escapeHtml(b.caption)}</figcaption>` : '';
          return `<figure data-type="article-figure" data-size="full" data-align="center" class="rte-figure rte-size-full rte-align-center"><img src="${src}" alt="${alt}" />${cap}</figure>`;
        }
        return plainTextToParagraphs(b.text || '');
      })
      .filter(Boolean)
      .join('');
  }
  if (article.content) {
    return plainTextToParagraphs(article.content);
  }
  return '';
}
