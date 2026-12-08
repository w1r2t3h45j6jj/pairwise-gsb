'use strict';

const RETENTION_DAYS = 30;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

/**
 * 把任意输入整理成单行文本。字段长度校验在调用处完成。
 */
function cleanSingleLine(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * 保留换行的文本清理，用于摘录内容和个人笔记。
 */
function cleanMultiline(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').trim();
}

function normalizeTagName(value) {
  return cleanSingleLine(value);
}

/**
 * 标签查重键：不区分大小写。展示时仍保留最初创建时的写法。
 */
function tagKey(value) {
  return normalizeTagName(value).normalize('NFC').toLowerCase();
}

/**
 * 支持英文逗号和中文逗号，按标签键去重。
 */
function parseTagInput(raw) {
  if (typeof raw !== 'string') return [];
  const seen = new Set();
  const result = [];

  for (const part of raw.split(/[,，]/)) {
    const name = normalizeTagName(part);
    if (!name) continue;
    const key = tagKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }

  return result;
}

function charLength(value) {
  return Array.from(String(value || '')).length;
}

/**
 * 列表页摘要：折叠空白后按 Unicode 码点截取，避免截断代理对。
 */
function truncateText(value, max = 100) {
  const normalized = String(value || '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(normalized);
  if (chars.length <= max) return normalized;
  return `${chars.slice(0, max).join('')}…`;
}

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, '\\$&');
}

function toLikePattern(value) {
  return `%${escapeLike(value)}%`;
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function parseDate(value) {
  if (value instanceof Date) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDateTime(value) {
  const date = parseDate(value);
  if (!date) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatDate(value) {
  const date = parseDate(value);
  if (!date) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function localDateStamp(value = new Date()) {
  const date = parseDate(value) || new Date();
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

function parsePositiveInt(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function sanitizeFilenamePart(value, maxLength = 48) {
  const cleaned = String(value || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
  return Array.from(cleaned || '摘录').slice(0, maxLength).join('');
}

/**
 * RFC 5987，用于在 Content-Disposition 中传递中文文件名。
 */
function encodeRFC5987Value(value) {
  return encodeURIComponent(String(value)).replace(/['()*]/g, (char) => (
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  ));
}

function daysLeft(deletedAt, now = new Date(), retentionMs = RETENTION_MS) {
  const deleted = parseDate(deletedAt);
  if (!deleted) return 0;
  const remaining = deleted.getTime() + retentionMs - now.getTime();
  if (remaining <= 0) return 0;
  return Math.ceil(remaining / (24 * 60 * 60 * 1000));
}

module.exports = {
  RETENTION_DAYS,
  RETENTION_MS,
  charLength,
  cleanMultiline,
  cleanSingleLine,
  daysLeft,
  encodeRFC5987Value,
  escapeLike,
  formatDate,
  formatDateTime,
  localDateStamp,
  normalizeTagName,
  parsePositiveInt,
  parseTagInput,
  sanitizeFilenamePart,
  tagKey,
  toLikePattern,
  truncateText,
};
