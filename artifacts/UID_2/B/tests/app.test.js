'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, beforeEach, afterEach } = require('node:test');

const { openDatabase } = require('../src/database');
const { ReadingRepository } = require('../src/repository');
const { createApp } = require('../src/app');

let ctx;
let sessionCookie = '';

async function startServer(db) {
  const app = createApp(db, { sessionSecret: 'integration-test-secret' });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

beforeEach(async () => {
  sessionCookie = '';
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyue-test-'));
  const db = openDatabase(path.join(tmpDir, 'test.db'));
  const repo = new ReadingRepository(db);
  const { server, baseUrl } = await startServer(db);
  ctx = { tmpDir, db, repo, server, baseUrl };
});

afterEach(async () => {
  if (!ctx) return;
  const closed = new Promise((resolve) => ctx.server.close(resolve));
  if (typeof ctx.server.closeAllConnections === 'function') {
    ctx.server.closeAllConnections();
  }
  await closed;
  ctx.db.close();
  fs.rmSync(ctx.tmpDir, { recursive: true, force: true });
  ctx = null;
});

async function request(pathname, { method = 'GET', form = null } = {}) {
  const headers = {};
  if (sessionCookie) headers.cookie = sessionCookie;

  const options = { method, redirect: 'manual', headers };
  if (form) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    options.body = new URLSearchParams(form).toString();
  }

  const response = await fetch(`${ctx.baseUrl}${pathname}`, options);
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) sessionCookie = setCookie.split(';')[0];
  return response;
}

async function getPage(pathname) {
  const response = await request(pathname);
  const html = await response.text();
  return { response, html };
}

async function createExcerpt(overrides = {}) {
  const form = {
    content: '默认摘录内容',
    sourceTitle: '默认来源',
    author: '',
    location: '',
    tags: '',
    note: '',
    ...overrides,
  };
  const response = await request('/excerpts', { method: 'POST', form });
  assert.equal(response.status, 302, '创建摘录应重定向到详情页');

  const location = response.headers.get('location');
  const match = location && location.match(/^\/excerpts\/(\d+)$/);
  assert.ok(match, `创建后的地址不正确：${location}`);
  return { id: Number(match[1]), response, form };
}

function tagId(name) {
  const tag = ctx.repo.listUsedTags().find((item) => item.name === name);
  assert.ok(tag, `未找到标签：${name}`);
  return tag.id;
}

test('空状态首页展示概览和引导', async () => {
  const { response, html } = await getPage('/');

  assert.equal(response.status, 200);
  assert.match(html, /把读过的，留下。/);
  assert.match(html, /书架还是空的/);
  assert.match(html, /最近 7 天新增/);

  const stats = ctx.repo.getStats();
  assert.deepEqual(
    {
      totalExcerpts: stats.totalExcerpts,
      totalSources: stats.totalSources,
      totalTags: stats.totalTags,
      recentCount: stats.recentCount,
    },
    { totalExcerpts: 0, totalSources: 0, totalTags: 0, recentCount: 0 },
  );
});

test('可以创建摘录，转义 HTML，并复用不区分大小写的标签', async () => {
  const first = await createExcerpt({
    content: '<script>alert(1)</script> 专注是一种能力。',
    sourceTitle: '深度工作',
    author: '卡尔·纽波特',
    location: 'P.128',
    tags: 'Reading, 专注, reading',
    note: '这段值得重读。',
  });

  const detail = await getPage(`/excerpts/${first.id}`);
  assert.equal(detail.response.status, 200);
  assert.match(detail.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(detail.html, /<script>alert\(1\)<\/script>/);
  assert.match(detail.html, /#Reading/);
  assert.match(detail.html, /#专注/);
  assert.match(detail.html, /摘录已添加。/);

  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS count FROM tags').get().count, 2);
  assert.equal(
    ctx.db.prepare('SELECT COUNT(*) AS count FROM excerpt_tags WHERE excerpt_id = ?').get(first.id).count,
    2,
  );

  const second = await createExcerpt({
    content: '第二条内容',
    sourceTitle: '另一本书',
    tags: 'reading',
  });
  const secondDetail = await getPage(`/excerpts/${second.id}`);
  assert.match(secondDetail.html, /#Reading/);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS count FROM tags').get().count, 2);
});

test('必填校验会返回明确错误并保留表单内容', async () => {
  const response = await request('/excerpts', {
    method: 'POST',
    form: { content: '', sourceTitle: '', author: '', location: '', tags: '', note: '只有笔记' },
  });
  const html = await response.text();

  assert.equal(response.status, 422);
  assert.match(html, /摘录内容不能为空/);
  assert.match(html, /来源标题不能为空/);
  assert.match(html, /只有笔记/);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS count FROM excerpts').get().count, 0);
});

test('搜索、标签筛选和按来源分组可用', async () => {
  const one = await createExcerpt({
    content: '专注是一种稀缺能力',
    sourceTitle: '深度工作',
    tags: '效率, 阅读',
    note: '需要持续练习',
  });
  await createExcerpt({
    content: '故事塑造了文明',
    sourceTitle: '人类简史',
    tags: '历史',
    note: '叙事视角',
  });
  await createExcerpt({
    content: '写作是思考',
    sourceTitle: '深度工作',
    tags: '写作',
  });

  const keyword = await getPage('/?q=%E4%B8%93%E6%B3%A8');
  assert.equal(keyword.response.status, 200);
  assert.match(keyword.html, /专注是一种稀缺能力/);
  assert.doesNotMatch(keyword.html, /故事塑造了文明/);

  const noteSearch = await getPage('/?q=%E7%BB%83%E4%B9%A0');
  assert.match(noteSearch.html, /专注是一种稀缺能力/);
  assert.doesNotMatch(noteSearch.html, /写作是思考/);

  const filtered = await getPage(`/?tag=${tagId('效率')}`);
  assert.match(filtered.html, /专注是一种稀缺能力/);
  assert.doesNotMatch(filtered.html, /故事塑造了文明/);

  const grouped = await getPage('/sources');
  assert.equal(grouped.response.status, 200);
  assert.match(grouped.html, /按来源查看/);
  assert.match(grouped.html, /source-group/);
  assert.match(grouped.html, /深度工作/);
  assert.match(grouped.html, /人类简史/);

  const detail = await getPage(`/excerpts/${one.id}`);
  assert.match(detail.html, /专注是一种稀缺能力/);
});

test('编辑摘录会更新字段并同步标签', async () => {
  const { id } = await createExcerpt({
    content: '原始内容',
    sourceTitle: '原始来源',
    tags: '旧标签',
    note: '原始笔记',
  });

  const response = await request(`/excerpts/${id}`, {
    method: 'POST',
    form: {
      content: '修改后的内容',
      sourceTitle: '修改后的来源',
      author: '新作者',
      location: '第 3 节',
      tags: '新标签, 另一个',
      note: '修改后的笔记',
    },
  });
  assert.equal(response.status, 302);

  const detail = await getPage(`/excerpts/${id}`);
  assert.match(detail.html, /修改后的内容/);
  assert.match(detail.html, /修改后的来源/);
  assert.match(detail.html, /#新标签/);
  assert.doesNotMatch(detail.html, /原始内容/);
  assert.doesNotMatch(detail.html, /旧标签/);

  const updated = ctx.repo.getActiveExcerpt(id);
  assert.equal(updated.tags.length, 2);
  assert.equal(ctx.repo.listUsedTags().some((tag) => tag.name === '旧标签'), false);
});

test('软删除、恢复和 30 天到期清理', async () => {
  const { id } = await createExcerpt({
    content: '会被删除的内容',
    sourceTitle: '回收站测试',
    tags: '临时',
  });

  const deleted = await request(`/excerpts/${id}/delete`, { method: 'POST' });
  assert.equal(deleted.status, 302);

  const home = await getPage('/');
  assert.doesNotMatch(home.html, /会被删除的内容/);

  const trash = await getPage('/trash');
  assert.match(trash.html, /会被删除的内容/);
  assert.match(trash.html, /恢复/);

  const restored = await request(`/excerpts/${id}/restore`, { method: 'POST' });
  assert.equal(restored.status, 302);
  const afterRestore = await getPage('/');
  assert.match(afterRestore.html, /会被删除的内容/);

  await request(`/excerpts/${id}/delete`, { method: 'POST' });
  const expiredAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
  ctx.db.prepare('UPDATE excerpts SET deleted_at = ? WHERE id = ?').run(expiredAt, id);

  const purgedTrash = await getPage('/trash');
  assert.equal(purgedTrash.response.status, 200);
  assert.equal(ctx.repo.getDeletedExcerpt(id), null);
  assert.equal(
    ctx.db.prepare("SELECT COUNT(*) AS count FROM tags WHERE name_key = '临时'").get().count,
    0,
  );
});

test('标签重命名、合并与重名冲突处理', async () => {
  const first = await createExcerpt({
    content: '第一条',
    sourceTitle: '标签测试',
    tags: '阅读, 方法',
  });
  await createExcerpt({
    content: '第二条',
    sourceTitle: '标签测试',
    tags: '阅读, 笔记',
  });

  const readingId = tagId('阅读');
  const methodId = tagId('方法');
  const notesId = tagId('笔记');

  let response = await request(`/tags/${readingId}/rename`, {
    method: 'POST',
    form: { name: '读书' },
  });
  assert.equal(response.status, 302);
  assert.equal(ctx.repo.getTagById(readingId).name, '读书');

  response = await request(`/tags/${notesId}/rename`, {
    method: 'POST',
    form: { name: '读书' },
  });
  assert.equal(response.status, 302);
  const tagsPage = await getPage('/tags');
  assert.match(tagsPage.html, /已存在/);
  assert.equal(ctx.repo.getTagById(notesId).name, '笔记');

  response = await request(`/tags/${methodId}/merge`, {
    method: 'POST',
    form: { targetTagId: String(readingId) },
  });
  assert.equal(response.status, 302);
  assert.equal(ctx.repo.getTagById(methodId), null);

  const detail = ctx.repo.getActiveExcerpt(first.id);
  assert.deepEqual(detail.tags.map((tag) => tag.name).sort(), ['读书']);
  assert.equal(ctx.repo.listUsedTags().find((tag) => tag.name === '读书').usage, 2);
});

test('Markdown 全量导出与单条纯文本导出', async () => {
  await createExcerpt({
    content: '专注是一种稀缺能力。\n第二行摘录。',
    sourceTitle: '深度工作',
    author: '卡尔·纽波特',
    location: 'P.128',
    tags: '阅读, 效率',
    note: '第一行笔记\n第二行笔记',
  });

  const markdown = await request('/export/markdown');
  const markdownBody = await markdown.text();
  assert.equal(markdown.status, 200);
  assert.match(markdown.headers.get('content-type'), /text\/markdown/);
  assert.match(markdown.headers.get('content-disposition'), /attachment/);
  assert.match(markdown.headers.get('content-disposition'), /filename\*=UTF-8''/);
  assert.match(markdownBody, /# 阅读摘录/);
  assert.match(markdownBody, /## 深度工作/);
  assert.match(markdownBody, /专注是一种稀缺能力。/);
  assert.match(markdownBody, /> 第一行笔记\n> 第二行笔记/);
  assert.match(markdownBody, /\*\*标签：\*\* (阅读、效率|效率、阅读)/);

  const single = await request('/excerpts/1/export');
  const singleBody = await single.text();
  assert.equal(single.status, 200);
  assert.match(single.headers.get('content-type'), /text\/plain/);
  assert.match(singleBody, /摘录内容：/);
  assert.match(singleBody, /> 第一行笔记\n> 第二行笔记/);
});

test('不存在的摘录返回友好 404 页面', async () => {
  const { response, html } = await getPage('/excerpts/999999');
  assert.equal(response.status, 404);
  assert.match(html, /没有找到/);
  assert.match(html, /回到摘录列表/);
});
