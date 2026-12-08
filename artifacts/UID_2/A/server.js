'use strict';

const { createApp } = require('./src/app');
const db = require('./src/db');
const repository = require('./src/repository');

const port = Number(process.env.PORT) || 3000;
const app = createApp();

repository.purgeExpiredExcerpts();

const server = app.listen(port, () => {
  console.log(`阅读摘录已启动：http://localhost:${port}`);
  console.log(`数据库文件：${db.databasePath}`);
});

const purgeTimer = setInterval(() => {
  try {
    const removed = repository.purgeExpiredExcerpts();
    if (removed > 0) {
      console.log(`已自动清理 ${removed} 条超过 30 天保留期的回收站摘录。`);
    }
  } catch (error) {
    console.error('自动清理回收站失败：', error);
  }
}, 60 * 60 * 1000);
purgeTimer.unref();

function shutdown(signal) {
  console.log(`收到 ${signal}，正在关闭服务...`);
  clearInterval(purgeTimer);
  server.close(() => {
    try {
      db.close();
    } catch (error) {
      console.error('关闭数据库失败：', error);
    }
    process.exit(0);
  });

  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

module.exports = server;
