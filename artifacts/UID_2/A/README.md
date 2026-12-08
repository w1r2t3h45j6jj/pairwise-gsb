# 拾页 · 个人阅读摘录管理工具

一个用于记录、整理和重读读书摘录的服务端渲染 Web 应用。它把摘录、来源、标签和个人笔记放在一起，支持检索、按来源分组、标签管理与 Markdown / 纯文本导出。

## 功能一览

- **摘录管理**：新增、编辑、查看详情；删除采用软删除，可在回收站恢复。
- **列表与检索**：按创建时间倒序；关键词搜索覆盖摘录内容、来源标题和个人笔记；点击标签即可筛选。
- **按来源分组**：在首页切换「按来源」视图，同一本书/文章的摘录聚合展示。
- **标签管理**：标签按使用频率排序；支持重命名和合并，关联摘录同步更新。
- **导出**：
  - 所有摘录导出为 Markdown，按来源标题分组，个人笔记以 `>` 引用块附在摘录下方。
  - 单条摘录导出为纯文本。
- **统计概览**：总摘录数、来源数、标签数、近 7 天新增，以及最常使用的 3 个标签。
- **体验与响应式**：卡片式阅读布局、固定顶部搜索框、移动端适配、表单校验与明确的成功/失败提示。

## 技术栈

- Node.js 18+
- Express 4
- better-sqlite3（同步 SQLite API）
- EJS 服务端模板
- Bootstrap 5（本地依赖，不依赖 CDN）
- express-session（用于一次性操作反馈）

## 快速开始

```bash
npm install
npm start
```

打开 <http://localhost:3000>。

也可以直接使用启动脚本（首次运行会自动安装依赖）：

```bash
chmod +x start.sh
./start.sh
```

Windows PowerShell 中可执行：

```powershell
npm install
npm start
```

在 Git Bash 中也可以用 `bash start.sh` 启动。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | HTTP 服务端口 |
| `DATA_DIR` | `./data` | SQLite 数据文件目录 |
| `SESSION_SECRET` | 本地开发默认值 | 会话签名密钥，部署到共享环境时请务必设置 |

示例：

```bash
PORT=8080 DATA_DIR=./data SESSION_SECRET=change-this npm start
```

数据库文件会自动创建为 `data/reading-excerpts.db`（同时生成 WAL/SHM 文件）。首次启动无需手动建表。

## 使用说明

### 摘录字段

- **摘录内容**（必填，支持换行，最多 20,000 字符）
- **来源标题**（必填，书名或文章名，最多 200 字符）
- **作者**（选填）
- **页码 / 位置**（选填，如 `P.128`、`第 3 节`）
- **标签**（选填，逗号分隔，最多 20 个，单个标签最多 30 字符）
- **个人笔记**（选填，最多 10,000 字符）

### 标签规则

- 标签名不区分大小写。数据库保存规范化后的标签名用于唯一性判断；例如已有 `Reading`，再输入 `reading` 会直接复用原标签。
- 标签输入支持英文逗号 `,` 和中文逗号 `，`。
- 重命名标签时，如果新名称与已有标签重复，会提示使用「合并」功能。
- 合并标签会把原标签的全部摘录关联转移到目标标签，然后删除原标签。

### 回收站

- 删除摘录只写入 `deleted_at`，不会直接移除数据；标签和笔记保持原样。
- 回收站保留 30 天。超过保留期的数据会在服务启动、访问标签页/回收站时，以及服务运行期间每小时自动清理。
- 恢复摘录只会清除 `deleted_at`，不会改变原始创建时间和内容编辑时间。

## 主要路由

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/` | 摘录列表，支持 `q`、`tag`、`source`、`view=grouped` |
| GET | `/excerpts/new` | 新增摘录表单 |
| POST | `/excerpts` | 创建摘录 |
| GET | `/excerpts/:id` | 摘录详情 |
| GET | `/excerpts/:id/edit` | 编辑表单 |
| POST | `/excerpts/:id` | 更新摘录 |
| POST | `/excerpts/:id/delete` | 软删除摘录 |
| GET | `/tags` | 标签列表 |
| POST | `/tags/:id/rename` | 重命名标签 |
| POST | `/tags/:id/merge` | 合并标签 |
| GET | `/trash` | 回收站 |
| POST | `/trash/:id/restore` | 恢复摘录 |
| GET | `/export/markdown` | 导出全部摘录为 Markdown |
| GET | `/excerpts/:id/export.txt` | 导出单条摘录为纯文本 |
| GET | `/health` | 健康检查 |

## 数据模型

```text
excerpts
  id, content, source_title, author, location, note,
  created_at, updated_at, deleted_at

tags
  id, name, name_normalized, created_at

excerpt_tags
  excerpt_id, tag_id                 -- 复合主键，多对多关联
```

- `excerpt_tags.excerpt_id` / `tag_id` 均带外键和级联删除。
- 标签的 `name_normalized` 建有唯一索引，保证不区分大小写的标签唯一性。
- 列表、搜索、标签筛选和统计查询全部使用 `better-sqlite3` 预处理语句与参数绑定。
- 搜索使用 SQL `LIKE`，并对用户输入中的 `%`、`_`、`!` 做了转义，按普通关键词匹配。

## 项目结构

```text
.
├── server.js              # 启动入口、优雅关闭、定时清理
├── src/
│   ├── app.js             # Express 配置、路由、错误处理
│   ├── db.js              # SQLite 连接、PRAGMA、建表
│   ├── repository.js      # 所有数据访问（参数化查询）
│   ├── exporter.js        # Markdown / 纯文本导出与来源分组
│   └── utils.js           # 日期、标签、表单校验等工具
├── views/
│   ├── partials/          # header、footer、提示、摘录卡片
│   ├── index.ejs          # 首页与筛选/分组列表
│   ├── form.ejs           # 新增/编辑表单
│   ├── detail.ejs         # 摘录详情
│   ├── tags.ejs           # 标签管理
│   ├── trash.ejs          # 回收站
│   └── error.ejs          # 友好错误页
├── public/
│   ├── css/style.css
│   └── favicon.svg
├── data/                  # 运行时生成数据库（已加入 .gitignore）
├── package.json
├── start.sh
└── README.md
```

## 实现说明与约束

- 所有数据库访问集中在 `src/repository.js`，使用 prepared statement 和 `?` 占位符，不拼接用户输入。
- 表单在服务端做完整校验；校验失败返回 `422` 并保留用户输入，同时显示字段级错误。
- 标签复用、摘录创建/更新、标签合并等跨表操作使用 SQLite 事务。
- 数据库异常会由统一错误处理中间件记录日志，并展示友好的 500 页面。
- 导出内容使用 `Content-Disposition: attachment` 下载；Markdown 文件编码为 UTF-8。
- 应用面向本地单人使用，默认没有登录系统。若部署到公网，请自行增加认证、HTTPS 和反向代理层限流。
- 会话默认保存在内存中，服务重启后未读取的一次性提示会丢失，不影响摘录数据。
