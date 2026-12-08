<template>
  <div class="app">
    <!-- 左侧：会话列表 -->
    <Sidebar :sessions="sessions" :current-id="currentId" @create="addSession" @switch="switchSession"
      @remove="removeSession" />

    <!-- 右侧：对话区 -->
    <main class="chat">
      <header class="chat-header">对话模式</header>

      <MessageList @regenerate="regenerate" ref="messageListRef" :messages="messages" />

      <div v-if="errorMsg" class="error-tip">{{ errorMsg }}</div>

      <ChatInput v-model="input" :is-generating="isGenerating" @send="send" @stop="stop" />
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, nextTick, computed, onMounted } from 'vue'
import Sidebar from './components/Sidebar.vue'
import ChatInput from './components/ChatInput.vue'
import MessageList from './components/MessageList.vue'
import type { Message, Session, ToolCall } from './types'

// 后端地址：本地留空走 Vite 代理，部署后通过 VITE_API_BASE 注入
const API_BASE = import.meta.env.VITE_API_BASE ?? ''

const messageListRef = ref<InstanceType<typeof MessageList> | null>(null)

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
  messageListRef.value?.scrollToBottom()
})

// —— Function Calling：工具清单 + 执行 ——
const TOOLS = [{
  type: 'function',
  function: {
    name: 'get_current_time',
    description: '获取当前日期和时间。用户询问当前时间、日期时必须调用本工具，禁止凭空回答',
    parameters: { type: 'object', properties: {} }
  }
}]

// 模型只负责点名，真正干活的是这里
const runTool = (name: string, _args: Record<string, unknown>) => {
  if (name === 'get_current_time') {
    return new Date().toLocaleString('zh-CN', { hour12: false })
  }
  return `未知工具：${name}`
}

// 发一轮请求：建气泡 → 读流 → 返回气泡和收集到的工具调用
const streamOnce = async (
  target: Message[],
  ctrl: AbortController
): Promise<{ bubble: Message; toolCalls: ToolCall[] }> => {
  target.push({
    id: uid(),
    role: 'assistant',
    content: '',
    status: 'streaming',
  })
  const bubble = target[target.length - 1]
  messageListRef.value?.scrollToBottom()

  const decoder = new TextDecoder()
  let buffer = ''
  const toolCalls: ToolCall[] = []

  try {
    const resp = await fetch(`${API_BASE}/api/chat`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messages: target.map(m => ({
          role: m.role,
          content: m.content || null,
          ...(m.toolCalls ? { tool_calls: m.toolCalls } : {}),
          ...(m.toolCallId ? { tool_call_id: m.toolCallId } : {}),
        })),
        tools: TOOLS,
      }),
    })

    if (!resp.ok) throw new Error('网络请求失败')

    const reader = resp.body!.getReader()

    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const parts = buffer.split('\n\n')
      buffer = parts.pop()!

      for (const part of parts) {
        const line = part.trim()
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()

        if (payload === '[DONE]') {
          bubble.status = 'done'
          return { bubble, toolCalls: toolCalls.filter(Boolean) }
        }

        const event = JSON.parse(payload)

        // 普通文字
        if (typeof event.delta === 'string') {
          bubble.content += event.delta
          await nextTick()
          messageListRef.value?.autoScroll()
          continue
        }

        // 工具调用：参数逐段到达，按 index 拼
        if (Array.isArray(event.tool_calls)) {
          for (const tc of event.tool_calls) {
            const i = tc.index ?? 0
            if (!toolCalls[i]) {
              toolCalls[i] = { id: '', type: 'function', function: { name: '', arguments: '' } }
            }
            if (tc.id) toolCalls[i].id = tc.id
            if (tc.function?.name) toolCalls[i].function.name += tc.function.name
            if (tc.function?.arguments) toolCalls[i].function.arguments += tc.function.arguments
          }
        }
      }
    }
    bubble.content += decoder.decode()
    bubble.status = 'error'
  } catch (err) {
    bubble.status = (err as Error).name === 'AbortError' ? 'stopped' : 'error'
    throw err
  }

  return { bubble, toolCalls: [] }
}

// 发送按钮的点击事件
const send = async () => {
  if (isGenerating.value) return
  errorMsg.value = ''

  const text = input.value.trim()
  if (text === '') return

  const target = messages.value
  const session = currentSession.value
  if (!session) return

  target.push({
    id: uid(),
    role: 'user',
    content: text,
    status: 'done'
  })

  if (session.title === '新会话') session.title = text
  input.value = ''
  messageListRef.value?.scrollToBottom()

  const ctrl = new AbortController()
  controllers.set(session.id, ctrl)
  generatingIds.value.add(session.id)

  try {
    for (let round = 0; round < 3; round++) {
      const { bubble, toolCalls } = await streamOnce(target, ctrl)

      if (toolCalls.length === 0) break

      bubble.toolCalls = toolCalls
      bubble.status = 'done'

      for (const tc of toolCalls) {
        let result: string
        try {
          const args = JSON.parse(tc.function.arguments || '{}')
          if (typeof args !== 'object' || args === null || Array.isArray(args)) {
            throw new Error('参数必须是 JSON 对象')
          }
          result = runTool(tc.function.name, args as Record<string, unknown>)
        } catch (err) {
          // 解析失败也作为工具结果回给模型，让它自行纠正
          result = `工具参数解析失败：${(err as Error).message}`
        }

        target.push({
          id: uid(),
          role: 'tool',
          content: result,
          status: 'done',
          toolCallId: tc.id,
        })
      }
      messageListRef.value?.scrollToBottom()
    }
  } catch (error) {
    if ((error as Error).name !== 'AbortError') {
      console.error(error)
      errorMsg.value = '请求失败，请检查后端服务是否启动'
    }
  } finally {
    session.updatedAt = Date.now()
    generatingIds.value.delete(session.id)
    controllers.delete(session.id)
    save()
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
  messageListRef.value?.scrollToBottom()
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

// 重新生成：删掉被点击那一轮的提问及其后所有消息，把提问放回输入框重新发送
const regenerate = (id: string) => {
  if (isGenerating.value) return
  const list = messages.value
  const idx = list.findIndex(item => item.id === id)
  if (idx === -1) return               // 这条消息已经不在了
  let i = idx - 1
  while (i >= 0 && list[i].role !== 'user') i--
  if (i < 0) return
  const text = list[i].content
  list.splice(i)                       // 删掉这条 user 和它后面的所有消息
  input.value = text                   // 内容放回输入框
  send()
}

</script>



<style scoped>
/* 外层：横向排列，撑满整个视口高度 */
.app {
  display: flex;
  height: 100%;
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

.error-tip {
  margin: 0 24px 12px;
  padding: 8px 12px;
  border-radius: 6px;
  background: #fdecee;
  color: #d54941;
  font-size: 13px;
}
</style>
