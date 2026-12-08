'use strict';

const {
  formatDateTime,
  localDateStamp,
  sanitizeFilenamePart,
} = require('./util');

function quoteLines(text) {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

function groupBySource(excerpts) {
  const sorted = [...excerpts].sort((a, b) => (
    a.sourceTitle.localeCompare(b.sourceTitle, 'zh-CN')
    || b.createdAt.localeCompare(a.createdAt)
    || b.id - a.id
  ));

  const groups = new Map();
  for (const excerpt of sorted) {
    if (!groups.has(excerpt.sourceTitle)) {
      groups.set(excerpt.sourceTitle, []);
    }
    groups.get(excerpt.sourceTitle).push(excerpt);
  }
  return groups;
}

function buildMarkdownExport(excerpts, now = new Date()) {
  const groups = groupBySource(excerpts);
  const lines = [
    '# 阅读摘录',
    '',
    `> 导出时间：${formatDateTime(now)}`,
    `> 共 ${excerpts.length} 条摘录，来自 ${groups.size} 个来源`,
    '',
  ];

  if (excerpts.length === 0) {
    lines.push('_暂无摘录。_', '');
    return lines.join('\n');
  }

  for (const [sourceTitle, items] of groups) {
    const authors = [...new Set(items.map((item) => item.author).filter(Boolean))];

    lines.push('---', '', `## ${sourceTitle}`, '');
    if (authors.length > 0) {
      lines.push(`**作者：** ${authors.join('、')}`, '');
    }
    lines.push(`**摘录：** ${items.length} 条`, '');

    items.forEach((excerpt, index) => {
      const headingParts = [`摘录 ${index + 1}`];
      if (excerpt.location) headingParts.push(excerpt.location);
      lines.push(`### ${headingParts.join(' · ')}`, '');

      if (excerpt.location) {
        lines.push(`**位置：** ${excerpt.location}`);
      }
      if (excerpt.author) {
        lines.push(`**作者：** ${excerpt.author}`);
      }
      if (excerpt.tags.length > 0) {
        lines.push(`**标签：** ${excerpt.tags.map((tag) => tag.name).join('、')}`);
      }
      lines.push(`**添加于：** ${formatDateTime(excerpt.createdAt)}`, '');
      lines.push(excerpt.content, '');

      if (excerpt.note) {
        lines.push('**个人笔记**', '', quoteLines(excerpt.note), '');
      }

      if (index < items.length - 1) lines.push('---', '');
    });
  }

  return lines.join('\n').trimEnd() + '\n';
}

function buildPlainTextExport(excerpt, now = new Date()) {
  const lines = [
    excerpt.sourceTitle,
    '='.repeat(Math.min(60, Math.max(12, Array.from(excerpt.sourceTitle).length))),
    '',
    `来源：${excerpt.sourceTitle}`,
  ];

  if (excerpt.author) lines.push(`作者：${excerpt.author}`);
  if (excerpt.location) lines.push(`位置：${excerpt.location}`);
  lines.push(`标签：${excerpt.tags.length > 0 ? excerpt.tags.map((tag) => tag.name).join('、') : '（无）'}`);
  lines.push(`添加时间：${formatDateTime(excerpt.createdAt)}`);
  lines.push(`导出时间：${formatDateTime(now)}`);
  lines.push('', '摘录内容：', '', excerpt.content, '');

  if (excerpt.note) {
    lines.push('个人笔记：', '', quoteLines(excerpt.note), '');
  }

  return lines.join('\n').trimEnd() + '\n';
}

function allExcerptsFilename(now = new Date()) {
  const stamp = localDateStamp(now);
  return {
    display: `阅读摘录-${stamp}.md`,
    ascii: `reading-excerpts-${stamp}.md`,
  };
}

function singleExcerptFilename(excerpt) {
  const safeTitle = sanitizeFilenamePart(excerpt.sourceTitle, 40);
  return {
    display: `摘录-${excerpt.id}-${safeTitle}.txt`,
    ascii: `excerpt-${excerpt.id}.txt`,
  };
}

module.exports = {
  allExcerptsFilename,
  buildMarkdownExport,
  buildPlainTextExport,
  singleExcerptFilename,
};
