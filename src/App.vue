<template>
  <div class="app">
    <!-- 左侧：会话列表 -->
    <aside class="sidebar">
      <div class="sidebar-header">
        <span class="logo">Resume Copilot</span>
        <button class="new-chat">＋ 新建</button>
      </div>

      <ul class="session-list">
        <li class="session-item active">示例会话</li>
        <li class="session-item">另一个会话</li>
      </ul>
    </aside>

    <!-- 右侧：对话区 -->
    <main class="chat">
      <header class="chat-header">对话模式</header>

      <div class="messages">
        <div v-for="item in messages" class="message" :class="item.role" :key="item.id">{{ item.content }}</div>
      </div>

      <footer class="composer">
        <textarea v-model="input" class="composer-input" rows="2"
          placeholder="输入内容，Enter 发送（Shift + Enter 换行）"></textarea>
        <button class="composer-send" @click="send">发送</button>
      </footer>
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
// 用户输入
const input = ref<string>('')

// 每个消息的对象类型
interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  status: 'streaming' | 'done'
}

// 存储所有消息的数组
const messages = ref<Message[]>([])

// 发送按钮的点击事件
const send = async () => {
  const text = input.value.trim()
  // 检查输入是否为空
  if (text === '') {
    return
  }
  // 数组里添加用户消息
  messages.value.push({
    id: crypto.randomUUID(),
    role: 'user',
    content: text,
    status: 'done'
  })
  // 清空输入框
  input.value = ''

  // 发送POST请求
  // 这里的await 是等到响应头到达（知道状态码了，内容还没有）
  const resp = await fetch('/api/chat', {
    method: 'POST',
    body: JSON.stringify({
      messages: messages.value
    }),
    headers: {
      'Content-Type': 'application/json'
    }
  })

  // 状态码不在 2xx 就手动抛错
  if (!resp.ok) {
    throw new Error('网络请求失败')
  }

  messages.value.push({
    id: crypto.randomUUID(),
    role: 'assistant',
    content: '',
    status: 'streaming'
  })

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
  padding: 10px 12px;
  border-radius: 8px;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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
</style>
