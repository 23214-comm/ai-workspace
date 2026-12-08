# AI 对话工作台

基于 **Vue 3 + TypeScript** 的大模型流式对话应用，支持 **Function Calling（工具调用）**。前端不直接持有密钥：请求先发给自建的 Node 服务端代理，再由代理转发到大模型接口，响应以 SSE 逐字回传前端渲染。

## 演示

[B 站 · AI 对话工作台演示](https://www.bilibili.com/video/BV19NkZzVEC7/)

## 技术栈

| 类别     | 选型                                      |
| -------- | ----------------------------------------- |
| 框架     | Vue 3.5（`<script setup>`）               |
| 语言     | TypeScript                                |
| 构建     | Vite                                      |
| 后端     | Node.js 原生 `http`（无框架）             |
| 流式协议 | SSE（Server-Sent Events）                 |
| 模型     | 智谱 GLM-5.3-FlashX                       |
| 渲染     | markdown-it + highlight.js + DOMPurify    |
| 本地存储 | localStorage                              |

## 功能清单

- **流式对话**：逐 token 渲染，首字延迟低，不需要等整段生成完
- **Function Calling**：模型按需调用本地工具（示例为 `get_current_time`），工具结果回填后由模型组织最终回答
- **Markdown 渲染**：标题、列表、表格、代码块，代码块按语言高亮
- **代码块一键复制**：事件委托处理动态 DOM，流式未闭合的代码块不显示复制按钮
- **停止生成**：随时中断，已输出内容保留，气泡标记为「已停止」
- **重新生成**：删除该轮提问及其后的消息，把提问放回输入框重新发送
- **多会话**：新建、切换、删除会话，历史消息存入 localStorage，生成状态按会话隔离
- **状态区分**：正常结束 / 用户中断 / 请求异常三种收尾，分别渲染不同 UI
- **密钥安全**：API Key 只存在于服务端 `.env`，不下发到浏览器

## 关键设计

### 1. Function Calling 的一轮链路

一次带工具的问答最多请求模型 3 次：

```
带 tools 请求 ──▶ 模型返回 tool_calls（不直接回答）
             ──▶ 本地执行工具，push 一条 role: 'tool' 的消息
             ──▶ 带上工具结果再请求 ──▶ 模型输出最终回答
```

- `tool_calls` 在流式响应里是**分段到达**的，按 `index` 把 `name` 和 `arguments` 用 `+=` 拼完再 `JSON.parse`
- 工具结果消息必须带 `tool_call_id`，模型靠它把结果和当初的调用对上
- 最多 3 轮，防止模型反复调用工具造成死循环和额度失控
- 工具名走白名单，参数解析包在 `try/catch` 里，异常时把错误文本作为工具结果回给模型

### 2. SSE 双层缓冲

网络层传来的是**字节块**，业务层要的是**一条条事件**，中间隔了两层：

```js
const decoder = new TextDecoder()

// 第一层：字节 → 文本
const text = decoder.decode(value, { stream: true })

// 第二层：文本 → 事件
buffer += text
const parts = buffer.split('\n\n')
buffer = parts.pop() ?? ''      // 最后一段可能是半帧，留到下次
for (const part of parts) {
  if (part.startsWith('data: ')) {
    const data = part.slice(6)
    // 解析 JSON，取出 delta / tool_calls
  }
}
```

- `{ stream: true }` 告诉解码器「这不是最后一块」，不完整的多字节字符会被扣在内部，避免中文被 chunk 边界切出乱码
- `parts.pop()` 保留半帧，防止一次网络包只切到一半 JSON
- `\n` 是行结束符，`\n\n` 是事件结束符；一条事件可能有多行 `data:`，所以必须按空行切

### 3. 停止生成的双端清理

用户点「停止」时，两边的连接都要断开，否则上游还在生成、白白消耗额度：

```js
// 前端：中断 fetch
controller.abort()

// 后端：客户端断开时，同步中断上游请求
res.on('close', () => {
  if (!res.writableEnded) controller.abort()
})
```

每个会话持有独立的 `AbortController`，切走会话不会影响另一个会话的生成。

### 4. API Key 不落前端

```
浏览器 ──POST /api/chat──▶ Node 代理 ──Bearer Key──▶ 智谱
```

前端代码与打包产物中都不含 Key，`server/index.js` 从 `process.env.ZHIPU_API_KEY` 读取。

### 5. Markdown 渲染与 XSS

- assistant 消息走 `markdown-it` 渲染，再经 `DOMPurify.sanitize` 清洗后用 `v-html` 插入
- user 消息用 `{{ }}` 插值渲染，自动转义，配 `white-space: pre-wrap` 保留换行；用户输入不可信，不走 `v-html`
- `v-html` 会整体替换 DOM，所以复制按钮用**事件委托**挂在消息容器上，按钮常驻而不是每次流式更新重建

### 6. 数据模型

```ts
interface Message {
  id: string
  role: 'user' | 'assistant' | 'tool'
  content: string
  status?: 'streaming' | 'done' | 'stopped' | 'error'
  toolCalls?: ToolCall[]   // assistant 消息持有
  toolCallId?: string      // tool 消息持有，与 toolCalls[].id 对应
}
```

前端统一用驼峰，发请求时转成接口要求的 `tool_calls` / `tool_call_id`。

## 目录结构

```
项目二_ds/
├── server/
│   └── index.js               # 服务端代理：读 body、调上游、转发 SSE
├── src/
│   ├── App.vue                # 会话管理、多轮工具循环、流式读流、停止/重新生成
│   ├── components/
│   │   ├── Sidebar.vue        # 会话列表
│   │   ├── ChatInput.vue      # 输入框与发送/停止按钮
│   │   └── MessageList.vue    # 消息渲染、Markdown、代码块复制、按轮合并气泡
│   ├── types.ts               # Message / Session / ToolCall 类型
│   ├── main.ts
│   └── style.css
├── index.html
├── vite.config.ts             # /api 代理到 localhost:3001
└── package.json
```

## 本地运行

需要两个终端，Node 18+（服务端使用原生 `fetch`）。

**1. 配置环境变量**

在项目根目录新建 `.env`：

```
ZHIPU_API_KEY=你的智谱 API Key
PORT=3001
```

**2. 启动后端**

```powershell
npm run server
```

**3. 启动前端**

```powershell
npm run dev
```

打开终端提示的地址（默认 `http://localhost:5173`）。前端 `/api` 请求由 Vite 代理转发到 `http://localhost:3001`。

**4. 构建**

```powershell
npm run build
```

## 部署

- **后端（Render）**：Build Command 用 `npm install --omit=dev`，Start Command 用 `node server/index.js`，环境变量配 `ZHIPU_API_KEY`。免费实例 15 分钟无访问会休眠，首次访问需冷启动
- **前端（Vercel）**：环境变量配 `VITE_API_BASE` 为后端地址；后端已放开 CORS
- **保活**：`GET /health` 为探针，可接 UptimeRobot 定时 ping 减少冷启动

## 接口

| 方法 | 路径        | 说明                                                        |
| ---- | ----------- | ----------------------------------------------------------- |
| POST | `/api/chat` | 入参 `{ messages, tools? }`，返回 SSE 流                    |
| GET  | `/health`   | 保活探针，返回 `ok`                                         |

SSE 事件类型：

| 事件              | 说明                       |
| ----------------- | -------------------------- |
| `{ delta }`       | 一段文本增量               |
| `{ tool_calls }`  | 工具调用的分段数据         |
| `{ finish_reason }` | 结束原因（`tool_calls` / `stop`） |
| `[DONE]`          | 流结束标记                 |

## 已知限制

- 未做消息重试与失败续传
- 历史消息整体存 localStorage，超长会话可能触及 5MB 上限
- 工具只有 `get_current_time` 一个示例
- 免费部署实例休眠后首次访问需等待冷启动
