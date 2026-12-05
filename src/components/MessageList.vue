<template>
  <div class="messages" ref="messagesEl">
    <div v-for="item in messages" class="message" :class="item.role" :key="item.id">
      <div class="md-body" v-html="renderMd(item.content)"></div>
      <button v-if="item.role === 'assistant' && item.status !== 'streaming'" class="regen-btn"
        @click="emit('regenerate', item.id)">重新生成</button>
      <div v-if="item.status === 'streaming' && !item.content" class="msg-hint">正在思考…</div>
      <div v-if="item.status === 'stopped'" class="msg-hint">已停止</div>
      <div v-if="item.status === 'error'" class="msg-hint is-error">请求失败</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, nextTick } from 'vue'
import MarkdownIt from 'markdown-it'
import DOMPurify from 'dompurify'
import hljs from 'highlight.js'
import 'highlight.js/styles/atom-one-light.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/700.css'
import type { Message } from '../types'

defineProps<{
  messages: Message[]
}>()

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

const renderMd = (text: string) => DOMPurify.sanitize(md.render(text))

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
</style>