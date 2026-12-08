'use strict';

const path = require('path');
const express = require('express');
const session = require('express-session');

const repository = require('./repository');
const {
  buildMarkdownExport,
  buildPlainTextExport,
  groupBySource,
} = require('./exporter');
const {
  daysUntilExpiry,
  formatDate,
  formatDateTime,
  makeUrl,
  truncateText,
  validateExcerptInput,
  validateSingleTag,
} = require('./utils');

function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use(
    '/vendor/bootstrap',
    express.static(path.join(__dirname, '..', 'node_modules', 'bootstrap', 'dist'))
  );

  app.use(
    session({
      name: 'reading_excerpts.sid',
      secret:
        process.env.SESSION_SECRET ||
        'reading-excerpts-local-development-secret-change-me',
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 30 * 24 * 60 * 60 * 1000,
      },
    })
  );

  app.use((req, res, next) => {
    const messages = Array.isArray(req.session.flash) ? req.session.flash : [];
    delete req.session.flash;

    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    const tag = typeof req.query.tag === 'string' ? req.query.tag.trim().slice(0, 60) : '';
    const source = typeof req.query.source === 'string' ? req.query.source.trim().slice(0, 200) : '';

    res.locals.flashMessages = messages;
    res.locals.currentPath = req.path;
    res.locals.currentUrl = req.originalUrl;
    res.locals.userQuery = q;
    res.locals.formatDate = formatDate;
    res.locals.formatDateTime = formatDateTime;
    res.locals.truncateText = truncateText;
    res.locals.daysUntilExpiry = daysUntilExpiry;
    res.locals.makeUrl = makeUrl;
    res.locals.currentYear = new Date().getFullYear();
    res.locals.listQuery = { q, tag, source };
    next();
  });

  app.use(express.urlencoded({ extended: false, limit: '256kb' }));

  function flash(req, type, message) {
    const messages = Array.isArray(req.session.flash) ? req.session.flash : [];
    messages.push({ type, message });
    req.session.flash = messages;
  }

  function route(handler) {
    return (req, res, next) => {
      try {
        handler(req, res, next);
      } catch (error) {
        next(error);
      }
    };
  }

  function parseId(value) {
    if (!/^\d+$/.test(String(value || ''))) return null;
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  }

  function safeLocalPath(value, fallback = '/') {
    if (typeof value !== 'string') return fallback;
    if (
      !value.startsWith('/') ||
      value.startsWith('//') ||
      value.includes('\\') ||
      /[\u0000-\u001f\u007f]/.test(value)
    ) {
      return fallback;
    }
    return value;
  }

  function notFound(res, message = '没有找到这条摘录，它可能已被删除或链接有误。') {
    res.status(404).render('error', {
      pageTitle: '未找到',
      statusCode: 404,
      errorTitle: '没有找到内容',
      errorMessage: message,
    });
  }

  app.get(
    '/',
    route((req, res) => {
      const q = res.locals.listQuery.q;
      const tag = res.locals.listQuery.tag;
      const source = res.locals.listQuery.source;
      const grouped = req.query.view === 'grouped';
      const excerpts = repository.listExcerpts({ q, tag, source });
      const stats = repository.getStats();

      res.render('index', {
        pageTitle: '全部摘录',
        excerpts,
        stats,
        grouped,
        sourceGroups: grouped ? groupBySource(excerpts) : [],
        filtersActive: Boolean(q || tag || source),
      });
    })
  );

  app.get('/sources', (req, res) => {
    res.redirect(makeUrl('/', { ...res.locals.listQuery, view: 'grouped' }));
  });

  app.get(
    '/excerpts/new',
    route((req, res) => {
      const prefillSource =
        typeof req.query.source === 'string' ? req.query.source.slice(0, 200) : '';
      const prefillTag = typeof req.query.tag === 'string' ? req.query.tag.slice(0, 60) : '';

      res.render('form', {
        pageTitle: '新增摘录',
        isEdit: false,
        action: '/excerpts',
        excerptId: null,
        values: {
          content: '',
          sourceTitle: prefillSource,
          author: '',
          location: '',
          note: '',
          tags: prefillTag,
        },
        errors: {},
      });
    })
  );

  app.post(
    '/excerpts',
    route((req, res) => {
      const { values, errors, tags } = validateExcerptInput(req.body);

      if (Object.keys(errors).length) {
        return res.status(422).render('form', {
          pageTitle: '新增摘录',
          isEdit: false,
          action: '/excerpts',
          excerptId: null,
          values,
          errors,
        });
      }

      const id = repository.createExcerpt(values, tags);
      flash(req, 'success', '摘录已保存。');
      res.redirect(`/excerpts/${id}`);
    })
  );

  app.get(
    '/excerpts/:id',
    route((req, res) => {
      const id = parseId(req.params.id);
      if (!id) return notFound(res);

      const excerpt = repository.getExcerptById(id);
      if (!excerpt) return notFound(res);

      res.render('detail', {
        pageTitle: excerpt.sourceTitle,
        excerpt,
      });
    })
  );

  app.get(
    '/excerpts/:id/edit',
    route((req, res) => {
      const id = parseId(req.params.id);
      if (!id) return notFound(res);

      const excerpt = repository.getExcerptById(id);
      if (!excerpt) return notFound(res);

      res.render('form', {
        pageTitle: '编辑摘录',
        isEdit: true,
        action: `/excerpts/${id}`,
        excerptId: id,
        values: {
          content: excerpt.content,
          sourceTitle: excerpt.sourceTitle,
          author: excerpt.author || '',
          location: excerpt.location || '',
          note: excerpt.note || '',
          tags: excerpt.tags.map((tag) => tag.name).join(', '),
        },
        errors: {},
      });
    })
  );

  app.post(
    '/excerpts/:id',
    route((req, res) => {
      const id = parseId(req.params.id);
      if (!id) return notFound(res);

      const existing = repository.getExcerptById(id);
      if (!existing) return notFound(res);

      const { values, errors, tags } = validateExcerptInput(req.body);

      if (Object.keys(errors).length) {
        return res.status(422).render('form', {
          pageTitle: '编辑摘录',
          isEdit: true,
          action: `/excerpts/${id}`,
          excerptId: id,
          values,
          errors,
        });
      }

      const updated = repository.updateExcerpt(id, values, tags);
      if (!updated) return notFound(res);

      flash(req, 'success', '摘录已更新。');
      res.redirect(`/excerpts/${id}`);
    })
  );

  app.post(
    '/excerpts/:id/delete',
    route((req, res) => {
      const id = parseId(req.params.id);
      if (!id) return notFound(res);

      const deleted = repository.softDeleteExcerpt(id);
      const destination = safeLocalPath(req.body && req.body.returnTo, '/');

      if (!deleted) {
        flash(req, 'error', '这条摘录不存在，或已经在回收站中。');
        return res.redirect('/');
      }

      flash(req, 'success', '摘录已移入回收站，可在 30 天内恢复。');
      res.redirect(destination);
    })
  );

  app.get(
    '/tags',
    route((req, res) => {
      repository.purgeExpiredExcerpts();
      const tags = repository.listTagsWithCounts();

      res.render('tags', {
        pageTitle: '标签管理',
        tags,
      });
    })
  );

  app.post(
    '/tags/:id/rename',
    route((req, res) => {
      const id = parseId(req.params.id);
      if (!id) {
        flash(req, 'error', '标签不存在。');
        return res.redirect('/tags');
      }

      const tag = repository.getTagById(id);
      if (!tag) {
        flash(req, 'error', '标签不存在，可能已经被合并或删除。');
        return res.redirect('/tags');
      }

      const result = validateSingleTag(req.body && req.body.name);
      if (result.error) {
        flash(req, 'error', result.error);
        return res.redirect('/tags');
      }

      const conflict = repository.findTagByNormalizedName(result.normalized);
      if (conflict && conflict.id !== id) {
        flash(req, 'error', `标签「${conflict.name}」已存在，请使用合并功能。`);
        return res.redirect('/tags');
      }

      repository.renameTag(id, result.name, result.normalized);
      flash(req, 'success', `标签已重命名为「${result.name}」。`);
      res.redirect('/tags');
    })
  );

  app.post(
    '/tags/:id/merge',
    route((req, res) => {
      const sourceId = parseId(req.params.id);
      const targetId = parseId(req.body && req.body.targetTagId);

      if (!sourceId || !targetId) {
        flash(req, 'error', '请选择要合并到的目标标签。');
        return res.redirect('/tags');
      }

      if (sourceId === targetId) {
        flash(req, 'error', '不能将标签合并到它自己。');
        return res.redirect('/tags');
      }

      const source = repository.getTagById(sourceId);
      const target = repository.getTagById(targetId);
      if (!source || !target) {
        flash(req, 'error', '标签不存在，可能已被合并或删除。');
        return res.redirect('/tags');
      }

      const result = repository.mergeTags(sourceId, targetId);
      if (!result) {
        flash(req, 'error', '合并失败，请刷新页面后重试。');
        return res.redirect('/tags');
      }

      flash(
        req,
        'success',
        `已将「${result.sourceName}」合并到「${result.targetName}」，共转移 ${result.sourceCount} 条摘录关联。`
      );
      res.redirect('/tags');
    })
  );

  app.get(
    '/trash',
    route((req, res) => {
      repository.purgeExpiredExcerpts();
      const excerpts = repository.listTrash().map((excerpt) => ({
        ...excerpt,
        daysLeft: daysUntilExpiry(excerpt.deletedAt),
      }));

      res.render('trash', {
        pageTitle: '回收站',
        excerpts,
      });
    })
  );

  app.post(
    '/trash/:id/restore',
    route((req, res) => {
      const id = parseId(req.params.id);
      if (!id) {
        flash(req, 'error', '摘录不存在。');
        return res.redirect('/trash');
      }

      repository.purgeExpiredExcerpts();
      const restored = repository.restoreExcerpt(id);

      if (restored) {
        flash(req, 'success', '摘录已恢复。');
      } else {
        flash(req, 'error', '恢复失败：摘录不存在或已超过 30 天保留期。');
      }
      res.redirect('/trash');
    })
  );

  app.get(
    '/export/markdown',
    route((req, res) => {
      const excerpts = repository.listExcerpts();
      const markdown = buildMarkdownExport(excerpts);
      const filename = `reading-excerpts-${formatDate(new Date())}.md`;

      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(markdown);
    })
  );

  app.get('/export', (req, res) => res.redirect('/export/markdown'));

  app.get(
    ['/excerpts/:id/export.txt', '/excerpts/:id/export'],
    route((req, res) => {
      const id = parseId(req.params.id);
      if (!id) return notFound(res);

      const excerpt = repository.getExcerptById(id);
      if (!excerpt) return notFound(res);

      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="excerpt-${id}.txt"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(buildPlainTextExport(excerpt));
    })
  );

  app.get('/health', (req, res) => {
    res.json({ ok: true });
  });

  app.use((req, res) => {
    res.status(404).render('error', {
      pageTitle: '页面不存在',
      statusCode: 404,
      errorTitle: '页面不存在',
      errorMessage: '你访问的页面不存在，可能是链接有误。',
    });
  });

  app.use((error, req, res, next) => {
    console.error('[reading-excerpts]', error);

    if (res.headersSent) return next(error);

    const fallbackLocals = {
      userQuery: '',
      currentPath: req.path || '/',
      currentYear: new Date().getFullYear(),
      flashMessages: [],
    };

    if (error.type === 'entity.too.large') {
      return res.status(413).render('error', {
        ...fallbackLocals,
        pageTitle: '提交内容过大',
        statusCode: 413,
        errorTitle: '提交内容过大',
        errorMessage: '提交的内容超过了大小限制，请精简后重试。',
      });
    }

    res.status(500).render('error', {
      ...fallbackLocals,
      pageTitle: '服务暂时不可用',
      statusCode: 500,
      errorTitle: '服务器开小差了',
      errorMessage: '数据库操作未能完成，请稍后重试。如果问题持续出现，请查看服务端日志。',
    });
  });

  return app;
}

module.exports = { createApp };
