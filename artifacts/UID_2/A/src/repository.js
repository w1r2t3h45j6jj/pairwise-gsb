'use strict';

const db = require('./db');
const { normalizeTagName } = require('./utils');

const EXCERPT_COLUMNS = `
  e.id,
  e.content,
  e.source_title AS sourceTitle,
  e.author,
  e.location,
  e.note,
  e.created_at AS createdAt,
  e.updated_at AS updatedAt,
  e.deleted_at AS deletedAt
`;

function likePattern(value) {
  return `%${String(value).replace(/[!%_]/g, '!$&')}%`;
}

function fetchTagsForExcerpts(ids) {
  const tagsByExcerpt = new Map();
  if (!ids.length) return tagsByExcerpt;

  // SQLite 的变量数量有限，分批读取标签，避免摘录数量较多时触及上限。
  const batchSize = 500;
  for (let offset = 0; offset < ids.length; offset += batchSize) {
    const batch = ids.slice(offset, offset + batchSize);
    const placeholders = batch.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT et.excerpt_id AS excerptId, t.id, t.name
         FROM excerpt_tags et
         JOIN tags t ON t.id = et.tag_id
         WHERE et.excerpt_id IN (${placeholders})
         ORDER BY t.name COLLATE NOCASE ASC, t.id ASC`
      )
      .all(...batch);

    for (const row of rows) {
      if (!tagsByExcerpt.has(row.excerptId)) tagsByExcerpt.set(row.excerptId, []);
      tagsByExcerpt.get(row.excerptId).push({ id: row.id, name: row.name });
    }
  }

  return tagsByExcerpt;
}

function attachTags(excerpts) {
  const ids = excerpts.map((excerpt) => excerpt.id);
  const tagsByExcerpt = fetchTagsForExcerpts(ids);
  return excerpts.map((excerpt) => ({
    ...excerpt,
    tags: tagsByExcerpt.get(excerpt.id) || [],
  }));
}

function listExcerpts(filters = {}) {
  const conditions = ['e.deleted_at IS NULL'];
  const params = [];
  const q = typeof filters.q === 'string' ? filters.q.trim() : '';
  const tag = typeof filters.tag === 'string' ? filters.tag.trim() : '';
  const source = typeof filters.source === 'string' ? filters.source.trim() : '';

  if (q) {
    const pattern = likePattern(q);
    conditions.push(
      `(e.content LIKE ? ESCAPE '!'
        OR e.source_title LIKE ? ESCAPE '!'
        OR COALESCE(e.note, '') LIKE ? ESCAPE '!')`
    );
    params.push(pattern, pattern, pattern);
  }

  if (tag) {
    conditions.push(
      `EXISTS (
        SELECT 1
        FROM excerpt_tags et
        JOIN tags t ON t.id = et.tag_id
        WHERE et.excerpt_id = e.id AND t.name_normalized = ?
      )`
    );
    params.push(normalizeTagName(tag));
  }

  if (source) {
    conditions.push('e.source_title = ?');
    params.push(source);
  }

  const rows = db
    .prepare(
      `SELECT ${EXCERPT_COLUMNS}
       FROM excerpts e
       WHERE ${conditions.join(' AND ')}
       ORDER BY e.created_at DESC, e.id DESC`
    )
    .all(...params);

  return attachTags(rows);
}

function getExcerptById(id, { includeDeleted = false } = {}) {
  const condition = includeDeleted ? '' : 'AND e.deleted_at IS NULL';
  const row = db
    .prepare(
      `SELECT ${EXCERPT_COLUMNS}
       FROM excerpts e
       WHERE e.id = ? ${condition}`
    )
    .get(id);

  if (!row) return null;

  const tags = fetchTagsForExcerpts([row.id]).get(row.id) || [];
  return { ...row, tags };
}

function listTrash() {
  const rows = db
    .prepare(
      `SELECT ${EXCERPT_COLUMNS}
       FROM excerpts e
       WHERE e.deleted_at IS NOT NULL
       ORDER BY e.deleted_at DESC, e.id DESC`
    )
    .all();
  return attachTags(rows);
}

function ensureTag(tag, createdAt) {
  const existing = db
    .prepare('SELECT id, name FROM tags WHERE name_normalized = ?')
    .get(tag.normalized);
  if (existing) return existing;

  const info = db
    .prepare('INSERT INTO tags (name, name_normalized, created_at) VALUES (?, ?, ?)')
    .run(tag.name, tag.normalized, createdAt);
  return { id: Number(info.lastInsertRowid), name: tag.name };
}

const createExcerptTransaction = db.transaction((values, tags, createdAt) => {
  const info = db
    .prepare(
      `INSERT INTO excerpts
        (content, source_title, author, location, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      values.content,
      values.sourceTitle,
      values.author || null,
      values.location || null,
      values.note || null,
      createdAt
    );

  const excerptId = Number(info.lastInsertRowid);
  const insertLink = db.prepare(
    'INSERT OR IGNORE INTO excerpt_tags (excerpt_id, tag_id) VALUES (?, ?)'
  );

  for (const tag of tags) {
    const tagRow = ensureTag(tag, createdAt);
    insertLink.run(excerptId, tagRow.id);
  }

  return excerptId;
});

function createExcerpt(values, tags) {
  return createExcerptTransaction(values, tags, new Date().toISOString());
}

const updateExcerptTransaction = db.transaction((id, values, tags, updatedAt) => {
  const info = db
    .prepare(
      `UPDATE excerpts
       SET content = ?,
           source_title = ?,
           author = ?,
           location = ?,
           note = ?,
           updated_at = ?
       WHERE id = ? AND deleted_at IS NULL`
    )
    .run(
      values.content,
      values.sourceTitle,
      values.author || null,
      values.location || null,
      values.note || null,
      updatedAt,
      id
    );

  if (info.changes === 0) return false;

  db.prepare('DELETE FROM excerpt_tags WHERE excerpt_id = ?').run(id);
  const insertLink = db.prepare(
    'INSERT OR IGNORE INTO excerpt_tags (excerpt_id, tag_id) VALUES (?, ?)'
  );

  for (const tag of tags) {
    const tagRow = ensureTag(tag, updatedAt);
    insertLink.run(id, tagRow.id);
  }

  return true;
});

function updateExcerpt(id, values, tags) {
  return updateExcerptTransaction(id, values, tags, new Date().toISOString());
}

function softDeleteExcerpt(id) {
  const info = db
    .prepare(
      `UPDATE excerpts
       SET deleted_at = ?
       WHERE id = ? AND deleted_at IS NULL`
    )
    .run(new Date().toISOString(), id);
  return info.changes > 0;
}

function restoreExcerpt(id) {
  const info = db
    .prepare(
      `UPDATE excerpts
       SET deleted_at = NULL
       WHERE id = ?
         AND deleted_at IS NOT NULL
         AND datetime(deleted_at) >= datetime('now', '-30 days')`
    )
    .run(id);
  return info.changes > 0;
}

function purgeExpiredExcerpts() {
  const info = db
    .prepare(
      `DELETE FROM excerpts
       WHERE deleted_at IS NOT NULL
         AND datetime(deleted_at) < datetime('now', '-30 days')`
    )
    .run();
  return info.changes;
}

function listTagsWithCounts() {
  return db
    .prepare(
      `SELECT t.id, t.name, COUNT(e.id) AS excerptCount
       FROM tags t
       JOIN excerpt_tags et ON et.tag_id = t.id
       JOIN excerpts e ON e.id = et.excerpt_id AND e.deleted_at IS NULL
       GROUP BY t.id, t.name
       ORDER BY excerptCount DESC, t.name COLLATE NOCASE ASC`
    )
    .all();
}

function getTagById(id) {
  return db.prepare('SELECT id, name, name_normalized AS nameNormalized FROM tags WHERE id = ?').get(id);
}

function findTagByNormalizedName(normalized) {
  return db
    .prepare('SELECT id, name FROM tags WHERE name_normalized = ?')
    .get(normalized);
}

function renameTag(id, name, normalized) {
  const info = db
    .prepare('UPDATE tags SET name = ?, name_normalized = ? WHERE id = ?')
    .run(name, normalized, id);
  return info.changes > 0;
}

const mergeTagsTransaction = db.transaction((sourceId, targetId) => {
  const source = db.prepare('SELECT id, name FROM tags WHERE id = ?').get(sourceId);
  const target = db.prepare('SELECT id, name FROM tags WHERE id = ?').get(targetId);
  if (!source || !target || source.id === target.id) return null;

  const sourceCount = db
    .prepare('SELECT COUNT(*) AS linkCount FROM excerpt_tags WHERE tag_id = ?')
    .get(sourceId).linkCount;

  db.prepare(
    `INSERT OR IGNORE INTO excerpt_tags (excerpt_id, tag_id)
     SELECT excerpt_id, ? FROM excerpt_tags WHERE tag_id = ?`
  ).run(targetId, sourceId);

  db.prepare('DELETE FROM excerpt_tags WHERE tag_id = ?').run(sourceId);
  db.prepare('DELETE FROM tags WHERE id = ?').run(sourceId);

  return { sourceName: source.name, targetName: target.name, sourceCount };
});

function mergeTags(sourceId, targetId) {
  return mergeTagsTransaction(sourceId, targetId);
}

function getStats() {
  const totals = db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM excerpts WHERE deleted_at IS NULL) AS totalExcerpts,
        (SELECT COUNT(DISTINCT source_title) FROM excerpts WHERE deleted_at IS NULL) AS totalSources,
        (SELECT COUNT(DISTINCT et.tag_id)
           FROM excerpt_tags et
           JOIN excerpts e ON e.id = et.excerpt_id
           WHERE e.deleted_at IS NULL) AS totalTags,
        (SELECT COUNT(*)
           FROM excerpts
           WHERE deleted_at IS NULL
             AND datetime(created_at) >= datetime('now', '-7 days')) AS recentWeek`
    )
    .get();

  const topTags = db
    .prepare(
      `SELECT t.name, COUNT(e.id) AS usageCount
       FROM tags t
       JOIN excerpt_tags et ON et.tag_id = t.id
       JOIN excerpts e ON e.id = et.excerpt_id AND e.deleted_at IS NULL
       GROUP BY t.id, t.name
       ORDER BY usageCount DESC, t.name COLLATE NOCASE ASC
       LIMIT 3`
    )
    .all();

  return { ...totals, topTags };
}

module.exports = {
  createExcerpt,
  findTagByNormalizedName,
  getExcerptById,
  getStats,
  getTagById,
  listExcerpts,
  listTagsWithCounts,
  listTrash,
  mergeTags,
  purgeExpiredExcerpts,
  renameTag,
  restoreExcerpt,
  softDeleteExcerpt,
  updateExcerpt,
};
