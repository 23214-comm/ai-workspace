# AI 对话工作台

基于 **Vue 3 + TypeScript** 的大模型流式对话应用。前端不直接持有密钥：请求先发给自建的 Node 服务端代理，再由代理转发到大模型接口，响应以 SSE 逐字回传前端渲染。

## 技术栈

| 类别      | 选型                              |
| --------- | --------------------------------- |
| 框架      | Vue 3.5（`<script setup>`）       |
| 语言      | TypeScript                        |
| 构建      | Vite                              |
| 后端      | Node.js 原生 `http`（无框架）     |
| 流式协议  | SSE（Server-Sent Events）         |
| 模型      | 智谱 GLM-4-Flash                  |
| 本地存储  | localStorage                      |

## 功能清单

- **流式对话**：逐 token 渲染，首字延迟低，不需要等整段生成完
- **停止生成**：随时中断，已输出内容保留，气泡标记为「已停止」
- **多会话**：新建、切换、删除会话，历史消息存入 localStorage
- **状态区分**：正常结束 / 用户中断 / 请求异常三种收尾，分别渲染不同 UI
- **密钥安全**：API Key 只存在于服务端 `.env`，不下发到浏览器

## 关键设计

### 1. SSE 双层缓冲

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
    // 解析 JSON，取出 delta
  }
}
```

- `{ stream: true }` 告诉解码器「这不是最后一块」，不完整的多字节字符会被扣在内部，避免中文被 chunk 边界切出乱码
- `parts.pop()` 保留半帧，防止一次网络包只切到一半 JSON

### 2. 停止生成的双端清理

用户点「停止」时，两边的连接都要断开，否则上游还在生成、白白消耗额度：

```js
// 前端：中断 fetch
controller.abort()

// 后端：客户端断开时，同步中断上游请求
res.on('close', () => {
  if (!finished) upstreamController.abort()
})
```

### 3. API Key 不落前端

```
浏览器 ──POST /api/chat──▶ Node 代理 ──Bearer Key──▶ 智谱
```

前端代码与打包产物中都不含 Key，`server/index.js` 从 `process.env.ZHIPU_API_KEY` 读取。

### 4. 流式更新定位到目标气泡

流式回调里不能直接用原始对象，必须从响应式数组里取回目标消息再赋值，否则改的是普通对象，视图不更新：

```js
const bubble = target[target.length - 1]
bubble.content += delta
```

## 目录结构

```
项目二_ds/
├── server/
│   └── index.js          # 服务端代理：读 body、调上游、转发 SSE
├── src/
│   ├── App.vue           # 对话界面：会话管理、流式读流、停止生成
│   ├── main.ts
│   └── style.css
├── index.html
├── vite.config.ts        # /api 代理到 localhost:3001
└── package.json
```

## 本地运行

需要两个终端。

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

## 接口

| 方法 | 路径        | 说明                                  |
| ---- | ----------- | ------------------------------------- |
| POST | `/api/chat` | 入参 `{ messages }`，返回 SSE 流      |
| GET  | `/health`   | 保活探针，返回 `ok`                   |

## 已知限制

- 消息目前为纯文本渲染，Markdown 与代码高亮待接入
- 多会话同时发请求时，`controller` 与 `loading` 尚未按会话隔离
- 未做消息重试与失败续传
