'use strict';

const path = require('node:path');
const express = require('express');
const session = require('express-session');

const { ReadingRepository } = require('./repository');
const {
  allExcerptsFilename,
  buildMarkdownExport,
  buildPlainTextExport,
  singleExcerptFilename,
} = require('./exporters');
const {
  RETENTION_DAYS,
  charLength,
  cleanMultiline,
  cleanSingleLine,
  daysLeft,
  encodeRFC5987Value,
  formatDate,
  formatDateTime,
  parsePositiveInt,
  parseTagInput,
  truncateText,
} = require('./util');

const ROOT = path.join(__dirname, '..');
const EMPTY_FORM = {
  content: '',
  sourceTitle: '',
  author: '',
  location: '',
  tags: '',
  note: '',
};

const LIMITS = {
  content: 20000,
  sourceTitle: 200,
  author: 100,
  location: 100,
  note: 20000,
  tagName: 30,
  tagCount: 20,
  tagInput: 2000,
  search: 200,
};

const handle = (fn) => (req, res, next) => {
  try {
    return fn(req, res, next);
  } catch (error) {
    return next(error);
  }
};

function cleanSearchQuery(value) {
  if (typeof value !== 'string') return '';
  return Array.from(cleanSingleLine(value)).slice(0, LIMITS.search).join('');
}

function readExcerptForm(body = {}) {
  return {
    content: cleanMultiline(body.content),
    sourceTitle: cleanSingleLine(body.sourceTitle),
    author: cleanSingleLine(body.author),
    location: cleanSingleLine(body.location),
    tags: typeof body.tags === 'string' ? body.tags.trim() : '',
    note: cleanMultiline(body.note),
  };
}

function validateExcerptForm(formData) {
  const errors = [];
  const tags = parseTagInput(formData.tags);

  if (!formData.content) {
    errors.push('摘录内容不能为空。');
  } else if (charLength(formData.content) > LIMITS.content) {
    errors.push(`摘录内容不能超过 ${LIMITS.content} 个字符。`);
  }

  if (!formData.sourceTitle) {
    errors.push('来源标题不能为空。');
  } else if (charLength(formData.sourceTitle) > LIMITS.sourceTitle) {
    errors.push(`来源标题不能超过 ${LIMITS.sourceTitle} 个字符。`);
  }

  if (charLength(formData.author) > LIMITS.author) {
    errors.push(`作者不能超过 ${LIMITS.author} 个字符。`);
  }
  if (charLength(formData.location) > LIMITS.location) {
    errors.push(`页码/位置不能超过 ${LIMITS.location} 个字符。`);
  }
  if (charLength(formData.note) > LIMITS.note) {
    errors.push(`个人笔记不能超过 ${LIMITS.note} 个字符。`);
  }

  if (charLength(formData.tags) > LIMITS.tagInput) {
    errors.push('标签输入内容过长。');
  } else {
    if (tags.length > LIMITS.tagCount) {
      errors.push(`每条摘录最多添加 ${LIMITS.tagCount} 个标签。`);
    }
    if (tags.some((tag) => charLength(tag) > LIMITS.tagName)) {
      errors.push(`每个标签名不能超过 ${LIMITS.tagName} 个字符。`);
    }
  }

  return { errors, tags };
}

function validateTagName(rawName) {
  const name = cleanSingleLine(rawName);
  if (!name) return { error: '标签名不能为空。' };
  if (/[,，]/.test(name)) return { error: '标签名中不能包含逗号。' };
  if (charLength(name) > LIMITS.tagName) {
    return { error: `标签名不能超过 ${LIMITS.tagName} 个字符。` };
  }
  return { name };
}

function groupExcerptsBySource(excerpts) {
  const map = new Map();

  for (const excerpt of excerpts) {
    if (!map.has(excerpt.sourceTitle)) {
      map.set(excerpt.sourceTitle, {
        title: excerpt.sourceTitle,
        excerpts: [],
        authors: [],
        latestAt: excerpt.createdAt,
      });
    }
    const group = map.get(excerpt.sourceTitle);
    group.excerpts.push(excerpt);
    if (excerpt.author && !group.authors.includes(excerpt.author)) {
      group.authors.push(excerpt.author);
    }
  }

  return [...map.values()].sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
}

function setDownloadHeaders(res, mimeType, filename) {
  res.setHeader('Content-Type', mimeType);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${filename.ascii}"; filename*=UTF-8''${encodeRFC5987Value(filename.display)}`,
  );
  res.setHeader('Cache-Control', 'no-store');
}

function setFlash(req, type, message) {
  req.session.flash = { type, message };
}

function setSecurityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'self'",
  );
  next();
}

function createApp(db, options = {}) {
  const app = express();
  const repo = options.repo || new ReadingRepository(db);

  app.disable('x-powered-by');
  app.set('view engine', 'ejs');
  app.set('views', path.join(ROOT, 'views'));

  app.use(setSecurityHeaders);
  app.use(express.static(path.join(ROOT, 'public'), { index: false }));
  app.use('/vendor/bootstrap', express.static(path.join(ROOT, 'node_modules', 'bootstrap', 'dist')));

  app.use(session({
    name: 'shiyue.sid',
    secret: options.sessionSecret || process.env.SESSION_SECRET || 'shiyue-local-session-secret',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
      maxAge: 30 * 24 * 60 * 60 * 1000,
    },
  }));

  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.locals.formatDateTime = formatDateTime;
    res.locals.formatDate = formatDate;
    res.locals.truncateText = truncateText;
    res.locals.daysLeft = daysLeft;
    res.locals.searchQuery = cleanSearchQuery(req.query.q);
    res.locals.currentYear = new Date().getFullYear();
    res.locals.flash = req.session.flash || null;
    res.locals.retentionDays = RETENTION_DAYS;
    if (req.session.flash) delete req.session.flash;
    next();
  });

  app.use(express.urlencoded({ extended: false, limit: '512kb', parameterLimit: 100 }));

  const renderNotFound = (res, message = '这条内容可能已被删除，或者链接不正确。') => (
    res.status(404).render('error', {
      title: '没有找到',
      status: 404,
      message,
      active: '',
    })
  );

  const renderForm = (res, {
    mode,
    excerptId = null,
    formData,
    errors = [],
    status = 200,
  }) => {
    const suggestions = repo.listTagSuggestions(16);
    return res.status(status).render('excerpt-form', {
      title: mode === 'edit' ? '编辑摘录' : '添加摘录',
      active: 'home',
      mode,
      excerptId,
      formData,
      errors,
      suggestions,
    });
  };

  app.get('/', handle((req, res) => {
    repo.purgeExpiredTrash();

    const q = cleanSearchQuery(req.query.q);
    const requestedTagId = parsePositiveInt(req.query.tag);
    const selectedTag = requestedTagId ? repo.getTagById(requestedTagId) : null;
    const tagId = selectedTag ? selectedTag.id : null;
    const excerpts = repo.listActiveExcerpts({ q, tagId });
    const stats = repo.getStats();

    res.render('index', {
      title: q || selectedTag ? '筛选摘录' : '所有摘录',
      active: 'home',
      excerpts,
      stats,
      q,
      selectedTag,
    });
  }));

  app.get('/sources', handle((req, res) => {
    repo.purgeExpiredTrash();

    const q = cleanSearchQuery(req.query.q);
    const requestedTagId = parsePositiveInt(req.query.tag);
    const selectedTag = requestedTagId ? repo.getTagById(requestedTagId) : null;
    const tagId = selectedTag ? selectedTag.id : null;
    const excerpts = repo.listActiveExcerpts({ q, tagId });

    res.render('sources', {
      title: '按来源查看',
      active: 'sources',
      groups: groupExcerptsBySource(excerpts),
      totalCount: excerpts.length,
      q,
      selectedTag,
    });
  }));

  app.get('/excerpts/new', handle((req, res) => {
    renderForm(res, {
      mode: 'create',
      formData: { ...EMPTY_FORM },
    });
  }));

  app.post('/excerpts', handle((req, res) => {
    const formData = readExcerptForm(req.body);
    const { errors, tags } = validateExcerptForm(formData);

    if (errors.length > 0) {
      return renderForm(res, {
        mode: 'create',
        formData,
        errors,
        status: 422,
      });
    }

    const id = repo.createExcerpt(formData, tags);
    setFlash(req, 'success', '摘录已添加。');
    return res.redirect(`/excerpts/${id}`);
  }));

  app.get('/excerpts/:id/export', handle((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) return renderNotFound(res);

    const excerpt = repo.getActiveExcerpt(id);
    if (!excerpt) return renderNotFound(res);

    const now = new Date();
    setDownloadHeaders(
      res,
      'text/plain; charset=utf-8',
      singleExcerptFilename(excerpt),
    );
    return res.send(buildPlainTextExport(excerpt, now));
  }));

  app.get('/excerpts/:id/edit', handle((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) return renderNotFound(res);

    const excerpt = repo.getActiveExcerpt(id);
    if (!excerpt) return renderNotFound(res);

    return renderForm(res, {
      mode: 'edit',
      excerptId: id,
      formData: {
        content: excerpt.content,
        sourceTitle: excerpt.sourceTitle,
        author: excerpt.author || '',
        location: excerpt.location || '',
        tags: excerpt.tags.map((tag) => tag.name).join(', '),
        note: excerpt.note || '',
      },
    });
  }));

  app.post('/excerpts/:id', handle((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) return renderNotFound(res);

    const existing = repo.getActiveExcerpt(id);
    if (!existing) return renderNotFound(res);

    const formData = readExcerptForm(req.body);
    const { errors, tags } = validateExcerptForm(formData);

    if (errors.length > 0) {
      return renderForm(res, {
        mode: 'edit',
        excerptId: id,
        formData,
        errors,
        status: 422,
      });
    }

    const updated = repo.updateExcerpt(id, formData, tags);
    if (!updated) return renderNotFound(res);

    setFlash(req, 'success', '摘录已更新。');
    return res.redirect(`/excerpts/${id}`);
  }));

  app.post('/excerpts/:id/delete', handle((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) return renderNotFound(res);

    const deleted = repo.softDeleteExcerpt(id);
    if (deleted) {
      setFlash(req, 'success', `摘录已移入回收站，可在 ${RETENTION_DAYS} 天内恢复。`);
    } else {
      setFlash(req, 'error', '未能删除这条摘录，它可能已经不存在。');
    }
    return res.redirect('/');
  }));

  app.get('/excerpts/:id', handle((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) return renderNotFound(res);

    const excerpt = repo.getActiveExcerpt(id);
    if (!excerpt) return renderNotFound(res);

    res.render('detail', {
      title: excerpt.sourceTitle,
      active: 'home',
      excerpt,
    });
  }));

  app.get('/tags', handle((req, res) => {
    repo.purgeExpiredTrash();
    const tags = repo.listUsedTags();

    res.render('tags', {
      title: '标签管理',
      active: 'tags',
      tags,
      maxUsage: tags.reduce((max, tag) => Math.max(max, tag.usage), 0),
    });
  }));

  app.post('/tags/:id/rename', handle((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) return renderNotFound(res);

    const tag = repo.getTagById(id);
    if (!tag) {
      setFlash(req, 'error', '未找到要重命名的标签。');
      return res.redirect('/tags');
    }

    const validation = validateTagName(req.body.name);
    if (validation.error) {
      setFlash(req, 'error', validation.error);
      return res.redirect('/tags');
    }

    const result = repo.renameTag(id, validation.name);
    if (!result.ok) {
      if (result.reason === 'duplicate') {
        setFlash(req, 'error', `标签「${result.existingName}」已存在；如需合并，请使用合并功能。`);
      } else {
        setFlash(req, 'error', '标签重命名失败，请稍后重试。');
      }
    } else {
      setFlash(req, 'success', `标签已重命名为「${result.tag.name}」。`);
    }
    return res.redirect('/tags');
  }));

  app.post('/tags/:id/merge', handle((req, res) => {
    const sourceId = parsePositiveInt(req.params.id);
    const targetId = parsePositiveInt(req.body.targetTagId);
    if (!sourceId) return renderNotFound(res);

    if (!targetId) {
      setFlash(req, 'error', '请选择要合并到的目标标签。');
      return res.redirect('/tags');
    }

    const result = repo.mergeTags(sourceId, targetId);
    if (!result.ok) {
      if (result.reason === 'same') {
        setFlash(req, 'error', '不能把标签合并到它自己。');
      } else {
        setFlash(req, 'error', '标签合并失败，标签可能已不存在。');
      }
    } else {
      setFlash(req, 'success', `已将「${result.sourceName}」合并到「${result.targetName}」。`);
    }
    return res.redirect('/tags');
  }));

  app.get('/trash', handle((req, res) => {
    repo.purgeExpiredTrash();
    const now = new Date();
    const excerpts = repo.listTrash(now).map((excerpt) => ({
      ...excerpt,
      remainingDays: daysLeft(excerpt.deletedAt, now),
    }));

    res.render('trash', {
      title: '回收站',
      active: 'trash',
      excerpts,
    });
  }));

  app.post('/excerpts/:id/restore', handle((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) return renderNotFound(res);

    repo.purgeExpiredTrash();
    const restored = repo.restoreExcerpt(id);
    if (restored) {
      setFlash(req, 'success', '摘录已恢复。');
    } else {
      setFlash(req, 'error', `恢复失败：摘录不存在，或已超过 ${RETENTION_DAYS} 天保留期。`);
    }
    return res.redirect('/trash');
  }));

  app.post('/excerpts/:id/purge', handle((req, res) => {
    const id = parsePositiveInt(req.params.id);
    if (!id) return renderNotFound(res);

    const purged = repo.purgeExcerpt(id);
    if (purged) {
      setFlash(req, 'success', '摘录已永久删除。');
    } else {
      setFlash(req, 'error', '永久删除失败：摘录可能已不存在。');
    }
    return res.redirect('/trash');
  }));

  app.get('/export/markdown', handle((req, res) => {
    repo.purgeExpiredTrash();
    const now = new Date();
    const excerpts = repo.listActiveExcerpts();

    setDownloadHeaders(
      res,
      'text/markdown; charset=utf-8',
      allExcerptsFilename(now),
    );
    return res.send(buildMarkdownExport(excerpts, now));
  }));

  app.use((req, res) => renderNotFound(res, '这个页面不存在，请检查链接是否正确。'));

  app.use((error, req, res, next) => {
    console.error('[shiyue] request failed:', error);

    if (res.headersSent) return next(error);

    // 即便错误发生在会话/本地变量中间件之前，也保证错误模板拥有完整变量。
    res.locals.formatDateTime ||= formatDateTime;
    res.locals.formatDate ||= formatDate;
    res.locals.truncateText ||= truncateText;
    res.locals.daysLeft ||= daysLeft;
    res.locals.searchQuery ||= '';
    res.locals.currentYear ||= new Date().getFullYear();
    res.locals.flash ||= null;
    res.locals.retentionDays ||= RETENTION_DAYS;
    res.setHeader('Cache-Control', 'no-store');

    let status = 500;
    let message = '抱歉，操作没有完成。数据库可能暂时不可用，请稍后重试。';

    if (error.type === 'entity.too.large') {
      status = 413;
      message = '提交的内容过大，请精简后再试。';
    } else if (Number.isInteger(error.status) && error.status >= 400 && error.status < 500) {
      status = error.status;
      message = '请求格式不正确，请返回后重试。';
    }

    return res.status(status).render('error', {
      title: '操作没有完成',
      status,
      message,
      active: '',
    });
  });

  return app;
}

module.exports = {
  createApp,
  groupExcerptsBySource,
};
