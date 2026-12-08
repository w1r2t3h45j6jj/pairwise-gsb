'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const DEFAULT_DB_PATH = path.join(__dirname, '..', 'data', 'excerpts.db');

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS excerpts (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      content       TEXT NOT NULL,
      source_title  TEXT NOT NULL,
      author        TEXT,
      location      TEXT,
      note          TEXT,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL,
      deleted_at    TEXT
    );

    CREATE TABLE IF NOT EXISTS tags (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT NOT NULL,
      name_key    TEXT NOT NULL UNIQUE,
      created_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS excerpt_tags (
      excerpt_id  INTEGER NOT NULL REFERENCES excerpts(id) ON DELETE CASCADE,
      tag_id      INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (excerpt_id, tag_id)
    );

    CREATE INDEX IF NOT EXISTS idx_excerpts_active_created
      ON excerpts (deleted_at, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_excerpts_source
      ON excerpts (source_title);
    CREATE INDEX IF NOT EXISTS idx_excerpts_deleted
      ON excerpts (deleted_at);
    CREATE INDEX IF NOT EXISTS idx_excerpt_tags_tag
      ON excerpt_tags (tag_id);
  `);
}

function openDatabase(filename = process.env.DB_PATH || DEFAULT_DB_PATH) {
  if (filename !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
  }

  const db = new Database(filename);
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  if (filename !== ':memory:') {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
  }

  initSchema(db);
  return db;
}

module.exports = {
  DEFAULT_DB_PATH,
  initSchema,
  openDatabase,
};
