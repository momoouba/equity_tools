'use strict';

const sanitizeHtml = require('sanitize-html');
const { safeHttpUrl } = require('./safeHttpUrl');

const ALLOWED_TAGS = [
  'p', 'br', 'div', 'span', 'section', 'article',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li',
  'strong', 'b', 'em', 'i', 'u', 'blockquote',
  'pre', 'code',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'img', 'a', 'figure', 'figcaption', 'hr',
];

function sanitizeNewsHtml(raw) {
  const html = String(raw == null ? '' : raw);
  if (!html) return '';
  return sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ['href', 'name', 'rel', 'target'],
      img: ['src', 'alt', 'title', 'width', 'height'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan'],
    },
    allowedSchemes: ['http', 'https'],
    allowedSchemesByTag: {
      img: ['http', 'https'],
      a: ['http', 'https'],
    },
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => {
        const href = safeHttpUrl(attribs.href);
        if (!href) {
          return { tagName: 'span', attribs: {}, text: '' };
        }
        return {
          tagName: 'a',
          attribs: {
            href,
            rel: 'noopener noreferrer',
            target: '_blank',
          },
        };
      },
      img: (tagName, attribs) => {
        const src = safeHttpUrl(attribs.src);
        if (!src) {
          return { tagName: 'span', attribs: {}, text: '' };
        }
        return {
          tagName: 'img',
          attribs: {
            src,
            alt: attribs.alt || '',
          },
        };
      },
    },
  });
}

function sanitizeNewsRow(item) {
  if (!item || typeof item !== 'object') return item;
  const next = { ...item };
  if (Object.prototype.hasOwnProperty.call(next, 'content') && next.content != null) {
    next.content = sanitizeNewsHtml(next.content);
  }
  if (Object.prototype.hasOwnProperty.call(next, 'source_url')) {
    next.source_url = safeHttpUrl(next.source_url);
  }
  return next;
}

module.exports = {
  sanitizeNewsHtml,
  sanitizeNewsRow,
};
