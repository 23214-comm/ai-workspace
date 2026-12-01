<template>
  <div class="app">
    <!-- 左侧：会话列表 -->
    <aside class="sidebar">
      <div class="sidebar-header">
        <span class="logo">AI 对话工作台</span>
        <button class="new-chat" @click="addSession">＋ 新建</button>
      </div>

      <ul class="session-list">
        <li v-for="item in sessions" :key="item.id" class="session-item" :class="{ active: item.id === currentId }"
          @click="switchSession(item.id)">
          <span class="session-title">{{ item.title }}</span>
          <button class="session-del" @click.stop="removeSession(item.id)">×</button>
        </li>
      </ul>
    </aside>

    <!-- 右侧：对话区 -->
    <main class="chat">
      <header class="chat-header">对话模式</header>

      <div class="messages" ref="messagesEl">
        <div v-for="item in messages" class="message" :class="item.role" :key="item.id">
          <div class="md-body" v-html="renderMd(item.content)"></div>
          <div v-if="item.status === 'streaming' && !item.content" class="msg-hint">正在思考…</div>
          <div v-if="item.status === 'stopped'" class="msg-hint">已停止</div>
          <div v-if="item.status === 'error'" class="msg-hint is-error">请求失败</div>
        </div>
      </div>

      <div v-if="errorMsg" class="error-tip">{{ errorMsg }}</div>

      <footer class="composer">
        <textarea v-model="input" class="composer-input" rows="2" placeholder="输入内容，Enter 发送（Shift + Enter 换行）"
          @keydown.enter="onEnter"></textarea>
        <button v-if="!isGenerating" class="composer-send" @click="send">发送</button>
        <button v-else class="composer-send" @click="stop">取消</button>
      </footer>
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, nextTick, computed, onMounted } from 'vue'
import MarkdownIt from 'markdown-it'
import DOMPurify from 'dompurify'
import hljs from 'highlight.js'
import 'highlight.js/styles/atom-one-light.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/700.css'

//  ============ 0. 接口 ============
// 一条消息长什么样
interface Message {
  id: string                                  // 唯一标识，给 v-for 的 :key 用，避免复用错 DOM
  role: 'user' | 'assistant'                  // 谁说的，决定气泡靠左还是靠右
  content: string                             // 文字内容，流式时会被一段一段追加
  status: 'streaming' | 'done' | 'stopped' | 'error'     // 只给 UI 用（比如显示光标/禁用按钮），不影响请求逻辑
}

// 一个会话长什么样
interface Session {
  id: string
  title: string           // 左侧列表显示的文字
  messages: Message[]
  updatedAt: number       // 最后更新时间
}

// 后端地址：本地留空走 Vite 代理，线上在环境变量里填 Render 域名
const API_BASE = import.meta.env.VITE_API_BASE ?? ''

// ============ 1. 状态 ============

// 输入框里的内容，v-model 双向绑定到 textarea
const input = ref<string>('')

// 是否正在生成，控制按钮状态
const generatingIds = ref<Set<string>>(new Set())
const isGenerating = computed(() => generatingIds.value.has(currentId.value))

// 控制器。每次发新请求都要重新 new，不能复用
const controllers = new Map<string, AbortController>()

// 所有会话
const sessions = ref<Session[]>([])

// 当前打开的会话 id
const currentId = ref('')

// 当前会话
const currentSession = computed(() => sessions.value.find((item) => item.id === currentId.value))

// 当前会话的全部消息。send 里的 messages.value.push 改的就是 sessions 里那个数组
const messages = computed(() => {
  const s = currentSession.value
  return s ? s.messages : []
})

// 会话本地存储的键名
const STORAGE_KEY = 'ai-chat-workbench-sessions'

// 全局错误提示。不进 messages 数组，否则下次请求会把它当历史发给模型
const errorMsg = ref('')

// 消息容器，用于滚动到底部
const messagesEl = ref<HTMLDivElement | null>(null)

const md: InstanceType<typeof MarkdownIt> = new MarkdownIt({
  highlight(str: string, lang: string): string {
    if (lang && hljs.getLanguage(lang)) {
      try {
        return `<pre class="hljs"><code>${hljs.highlight(str, { language: lang }).value}</code></pre>`
      } catch { /* 忽略 */ }
    }
    // 没写语言或语言不支持，原样转义输出
    return `<pre class="hljs"><code>${md.utils.escapeHtml(str)}</code></pre>`
  }
})
const renderMd = (text: string) => DOMPurify.sanitize(md.render(text))

// randomUUID 只在安全上下文（https / localhost）可用，局域网 http 访问时兜底
const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`


// 只新建一个空会话，不放进列表
const makeSession = (): Session => ({
  id: uid(),
  title: '新会话',
  messages: [],
  updatedAt: Date.now()
})

// 初始化会话列表：有存档就用存档，没有就建一个空会话
const initSessions = () => {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (raw) {
    try {
      const saved = JSON.parse(raw) as { sessions: Session[]; currentId: string }
      if (saved.sessions && saved.sessions.length > 0) {
        sessions.value = saved.sessions

        // 刷新前没跑完的流，重新加载后不可能还在生成
        saved.sessions.forEach((s) => {
          s.messages.forEach((m) => {
            if (m.status === 'streaming') m.status = 'stopped'
          })
        })

        // currentId 是外部数据里的引用，可能指向已经不存在的会话
        const exists = saved.sessions.some((s) => s.id === saved.currentId)
        currentId.value = exists ? saved.currentId : saved.sessions[0].id
        return                     // 恢复成功就结束
      }
    } catch {
    }
  }
  // 本地存储是空的，新建一个空会话
  const s = makeSession()
  sessions.value = [s]
  currentId.value = s.id
}

initSessions()

// 打开页面时直接定位到当前会话的最新消息，而不是停在顶部
onMounted(() => {
  scrollToBottom()
})

// 发送按钮的点击事件
const send = async () => {
  // 生成中不允许再发。Enter 是按钮之外的新入口，只能在这里拦
  if (isGenerating.value) return

  // 每次发送前清掉上一次的错误
  errorMsg.value = ''

  // 本次请求锁定的目标数组和会话，切换会话不影响它们
  let target: Message[] = []
  let session: Session | undefined

  // 正在生成的那条助手消息。null 表示空气泡还没建，catch 里就没有对象可标记
  let bubble: Message | null = null

  try {
    // trim 去掉首尾空白，防止只发一堆空格
    const text = input.value.trim()
    if (text === '') {
      return                                    // 空消息直接退出，不发请求
    }

    target = messages.value
    session = currentSession.value

    // 先 push 用户消息，再发请求
    // 原因：① 用户点完立刻看到自己的话，不用等网络；② 模型是无状态的，请求里要带完整上下文，包括这一条
    target.push({
      id: uid(),                  // 浏览器内置的 UUID 生成器，保证 id 不重复
      role: 'user',
      content: text,
      status: 'done'
    })

    // 第一次说话时，用这句话给会话起个名字
    if (session && session.title === '新会话') {
      session.title = text
    }
    // 清空输入框，让用户可以继续打字
    input.value = ''

    // 消息入列后强制回到底部，否则新增的高度会把 autoScroll 的「在底部」判定撑破
    scrollToBottom()

    // 先建空气泡，再发请求。
    // 后端要等上游模型吐出第一个字才回响应头，所以 fetch 会一直挂到「首字时刻」；
    // 如果等 fetch 返回再建气泡，「正在思考」只有几十毫秒，根本看不见
    target.push({
      id: uid(),
      role: 'assistant',
      content: '',
      status: 'streaming'
    })

    // 从数组里取回刚 push 的那条，拿到的是 Vue 的响应式代理。
    // 不能直接用 push 进去的原始对象：改原始对象不经过代理，界面不会重新渲染
    bubble = target[target.length - 1]

    // 空气泡出现也是新内容，跟着滚一下
    scrollToBottom()

    // 每次发送都换一个新控制器，不能复用
    const ctrl = new AbortController()

    if (session) {
      controllers.set(session.id, ctrl)

      // 进入生成状态：模板里按钮会变成「停止」
      generatingIds.value.add(session.id)
    }

    // 第一个 await：等到「响应头」到达（status、headers 有了，body 还没开始读）
    // body 里传的是整个 target，不是 input —— 因为模型不记事，每次都得把历史全带上
    // JSON.stringify 是必须的：body 只能是字符串或二进制，不能直接塞 JS 对象
    const resp = await fetch(`${API_BASE}/api/chat`, {
      method: 'POST',
      signal: ctrl.signal,            // 把中断信号挂到这次请求上
      body: JSON.stringify({
        messages: target
      }),
      headers: {
        'Content-Type': 'application/json'      // 告诉后端「我发的是 JSON」
      }
    })

    // fetch 只在断网/跨域这类网络层错误时 reject，4xx、5xx 都会正常返回
    // 所以必须自己看 resp.ok（浏览器按 2xx 算出来的只读属性）
    if (!resp.ok) {
      throw new Error('网络请求失败')
    }

    // resp.body 是 ReadableStream，! 表示「我确定它不是 null」
    // 返回的 reader 是逐块读取器，每次 read() 给你网络刚到的那一块
    const reader = resp.body!.getReader()

    // 网络传的是字节，decode 把字节翻译成字符串
    const decoder = new TextDecoder()

    // 缓冲区：存放「还没凑成完整一条消息」的残渣
    // 必须是 let —— 它在循环里被反复重新赋值
    let buffer = ''

    while (true) {
      // read() 返回 Promise，解构出 done 和 value
      // value 是这一块的二进制（Uint8Array），done 为 true 表示服务端已经关闭连接
      const { done, value } = await reader.read()

      // done 是「连接层」结束，不是「协议层」结束。异常断开时不会有 data: [DONE]，只有 done
      if (done) break

      // 字节转文字
      // stream: true 表示「后面还有」，遇到末尾被切成半个的 UTF-8 汉字就先扣着不翻译，
      // 等下一块拼完整再翻。不加的话会翻出乱码 �
      buffer += decoder.decode(value, { stream: true })

      // 协议规定每条消息以空行 \n\n 结尾，所以用 \n\n 切
      // 用 const：这是本轮循环新算出来的值，声明一次就够
      const parts = buffer.split('\n\n')

      // 最后一段是「最后一个 \n\n 之后的内容」，可能是空串，也可能是半条残消息
      // pop() 把它从数组里取走，留到下一轮和新的数据拼在一起 —— 这就是处理半包
      buffer = parts.pop()!

      // 剩下的 parts 都是完整的消息，逐条解析
      for (const part of parts) {
        // 切出来的片段可能带换行或空格，先 trim 干净
        const line = part.trim()

        // 防御性跳过：SSE 里可能存在心跳注释行（以 : 开头）或空行，不是我们要的数据
        if (!line.startsWith('data:')) continue

        // "data:" 占 5 个字符，切掉前缀，剩下的才是 JSON 字符串
        const payload = line.slice(5).trim()

        // [DONE] 是协议约定的结束标记，它不是 JSON
        // 必须 return，否则会继续往下走 JSON.parse('[DONE]') 直接抛 SyntaxError
        if (payload === '[DONE]') {
          bubble.status = 'done'    // 只改状态，内容不再追加
          return
        }

        // 先解析成对象（字符串 → 对象），才能解构
        // 不能写 const { delta } = payload，因为 payload 是字符串，字符串上没有 delta 属性，会得到 undefined
        const { delta } = JSON.parse(payload)

        // bubble 是响应式代理，改它 Vue 才能察觉到变化并重新渲染
        bubble.content += delta

        await nextTick()
        // 每追加一段文字后，都滚动到底部
        autoScroll()
      }
    }
    // 走到这里说明没收到 [DONE] 就断了，属于异常,把 decoder 里剩下的半个字符冲出来，防止末尾丢字
    bubble.content += decoder.decode()
    bubble.status = 'error'
  } catch (error) {
    // 用户主动点的停止
    if ((error as Error).name === 'AbortError') {
      // 回答还没生成完就被停掉
      if (bubble) bubble.status = 'stopped'
    } else {
      console.error(error)
      // 请求成功、读流/解析阶段出错
      if (bubble) {
        bubble.status = 'error'
      } else {
        // 连空气泡都没建起来就失败了，没有对象可挂，只能全局提示
        errorMsg.value = '请求失败，请检查后端服务是否启动'
      }
    }
  } finally {
    // 不管正常收完、return、还是被中断，都会执行到这里

    if (session) {
      session.updatedAt = Date.now()
      generatingIds.value.delete(session.id)
      controllers.delete(session.id)
      save()
    }
  }
}

// 取消按钮的回调
const stop = () => {
  controllers.get(currentId.value)?.abort()    // 抛 AbortError，走 catch 的 AbortError 分支
}

// 刷新/关闭页面时浏览器会单方面掐断流，抛出的不是 AbortError。
// 主动 abort 一下，让它走「用户取消」那条路，存盘就是 stopped 而不是 error
window.addEventListener('beforeunload', () => {
  controllers.forEach(ctrl => ctrl.abort())
})

// Enter 发送，Shift + Enter 换行
const onEnter = (e: KeyboardEvent) => {
  // 中文输入法还在选词，这个 Enter 是确认候选词，不是发送
  if (e.isComposing) return
  // Shift + Enter 交给浏览器默认行为：换行
  if (e.shiftKey) return
  // 到这里才是真的要发，先干掉默认的换行
  e.preventDefault()
  send()
}

// 只在用户本来就在底部附近时才自动滚；他往上翻看历史时不打扰
const autoScroll = () => {
  const el = messagesEl.value
  if (!el) return

  // 距离底部小于 60px 就算「在底部」
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60
  if (nearBottom) {
    el.scrollTop = el.scrollHeight
  }
}

// 强制滚到底：用户刚发消息时用，不管他之前滚到哪
const scrollToBottom = async () => {
  await nextTick()
  const el = messagesEl.value
  if (el) el.scrollTop = el.scrollHeight
}

// 保存到本地存储
const save = () => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    sessions: sessions.value,
    currentId: currentId.value
  }))
}

// 新建会话：造 → 放最前(unshift) → 切过去 → 存盘
const addSession = () => {
  const s = makeSession()
  sessions.value.unshift(s)
  currentId.value = s.id
  save()
  errorMsg.value = ''
}

// 切换会话：更新 currentId → 存盘
const switchSession = (id: string) => {
  if (id === currentId.value) return
  currentId.value = id
  errorMsg.value = ''
  save()

  // 切过去后直接看到这个会话的最新消息，而不是停在中间
  scrollToBottom()
}


// 删除会话
const removeSession = (id: string) => {
  if (generatingIds.value.has(id)) {
    controllers.get(id)?.abort()
  }

  const index = sessions.value.findIndex(item => item.id === id)
  if (index === -1) return
  sessions.value.splice(index, 1)
  if (id === currentId.value) {
    if (sessions.value.length > 0) {
      currentId.value = sessions.value[0].id
    } else {
      addSession()
    }
  }
  errorMsg.value = ''
  save()
}    
</script>



<style scoped>
/* 外层：横向排列，撑满整个视口高度 */
.app {
  display: flex;
  height: 100%;
}

/* 左侧固定 280px，不参与伸缩 */
.sidebar {
  width: 280px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border-right: 1px solid #e5e6eb;
  background: #f7f8fa;
  overflow-y: auto;
}

.sidebar-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.logo {
  font-weight: 600;
  color: #1f2329;
}

.new-chat {
  padding: 6px 10px;
  border: 1px dashed #c9cdd4;
  border-radius: 6px;
  background: #fff;
  color: #1f2329;
  font: inherit;
  cursor: pointer;
}

.new-chat:hover {
  border-color: #1a56db;
  color: #1a56db;
}

.session-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.session-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  cursor: pointer;
}

.session-item:hover {
  background: #eceef1;
}

.session-item.active {
  background: #e8f0fe;
  color: #1a56db;
}

/* 右侧吃掉剩余宽度 */
.chat {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.chat-header {
  padding: 16px 24px;
  border-bottom: 1px solid #e5e6eb;
  font-weight: 600;
}

/* 消息区吃掉中间所有剩余高度，内容多了自己滚动 */
.messages {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.message {
  max-width: 70%;
  padding: 10px 14px;
  border-radius: 10px;
  line-height: 1.7;
}

.message.assistant {
  align-self: flex-start;
  background: #f2f3f5;
}

.message.user {
  align-self: flex-end;
  background: #1a56db;
  color: #fff;
}

.composer {
  display: flex;
  gap: 8px;
  padding: 16px 24px;
  border-top: 1px solid #e5e6eb;
}

.composer-input {
  flex: 1;
  resize: none;
  padding: 10px 12px;
  border: 1px solid #e5e6eb;
  border-radius: 8px;
  font: inherit;
  line-height: 1.5;
  outline: none;
}

.composer-input:focus {
  border-color: #1a56db;
}

.composer-send {
  padding: 0 20px;
  border: none;
  border-radius: 8px;
  background: #1a56db;
  color: #fff;
  font: inherit;
  cursor: pointer;
}

.composer-send:hover {
  background: #1747b8;
}

/* 消息底部的状态提示 */
.msg-hint {
  margin-top: 4px;
  font-size: 12px;
  color: #8f959e;
}

.msg-hint.is-error {
  color: #e34d59;
}

.error-tip {
  margin: 0 24px 12px;
  padding: 8px 12px;
  border-radius: 6px;
  background: #fdecee;
  color: #d54941;
  font-size: 13px;
}

.session-title {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.session-del {
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: #8f959e;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s;
}

.session-item:hover .session-del {
  opacity: 1;
}

.session-del:hover {
  background: rgba(0, 0, 0, 0.06);
  color: #d54941;
}

/* 触摸设备没有 hover，直接常显 */
@media (hover: none) {
  .session-del {
    opacity: 1;
  }
}

.md-body :deep(p) {
  margin: 0 0 8px;
}

.md-body :deep(p:last-child) {
  margin-bottom: 0;
}

.md-body :deep(ul),
.md-body :deep(ol) {
  margin: 0 0 8px;
  padding-left: 20px;
}

.md-body :deep(code) {
  padding: 1px 5px;
  border-radius: 4px;
  background: #e2e6ed;
  border: 1px solid #d5dbe4;
  font-family: 'JetBrains Mono', Consolas, 'Courier New', monospace;
  font-size: 0.9em;
}

.md-body :deep(pre) {
  margin: 0 0 8px;
  padding: 12px;
  border-radius: 6px;
  background: #f6f8fa;
  border: 1px solid #e1e4e8;
  overflow-x: auto;
}

.md-body :deep(pre code) {
  padding: 0;
  background: none;
  border: none;
  font-size: 1em;
}

.md-body :deep(h1),
.md-body :deep(h2),
.md-body :deep(h3),
.md-body :deep(h4) {
  margin: 0 0 8px;
  line-height: 1.4;
  font-weight: 600;
}

.md-body :deep(h1) {
  font-size: 1.25em;
}

.md-body :deep(h2) {
  font-size: 1.12em;
}

.md-body :deep(h3) {
  font-size: 1.02em;
}

.md-body :deep(h4) {
  font-size: 1em;
}

.md-body :deep(h1:first-child),
.md-body :deep(h2:first-child),
.md-body :deep(h3:first-child) {
  margin-top: 0;
}
</style>
