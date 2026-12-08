'use strict';

const MAX_TAGS_PER_EXCERPT = 20;
const MAX_TAG_LENGTH = 30;

const LIMITS = {
  content: 20000,
  sourceTitle: 200,
  author: 100,
  location: 100,
  note: 10000,
  tagsRaw: 2000,
};

function pad2(value) {
  return String(value).padStart(2, '0');
}

function asDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value) {
  const date = asDate(value);
  if (!date) return '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatDateTime(value) {
  const date = asDate(value);
  if (!date) return '';
  return `${formatDate(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function formatExportStamp(value = new Date()) {
  const date = asDate(value) || new Date();
  return `${formatDate(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function truncateText(text, maxLength = 100) {
  const chars = Array.from(String(text || ''));
  if (chars.length <= maxLength) return chars.join('');
  return `${chars.slice(0, maxLength).join('')}…`;
}

function normalizeTagName(name) {
  return String(name || '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function cleanTagName(name) {
  return String(name || '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ');
}

function tagValidationError(displayName) {
  if (!displayName) return '标签名不能为空。';
  if (Array.from(displayName).length > MAX_TAG_LENGTH) {
    return `标签名不能超过 ${MAX_TAG_LENGTH} 个字符。`;
  }
  if (/[,，]/.test(displayName)) return '标签名中不能包含逗号。';
  return null;
}

/**
 * 解析逗号分隔的标签输入。多个连续空格会合并，大小写不同的重复标签会去重。
 * 是否复用数据库中的已有标签由数据层负责。
 */
function parseTagInput(raw) {
  const text = typeof raw === 'string' ? raw : '';
  if (text.length > LIMITS.tagsRaw) {
    return { tags: [], error: '标签内容过长，请精简后重试。' };
  }

  const rawNames = text.split(/[,，]/);
  const seen = new Set();
  const tags = [];

  for (const rawName of rawNames) {
    const displayName = cleanTagName(rawName);
    if (!displayName) continue;

    const error = tagValidationError(displayName);
    if (error) return { tags: [], error };

    const normalized = normalizeTagName(displayName);
    if (seen.has(normalized)) continue;

    seen.add(normalized);
    tags.push({ name: displayName, normalized });
  }

  if (tags.length > MAX_TAGS_PER_EXCERPT) {
    return {
      tags: [],
      error: `一条摘录最多添加 ${MAX_TAGS_PER_EXCERPT} 个标签。`,
    };
  }

  return { tags, error: null };
}

function validateSingleTag(raw) {
  const displayName = cleanTagName(raw);
  const error = tagValidationError(displayName);
  if (error) return { name: '', normalized: '', error };
  return { name: displayName, normalized: normalizeTagName(displayName), error: null };
}

function bodyString(body, key) {
  return body && typeof body[key] === 'string' ? body[key] : '';
}

function validateExcerptInput(body) {
  const multiline = (key) => bodyString(body, key).replace(/\r\n?/g, '\n').trim();
  const singleLine = (key) => bodyString(body, key).replace(/\s+/g, ' ').trim();

  const values = {
    content: multiline('content'),
    sourceTitle: singleLine('sourceTitle'),
    author: singleLine('author'),
    location: singleLine('location'),
    note: multiline('note'),
    tags: bodyString(body, 'tags').trim(),
  };

  const errors = {};

  if (!values.content) {
    errors.content = '请输入摘录内容。';
  } else if (values.content.length > LIMITS.content) {
    errors.content = `摘录内容不能超过 ${LIMITS.content} 个字符。`;
  }

  if (!values.sourceTitle) {
    errors.sourceTitle = '请输入来源标题（书名或文章名）。';
  } else if (values.sourceTitle.length > LIMITS.sourceTitle) {
    errors.sourceTitle = `来源标题不能超过 ${LIMITS.sourceTitle} 个字符。`;
  }

  if (values.author.length > LIMITS.author) {
    errors.author = `作者不能超过 ${LIMITS.author} 个字符。`;
  }

  if (values.location.length > LIMITS.location) {
    errors.location = `页码/位置不能超过 ${LIMITS.location} 个字符。`;
  }

  if (values.note.length > LIMITS.note) {
    errors.note = `个人笔记不能超过 ${LIMITS.note} 个字符。`;
  }

  const parsedTags = parseTagInput(values.tags);
  if (parsedTags.error) errors.tags = parsedTags.error;

  return { values, errors, tags: parsedTags.tags };
}

function daysUntilExpiry(deletedAt, retentionDays = 30) {
  const deleted = asDate(deletedAt);
  if (!deleted) return 0;
  const expiresAt = deleted.getTime() + retentionDays * 24 * 60 * 60 * 1000;
  return Math.max(0, Math.ceil((expiresAt - Date.now()) / (24 * 60 * 60 * 1000)));
}

function makeUrl(pathname, params = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return;
    query.set(key, String(value));
  });
  const queryString = query.toString();
  return queryString ? `${pathname}?${queryString}` : pathname;
}

module.exports = {
  LIMITS,
  MAX_TAGS_PER_EXCERPT,
  MAX_TAG_LENGTH,
  cleanTagName,
  daysUntilExpiry,
  formatDate,
  formatDateTime,
  formatExportStamp,
  makeUrl,
  normalizeTagName,
  parseTagInput,
  truncateText,
  validateExcerptInput,
  validateSingleTag,
};
