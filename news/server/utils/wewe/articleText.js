'use strict';

function normalizeArticles(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.items)) return payload.items;
  if (Array.isArray(payload.articles)) return payload.articles;
  if (payload.data && Array.isArray(payload.data)) return payload.data;
  if (payload.data && Array.isArray(payload.data.items)) return payload.data.items;
  return [];
}

function compactWeixinHtml(html) {
  const s = String(html || '');
  if (!s) return '';
  const noHeavy = s
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/data:image\/[^;]+;base64,[A-Za-z0-9+/=\s]+/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ');
  const marker = noHeavy.search(/id=["']js_content["']|class=["'][^"']*rich_media_content/i);
  const body = marker >= 0 ? noHeavy.slice(marker, marker + 250000) : noHeavy;
  return body.slice(0, 250000);
}

function htmlToPlainText(html, maxLen = 80000) {
  const s = compactWeixinHtml(html);
  if (!s) return '';
  let text = s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#?\w+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cnStart = text.search(/[\u4e00-\u9fff]{6,}/);
  if (cnStart > 0) text = text.slice(cnStart);
  return text.slice(0, maxLen);
}

function htmlToTextPreview(html, maxLen = 240) {
  return htmlToPlainText(html, maxLen);
}

function pickArticleFields(raw, feedHint = null) {
  const title = raw.title || raw.name || '';
  let link = raw.url || raw.link || raw.source_url || raw.external_url || '';
  const rawId = raw.id != null ? String(raw.id) : '';
  if (!link && /^https?:\/\//i.test(rawId)) link = rawId;
  if (!link && /^[A-Za-z0-9_-]{8,}$/.test(rawId) && !rawId.startsWith('MP_WXS')) {
    link = `https://mp.weixin.qq.com/s/${rawId}`;
  }
  const content =
    raw.content ||
    raw.content_html ||
    raw.content_text ||
    raw.contentHtml ||
    raw.contentText ||
    raw.html ||
    raw.description ||
    raw.summary ||
    '';
  const publicTime =
    raw.date_published ||
    raw.published ||
    raw.pubDate ||
    raw.publishTime ||
    raw.date ||
    raw.updated ||
    raw.date_modified ||
    raw.created ||
    raw.updateTime ||
    null;
  const feedId = raw.feed_id || raw.feedId || feedHint || null;
  const contentStr = compactWeixinHtml(String(content));
  return {
    title: String(title).slice(0, 500),
    link: String(link).slice(0, 1000),
    contentPreview: htmlToTextPreview(contentStr, 240),
    contentFull: contentStr,
    contentLength: contentStr.length,
    hasHtmlBody: contentStr.includes('<') && contentStr.length > 500,
    publicTime,
    author: raw.author || null,
    feedId,
    weweArticleId: rawId || null,
    rawKeys: Object.keys(raw || {}).slice(0, 20)
  };
}

module.exports = {
  normalizeArticles,
  compactWeixinHtml,
  htmlToPlainText,
  htmlToTextPreview,
  pickArticleFields
};
