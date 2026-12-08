# 拾页 · 个人阅读摘录管理工具

拾页是一个轻量的个人阅读摘录库。你可以记录读书或读文章时遇到的句子，附上来源、页码、标签和个人笔记，再通过搜索、标签筛选和按来源聚合，随时把它们重新找出来。

应用采用服务端渲染，无需前端框架，数据保存在本地 SQLite 文件中。

## 功能

- **摘录管理**：新增、查看、编辑、软删除、恢复和永久删除摘录。
- **完整字段**：摘录内容、来源标题、作者、页码/位置、多个标签、个人笔记、创建时间。
- **搜索与筛选**：关键词搜索摘录内容、来源标题和个人笔记；点击标签即可筛选。
- **按来源分组**：把同一本书或同一篇文章的摘录聚合查看。
- **标签管理**：查看标签使用次数，重命名标签（自动同步关联摘录），把标签 A 合并到标签 B。
- **导出**：
  - 全部摘录导出为 Markdown，按来源标题分组；
  - 单条摘录导出为纯文本；
  - 个人笔记以 `>` 引用块附在摘录内容下方。
- **统计概览**：总摘录数、总来源数、总标签数、最近 7 天新增、最常用的 3 个标签。
- **回收站**：软删除的摘录保留 30 天，可随时恢复；到期后自动清除。
- **响应式界面**：基于 Bootstrap 5 和自定义阅读风格，手机端可正常使用。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 运行时 | Node.js 18+ |
| Web 框架 | Express 4 |
| 数据库 | SQLite（`better-sqlite3` 同步 API） |
| 模板 | EJS 服务端渲染 |
| 样式 | Bootstrap 5（本地依赖，不依赖 CDN） |
| 会话提示 | `express-session` + 服务端 flash 消息 |

## 快速开始

```bash
# 1. 安装依赖
npm install

# 2. 启动
npm start
```

打开 <http://localhost:3000>。

也可以直接使用启动脚本（首次运行会自动安装依赖并创建数据目录）：

```bash
chmod +x start.sh
./start.sh
```

Windows PowerShell：

```powershell
npm install
npm start
```

要求 Node.js 18 或更高版本。首次启动会自动创建 `data/excerpts.db` 并完成建表。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | HTTP 端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DB_PATH` | `data/excerpts.db` | SQLite 数据库路径 |
| `SESSION_SECRET` | 本地开发默认值 | 会话签名密钥，部署时务必设置 |
| `NODE_ENV` | `development`（`start.sh` 默认设为 `production`） | 生产模式且未设置 `SESSION_SECRET` 时会打印提醒 |

示例：

```bash
PORT=8080 SESSION_SECRET="replace-with-a-long-random-string" npm start
```

## 使用说明

1. 点击「添加摘录」，填写必填的**摘录内容**和**来源标题**。
2. 标签用英文逗号或中文逗号分隔，例如：`心理学, 写作，认知科学`。标签名不区分大小写，已存在的标签会被复用。
3. 修改或删除已添加的摘录；删除后可在「回收站」恢复。
4. 点击卡片上的标签即可查看该标签下的所有摘录；首页顶部搜索框会搜索内容、来源和笔记。
5. 「按来源」页会把同一来源的摘录收拢在一个分组里。
6. 「导出」会下载全部摘录的 Markdown 文件；单条摘录可通过卡片、详情页的「导出」获取纯文本。

## 数据模型

```text
excerpts
  id             INTEGER PK
  content        TEXT NOT NULL       -- 摘录内容
  source_title   TEXT NOT NULL       -- 来源标题
  author         TEXT                -- 作者
  location       TEXT                -- 页码/位置
  note           TEXT                -- 个人笔记
  created_at     TEXT NOT NULL       -- ISO 时间
  updated_at     TEXT NOT NULL
  deleted_at     TEXT                -- 非空表示在回收站

tags
  id             INTEGER PK
  name           TEXT NOT NULL       -- 展示名称
  name_key       TEXT NOT NULL UNIQUE -- NFC + lowercase，保证不区分大小写唯一
  created_at     TEXT NOT NULL

excerpt_tags
  excerpt_id     INTEGER FK -> excerpts.id ON DELETE CASCADE
  tag_id         INTEGER FK -> tags.id ON DELETE CASCADE
  PRIMARY KEY (excerpt_id, tag_id)
```

软删除不会移除标签关联；永久删除或超过 30 天的自动清理会通过外键级联删除关联，并清理不再被任何摘录使用的空标签。

## 路由一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/` | 摘录列表、统计、搜索、标签筛选 |
| GET | `/sources` | 按来源标题分组 |
| GET | `/excerpts/new` | 新增表单 |
| POST | `/excerpts` | 创建摘录 |
| GET | `/excerpts/:id` | 摘录详情 |
| GET | `/excerpts/:id/edit` | 编辑表单 |
| POST | `/excerpts/:id` | 更新摘录 |
| POST | `/excerpts/:id/delete` | 软删除 |
| GET | `/excerpts/:id/export` | 导出单条纯文本 |
| GET | `/tags` | 标签列表与管理 |
| POST | `/tags/:id/rename` | 重命名标签 |
| POST | `/tags/:id/merge` | 合并标签 |
| GET | `/trash` | 回收站 |
| POST | `/excerpts/:id/restore` | 恢复摘录 |
| POST | `/excerpts/:id/purge` | 永久删除 |
| GET | `/export/markdown` | 导出全部 Markdown |

## 实现细节

- **参数化查询**：所有用户输入均通过 `better-sqlite3` 的占位符传入 SQL，不拼接用户值。唯一的动态 SQL 是 `IN (?, ?, …)` 占位符数量，不包含用户数据。
- **标签查重**：标签使用 `name_key`（NFC 规范化 + 小写）作为唯一键，因此 `Reading` 与 `reading` 会复用同一个标签；展示名称保留首次创建时的写法。
- **软删除保留期**：访问首页、标签页、回收站或导出时，以及服务启动时，会清理 `deleted_at` 超过 30 天的记录。
- **搜索**：使用 SQL `LIKE` 模糊匹配，并转义 `%`、`_`、`\` 通配符，三个搜索范围分别是内容、来源标题和个人笔记。
- **表单反馈**：成功操作使用 PRG（Post/Redirect/Get）模式并显示 flash 提示；校验失败返回 422 页面，列出错误且保留原输入。
- **错误处理**：路由异常统一进入错误中间件，返回友好的错误页；数据库失败不会把 SQL 或堆栈暴露给用户。
- **基础安全**：EJS 默认转义、参数化 SQL、CSP、`X-Content-Type-Options`、`X-Frame-Options`、SameSite 会话 Cookie。
- **下载文件名**：同时发送 ASCII 回退文件名和 RFC 5987 编码的中文文件名。

## 测试

```bash
npm test
```

测试使用 Node.js 内置的 `node:test`，每个用例创建独立的临时数据库和 HTTP 服务，覆盖：

- 空状态与统计；
- 必填校验、HTML 转义与标签大小写复用；
- 搜索、标签筛选、来源分组；
- 编辑与标签同步；
- 软删除、恢复和超期自动清理；
- 标签重命名、合并、重名冲突；
- Markdown / 纯文本导出；
- 404 错误页。

## 项目结构

```text
.
├── server.js               # 启动入口
├── start.sh                # 启动脚本
├── package.json
├── src/
│   ├── app.js              # Express 应用、路由、校验、错误处理
│   ├── database.js         # SQLite 连接与建表
│   ├── repository.js       # 参数化查询与业务数据访问
│   ├── exporters.js        # Markdown / 纯文本导出
│   └── util.js             # 标签规范化、日期、截断等工具
├── views/
│   ├── partials/           # 页头、页脚、摘录卡片
│   ├── index.ejs           # 首页
│   ├── sources.ejs         # 按来源查看
│   ├── excerpt-form.ejs    # 新增/编辑
│   ├── detail.ejs          # 详情
│   ├── tags.ejs            # 标签管理
│   ├── trash.ejs           # 回收站
│   └── error.ejs           # 错误页
├── public/
│   ├── css/app.css
│   └── js/app.js
├── tests/app.test.js
└── data/                   # SQLite 数据文件（运行时生成）
```

## 数据备份

数据全部保存在 `data/excerpts.db`（以及运行时的 `-wal` / `-shm` 文件）。备份时建议停止服务后复制整个 `data/` 目录，或者使用 SQLite 的在线备份能力。恢复时把数据库文件放回 `DB_PATH` 指定的位置后重启即可。

## 部署提示

这是一个面向个人使用的工具，**默认没有账号和鉴权系统**。若要部署到公网，请至少：

1. 在反向代理（Nginx、Caddy 等）之后运行，并添加登录或访问控制；
2. 设置随机且足够长的 `SESSION_SECRET`；
3. 使用 HTTPS，并把会话 Cookie 的 `secure` 属性改为 `true`；
4. 定期备份 `data/` 目录；
5. 单进程运行即可；SQLite 适合个人规模，不建议多实例共享同一数据库文件。

会话使用 `express-session` 默认的内存存储，进程重启后未读取的 flash 消息会丢失，不影响摘录数据。
