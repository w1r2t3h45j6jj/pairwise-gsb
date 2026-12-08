'use strict';

const {
  RETENTION_MS,
  normalizeTagName,
  tagKey,
  toLikePattern,
} = require('./util');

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

class ReadingRepository {
  constructor(db) {
    this.db = db;
  }

  _cutoff(now = new Date()) {
    return new Date(now.getTime() - RETENTION_MS).toISOString();
  }

  _cleanupOrphanTags() {
    this.db.prepare(`
      DELETE FROM tags
      WHERE NOT EXISTS (
        SELECT 1 FROM excerpt_tags et WHERE et.tag_id = tags.id
      )
    `).run();
  }

  purgeExpiredTrash(now = new Date()) {
    return this.db.transaction(() => {
      const result = this.db.prepare(`
        DELETE FROM excerpts
        WHERE deleted_at IS NOT NULL AND deleted_at < ?
      `).run(this._cutoff(now));

      if (result.changes > 0) this._cleanupOrphanTags();
      return result.changes;
    })();
  }

  _attachTags(rows) {
    if (rows.length === 0) return [];

    const placeholders = rows.map(() => '?').join(', ');
    const tagRows = this.db.prepare(`
      SELECT et.excerpt_id AS excerptId, t.id, t.name
      FROM excerpt_tags et
      JOIN tags t ON t.id = et.tag_id
      WHERE et.excerpt_id IN (${placeholders})
      ORDER BY t.name COLLATE NOCASE ASC, t.id ASC
    `).all(...rows.map((row) => row.id));

    const byExcerpt = new Map(rows.map((row) => [row.id, { ...row, tags: [] }]));
    for (const tagRow of tagRows) {
      byExcerpt.get(tagRow.excerptId)?.tags.push({
        id: tagRow.id,
        name: tagRow.name,
      });
    }

    return rows.map((row) => byExcerpt.get(row.id));
  }

  _queryActive({ q = '', tagId = null } = {}) {
    const conditions = ['e.deleted_at IS NULL'];
    const params = [];

    if (q) {
      const pattern = toLikePattern(q);
      conditions.push(`(
        e.content LIKE ? ESCAPE '\\'
        OR e.source_title LIKE ? ESCAPE '\\'
        OR COALESCE(e.note, '') LIKE ? ESCAPE '\\'
      )`);
      params.push(pattern, pattern, pattern);
    }

    if (tagId) {
      conditions.push(`
        EXISTS (
          SELECT 1
          FROM excerpt_tags et_filter
          WHERE et_filter.excerpt_id = e.id AND et_filter.tag_id = ?
        )
      `);
      params.push(tagId);
    }

    return this.db.prepare(`
      SELECT ${EXCERPT_COLUMNS}
      FROM excerpts e
      WHERE ${conditions.join(' AND ')}
      ORDER BY e.created_at DESC, e.id DESC
    `).all(...params);
  }

  listActiveExcerpts(filters = {}) {
    return this._attachTags(this._queryActive(filters));
  }

  getActiveExcerpt(id) {
    const row = this.db.prepare(`
      SELECT ${EXCERPT_COLUMNS}
      FROM excerpts e
      WHERE e.id = ? AND e.deleted_at IS NULL
    `).get(id);
    return row ? this._attachTags([row])[0] : null;
  }

  getDeletedExcerpt(id) {
    const row = this.db.prepare(`
      SELECT ${EXCERPT_COLUMNS}
      FROM excerpts e
      WHERE e.id = ? AND e.deleted_at IS NOT NULL
    `).get(id);
    return row ? this._attachTags([row])[0] : null;
  }

  listTrash(now = new Date()) {
    const rows = this.db.prepare(`
      SELECT ${EXCERPT_COLUMNS}
      FROM excerpts e
      WHERE e.deleted_at IS NOT NULL AND e.deleted_at >= ?
      ORDER BY e.deleted_at DESC, e.id DESC
    `).all(this._cutoff(now));
    return this._attachTags(rows);
  }

  getStats(now = new Date()) {
    const cutoff7Days = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();

    const totalExcerpts = this.db.prepare(`
      SELECT COUNT(*) AS count FROM excerpts WHERE deleted_at IS NULL
    `).get().count;

    const totalSources = this.db.prepare(`
      SELECT COUNT(DISTINCT source_title) AS count
      FROM excerpts
      WHERE deleted_at IS NULL
    `).get().count;

    const totalTags = this.db.prepare(`
      SELECT COUNT(DISTINCT t.id) AS count
      FROM tags t
      JOIN excerpt_tags et ON et.tag_id = t.id
      JOIN excerpts e ON e.id = et.excerpt_id
      WHERE e.deleted_at IS NULL
    `).get().count;

    const recentCount = this.db.prepare(`
      SELECT COUNT(*) AS count
      FROM excerpts
      WHERE deleted_at IS NULL AND created_at >= ?
    `).get(cutoff7Days).count;

    const topTags = this.db.prepare(`
      SELECT t.id, t.name, COUNT(DISTINCT e.id) AS usage
      FROM tags t
      JOIN excerpt_tags et ON et.tag_id = t.id
      JOIN excerpts e ON e.id = et.excerpt_id
      WHERE e.deleted_at IS NULL
      GROUP BY t.id, t.name
      ORDER BY usage DESC, t.name COLLATE NOCASE ASC
      LIMIT 3
    `).all();

    return { totalExcerpts, totalSources, totalTags, recentCount, topTags };
  }

  listUsedTags() {
    return this.db.prepare(`
      SELECT t.id, t.name, COUNT(DISTINCT e.id) AS usage
      FROM tags t
      JOIN excerpt_tags et ON et.tag_id = t.id
      JOIN excerpts e ON e.id = et.excerpt_id
      WHERE e.deleted_at IS NULL
      GROUP BY t.id, t.name
      ORDER BY usage DESC, t.name COLLATE NOCASE ASC
    `).all();
  }

  listTagSuggestions(limit = 20) {
    const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    return this.db.prepare(`
      SELECT t.id, t.name, COUNT(DISTINCT e.id) AS usage
      FROM tags t
      JOIN excerpt_tags et ON et.tag_id = t.id
      JOIN excerpts e ON e.id = et.excerpt_id
      WHERE e.deleted_at IS NULL
      GROUP BY t.id, t.name
      ORDER BY usage DESC, t.name COLLATE NOCASE ASC
      LIMIT ?
    `).all(safeLimit);
  }

  getTagById(id) {
    return this.db.prepare('SELECT id, name, name_key AS nameKey FROM tags WHERE id = ?').get(id) || null;
  }

  _getOrCreateTag(name, timestamp) {
    const normalized = normalizeTagName(name);
    const key = tagKey(normalized);
    if (!key) return null;

    const existing = this.db.prepare('SELECT id FROM tags WHERE name_key = ?').get(key);
    if (existing) return existing.id;

    const result = this.db.prepare(`
      INSERT INTO tags (name, name_key, created_at) VALUES (?, ?, ?)
    `).run(normalized, key, timestamp);
    return Number(result.lastInsertRowid);
  }

  _replaceExcerptTags(excerptId, tagNames, timestamp) {
    this.db.prepare('DELETE FROM excerpt_tags WHERE excerpt_id = ?').run(excerptId);

    const link = this.db.prepare(`
      INSERT OR IGNORE INTO excerpt_tags (excerpt_id, tag_id) VALUES (?, ?)
    `);
    const seen = new Set();

    for (const rawName of tagNames) {
      const name = normalizeTagName(rawName);
      const key = tagKey(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);

      const tagId = this._getOrCreateTag(name, timestamp);
      if (tagId) link.run(excerptId, tagId);
    }

    this._cleanupOrphanTags();
  }

  createExcerpt(data, tagNames, now = new Date()) {
    const timestamp = now.toISOString();

    return this.db.transaction(() => {
      const result = this.db.prepare(`
        INSERT INTO excerpts (
          content, source_title, author, location, note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        data.content,
        data.sourceTitle,
        data.author || null,
        data.location || null,
        data.note || null,
        timestamp,
        timestamp,
      );

      const excerptId = Number(result.lastInsertRowid);
      this._replaceExcerptTags(excerptId, tagNames, timestamp);
      return excerptId;
    })();
  }

  updateExcerpt(id, data, tagNames, now = new Date()) {
    const timestamp = now.toISOString();

    return this.db.transaction(() => {
      const result = this.db.prepare(`
        UPDATE excerpts
        SET content = ?, source_title = ?, author = ?, location = ?, note = ?, updated_at = ?
        WHERE id = ? AND deleted_at IS NULL
      `).run(
        data.content,
        data.sourceTitle,
        data.author || null,
        data.location || null,
        data.note || null,
        timestamp,
        id,
      );

      if (result.changes === 0) return false;
      this._replaceExcerptTags(id, tagNames, timestamp);
      return true;
    })();
  }

  softDeleteExcerpt(id, now = new Date()) {
    const result = this.db.prepare(`
      UPDATE excerpts
      SET deleted_at = ?
      WHERE id = ? AND deleted_at IS NULL
    `).run(now.toISOString(), id);
    return result.changes > 0;
  }

  restoreExcerpt(id, now = new Date()) {
    const result = this.db.prepare(`
      UPDATE excerpts
      SET deleted_at = NULL
      WHERE id = ? AND deleted_at IS NOT NULL AND deleted_at >= ?
    `).run(id, this._cutoff(now));
    return result.changes > 0;
  }

  purgeExcerpt(id) {
    return this.db.transaction(() => {
      const result = this.db.prepare(`
        DELETE FROM excerpts WHERE id = ? AND deleted_at IS NOT NULL
      `).run(id);
      if (result.changes > 0) this._cleanupOrphanTags();
      return result.changes > 0;
    })();
  }

  renameTag(id, newName) {
    const tag = this.getTagById(id);
    if (!tag) return { ok: false, reason: 'missing' };

    const name = normalizeTagName(newName);
    const key = tagKey(name);
    if (!key) return { ok: false, reason: 'invalid' };

    const duplicate = this.db.prepare(`
      SELECT id, name FROM tags WHERE name_key = ? AND id <> ?
    `).get(key, id);

    if (duplicate) {
      return { ok: false, reason: 'duplicate', existingName: duplicate.name };
    }

    this.db.prepare('UPDATE tags SET name = ?, name_key = ? WHERE id = ?')
      .run(name, key, id);

    return { ok: true, tag: { id, name } };
  }

  mergeTags(sourceId, targetId) {
    if (sourceId === targetId) return { ok: false, reason: 'same' };

    const source = this.getTagById(sourceId);
    const target = this.getTagById(targetId);
    if (!source || !target) return { ok: false, reason: 'missing' };

    this.db.transaction(() => {
      this.db.prepare(`
        INSERT OR IGNORE INTO excerpt_tags (excerpt_id, tag_id)
        SELECT excerpt_id, ? FROM excerpt_tags WHERE tag_id = ?
      `).run(targetId, sourceId);

      this.db.prepare('DELETE FROM excerpt_tags WHERE tag_id = ?').run(sourceId);
      this.db.prepare('DELETE FROM tags WHERE id = ?').run(sourceId);
    })();

    return {
      ok: true,
      sourceName: source.name,
      targetName: target.name,
    };
  }
}

module.exports = {
  ReadingRepository,
};
