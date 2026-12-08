'use strict';

const { openDatabase } = require('./src/database');
const { ReadingRepository } = require('./src/repository');
const { createApp } = require('./src/app');

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';

if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET) {
  console.warn('[shiyue] 警告：生产环境建议设置 SESSION_SECRET 环境变量。');
}

let db;
try {
  db = openDatabase();
  const repo = new ReadingRepository(db);
  const removed = repo.purgeExpiredTrash();
  if (removed > 0) {
    console.log(`[shiyue] 已自动清除 ${removed} 条超过 30 天的回收站摘录。`);
  }
} catch (error) {
  console.error('[shiyue] 数据库初始化失败：', error);
  process.exit(1);
}

const app = createApp(db);
const server = app.listen(port, host, () => {
  console.log(`拾页已启动：http://localhost:${port}`);
});

server.on('error', (error) => {
  console.error('[shiyue] 服务启动失败：', error);
  db.close();
  process.exit(1);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[shiyue] 收到 ${signal}，正在关闭服务……`);

  server.close(() => {
    try {
      db.close();
    } catch (error) {
      console.error('[shiyue] 关闭数据库失败：', error);
    }
    process.exit(0);
  });

  setTimeout(() => {
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
