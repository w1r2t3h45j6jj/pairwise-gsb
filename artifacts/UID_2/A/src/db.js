'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', 'data');

fs.mkdirSync(dataDir, { recursive: true });

const databasePath = path.join(dataDir, 'reading-excerpts.db');
const db = new Database(databasePath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
  CREATE TABLE IF NOT EXISTS excerpts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    content TEXT NOT NULL,
    source_title TEXT NOT NULL,
    author TEXT,
    location TEXT,
    note TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT,
    deleted_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_excerpts_deleted_created
    ON excerpts (deleted_at, created_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_excerpts_source_title
    ON excerpts (source_title);

  CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    name_normalized TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS excerpt_tags (
    excerpt_id INTEGER NOT NULL,
    tag_id INTEGER NOT NULL,
    PRIMARY KEY (excerpt_id, tag_id),
    FOREIGN KEY (excerpt_id) REFERENCES excerpts (id) ON DELETE CASCADE,
    FOREIGN KEY (tag_id) REFERENCES tags (id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_excerpt_tags_tag
    ON excerpt_tags (tag_id);
`);

module.exports = db;
module.exports.databasePath = databasePath;
module.exports.dataDir = dataDir;
