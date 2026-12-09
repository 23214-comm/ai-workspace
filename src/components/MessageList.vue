<template>
  <div class="messages" ref="messagesEl" @click="handleCopyClick">
    <div v-for="block in blocks" :key="block.key" class="message" :class="block.user ? 'user' : 'assistant'">
      <div v-if="block.user" class="user-text">{{ block.user.content }}</div>
      <template v-else>
        <template v-for="item in block.items" :key="item.id">
          <div v-if="item.role === 'tool'" class="msg-hint">工具结果：{{ item.content }}</div>
          <template v-else>
            <div v-if="item.content" class="md-body" v-html="renderMd(item.content)"></div>
            <div v-if="item.toolCalls?.length" class="msg-hint">调用工具：{{ item.toolCalls[0].function.name }}</div>
            <div v-if="item.status === 'streaming' && !item.content" class="msg-hint">正在思考…</div>
            <div v-if="item.status === 'stopped'" class="msg-hint">已停止</div>
            <div v-if="item.status === 'error'" class="msg-hint is-error">请求失败</div>
          </template>
        </template>
        <button v-if="canRegenerate(block.items)" class="regen-btn"
          @click="emit('regenerate', lastId(block.items))">重新生成</button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, nextTick, computed } from 'vue'
import MarkdownIt from 'markdown-it'
import DOMPurify from 'dompurify'
import hljs from 'highlight.js'
import 'highlight.js/styles/atom-one-light.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/700.css'
import type { Message } from '../types'

const props = defineProps<{
  messages: Message[]
}>()

interface Block {
  key: string
  user: Message | null
  items: Message[]
}

const blocks = computed<Block[]>(() => {
  const out: Block[] = []
  for (const m of props.messages) {
    if (m.role === 'user') {
      out.push({ key: m.id, user: m, items: [] })
      continue
    }
    const last = out[out.length - 1]
    if (last && !last.user) {
      last.items.push(m)
    } else {
      out.push({ key: m.id, user: null, items: [m] })
    }
  }
  return out
})

// 轮次最后一条是真正的回答（不是工具调用轮）时，才显示「重新生成」
const canRegenerate = (items: Message[]) => {
  const last = items[items.length - 1]
  return !!last && last.role === 'assistant' && last.status !== 'streaming'
    && !last.toolCalls?.length && !!last.content
}

const lastId = (items: Message[]) => items[items.length - 1].id

const emit = defineEmits<{
  regenerate: [id: string]
}>()

const messagesEl = ref<HTMLDivElement | null>(null)

const md: InstanceType<typeof MarkdownIt> = new MarkdownIt({
  highlight(str: string, lang: string): string {
    if (lang && hljs.getLanguage(lang)) {
      try {
        return `<pre class="hljs"><code>${hljs.highlight(str, { language: lang }).value}</code></pre>`
      } catch { /* 忽略 */ }
    }
    try {
      const auto = hljs.highlightAuto(str, [
        'javascript', 'typescript', 'xml', 'css', 'json', 'bash', 'python', 'java'
      ])
      if (auto.value.includes('hljs-')) {
        return `<pre class="hljs"><code>${auto.value}</code></pre>`
      }
    } catch { /* 忽略 */ }
    return `<pre class="hljs"><code>${md.utils.escapeHtml(str)}</code></pre>`
  }
})

// 给每个代码块套一层容器，右上角放一个复制按钮
const defaultFence = md.renderer.rules.fence!
md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const token = tokens[idx]
  const html = defaultFence(tokens, idx, options, env, self)
  // 流式输出时未闭合的代码块也会被渲染，只有最后一行是收尾的 ``` 才加复制按钮
  const lines: string[] = (env?.lines as string[]) ?? []
  const lastLine = token.map ? (lines[token.map[1] - 1] ?? '') : ''
  const closed = lastLine.trimStart().startsWith(token.markup)
  const btn = closed ? '<button class="copy-btn" type="button">复制</button>' : ''
  return `<div class="code-wrap">${btn}${html}</div>`
}

const renderMd = (text: string) =>
  DOMPurify.sanitize(md.render(text, { lines: text.split('\n') }))

// 只在用户本来就在底部附近时才自动滚；他往上翻看历史时不打扰
const autoScroll = () => {
  const el = messagesEl.value
  if (!el) return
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

// 事件委托：点的是复制按钮，就复制它旁边 code 里的文字
const handleCopyClick = async (e: MouseEvent) => {
  const btn = (e.target as HTMLElement).closest('.copy-btn')
  if (!btn) return
  const code = btn.closest('.code-wrap')?.querySelector('code')
  if (!code) return
  try {
    await navigator.clipboard.writeText(code.textContent ?? '')
    btn.textContent = '✓'
  } catch {
    btn.textContent = '复制失败'
  }
  setTimeout(() => { btn.textContent = '复制' }, 1500)
}

// 把滚动方法暴露给父组件调用
defineExpose({ autoScroll, scrollToBottom })
</script>

<style scoped>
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
  background: #f9fbff;
}

.message.user {
  align-self: flex-end;
  background: #1a56db;
  color: #fff;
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

/* 正文字号和代码块统一到 15px，读起来不费眼 */
.md-body {
  font-size: 15px;
  overflow-x: auto;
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
  background: #edf0f4;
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

/* 表格：markdown-it 默认会生成 table，但浏览器默认无边框，需要补样式 */
.md-body :deep(table) {
  width: 100%;
  margin: 0 0 8px;
  border-collapse: collapse;
  font-size: 14px;
}

.md-body :deep(th),
.md-body :deep(td) {
  padding: 6px 8px;
  border: 1px solid #eeefef;
  text-align: left;
}

.md-body :deep(th) {
  background: #f6f8fa;
  font-weight: 600;
}

.md-body :deep(tr:nth-child(even) td) {
  background: #fafbfc;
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

.regen-btn {
  margin-top: 6px;
  padding: 2px 8px;
  font-size: 13px;
  color: #1a56db;
  background: none;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  background: rgba(26, 86, 219, 0.08);
}

/* v-html 插入的元素没有 scoped 的 data-v 属性，必须用 :deep 穿透 */
.md-body :deep(.code-wrap) {
  position: relative;
  margin: 0 0 8px;
}

.md-body :deep(.code-wrap pre) {
  margin: 0;
}

.md-body :deep(.copy-btn) {
  position: absolute;
  top: 6px;
  right: 8px;
  padding: 2px 8px;
  font-size: 16px;
  line-height: 1.6;
  color: #57606a;
  white-space: nowrap;
  background: none;
  border: none;
  cursor: pointer;
}

.user-text {
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 15px;
}
</style>
