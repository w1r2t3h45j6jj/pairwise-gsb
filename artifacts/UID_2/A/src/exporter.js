'use strict';

const { formatDateTime, formatExportStamp } = require('./utils');

function groupBySource(excerpts) {
  const groups = new Map();

  for (const excerpt of excerpts) {
    if (!groups.has(excerpt.sourceTitle)) {
      groups.set(excerpt.sourceTitle, {
        title: excerpt.sourceTitle,
        excerpts: [],
        authors: [],
      });
    }

    const group = groups.get(excerpt.sourceTitle);
    group.excerpts.push(excerpt);
    if (excerpt.author && !group.authors.includes(excerpt.author)) {
      group.authors.push(excerpt.author);
    }
  }

  return Array.from(groups.values());
}

function quoteLines(text) {
  const lines = String(text || '').split('\n');
  if (!lines.length) return '>';
  return lines.map((line) => (line ? `> ${line}` : '>')).join('\n');
}

function buildMarkdownExport(excerpts, generatedAt = new Date()) {
  const groups = groupBySource(excerpts);
  const lines = [
    '# 阅读摘录',
    '',
    `> 导出时间：${formatExportStamp(generatedAt)}`,
    `> 共 ${excerpts.length} 条摘录，${groups.length} 个来源`,
    '',
  ];

  if (!excerpts.length) {
    lines.push('_目前还没有可导出的摘录。_', '');
    return lines.join('\n');
  }

  groups.forEach((group, groupIndex) => {
    lines.push(`## ${group.title}`, '');
    if (group.authors.length) {
      lines.push(`**作者：** ${group.authors.join('、')}`, '');
    }

    group.excerpts.forEach((excerpt, excerptIndex) => {
      const meta = [`记录于 ${formatDateTime(excerpt.createdAt)}`];
      if (excerpt.location) meta.push(`位置：${excerpt.location}`);

      lines.push(`### 摘录 ${excerptIndex + 1}`, '', meta.join(' · '), '');
      lines.push(quoteLines(excerpt.content), '');

      if (excerpt.note) {
        lines.push('> **个人笔记**', '>', quoteLines(excerpt.note), '');
      }

      if (excerpt.tags.length) {
        lines.push(`**标签：** ${excerpt.tags.map((tag) => `\`${tag.name}\``).join(' ')}`, '');
      }

      if (excerptIndex < group.excerpts.length - 1) {
        lines.push('---', '');
      }
    });

    if (groupIndex < groups.length - 1) {
      lines.push('---', '');
    }
  });

  return lines.join('\n').trimEnd() + '\n';
}

function buildPlainTextExport(excerpt) {
  const lines = [
    excerpt.sourceTitle,
    '========================================',
  ];

  if (excerpt.author) lines.push(`作者：${excerpt.author}`);
  if (excerpt.location) lines.push(`页码/位置：${excerpt.location}`);
  lines.push(`创建时间：${formatDateTime(excerpt.createdAt)}`);
  if (excerpt.tags.length) {
    lines.push(`标签：${excerpt.tags.map((tag) => tag.name).join('、')}`);
  }
  lines.push('', excerpt.content, '');

  if (excerpt.note) {
    lines.push('个人笔记：');
    lines.push(
      ...excerpt.note.split('\n').map((line) => (line ? `> ${line}` : '>'))
    );
    lines.push('');
  }

  return lines.join('\n').trimEnd() + '\n';
}

module.exports = {
  buildMarkdownExport,
  buildPlainTextExport,
  groupBySource,
};
