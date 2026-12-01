<template>
  <aside class="sidebar">
    <div class="sidebar-header">
      <span class="logo">AI 对话工作台</span>
      <button class="new-chat" @click="emit('create')">＋ 新建</button>
    </div>

    <ul class="session-list">
      <li v-for="item in sessions" :key="item.id" class="session-item" :class="{ active: item.id === currentId }"
        @click="emit('switch', item.id)">
        <span class="session-title">{{ item.title }}</span>
        <button class="session-del" @click.stop="emit('remove', item.id)">×</button>
      </li>
    </ul>
  </aside>
</template>

<script setup lang="ts">
import type { Session } from '../types'

defineProps<{
  sessions: Session[]
  currentId: string
}>()

const emit = defineEmits<{
  create: []
  switch: [id: string]
  remove: [id: string]
}>()

</script>


<style scoped>
.sidebar {
  width: 260px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  border-right: 1px solid #f1f1f1;
  background: #fbfcff;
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
  background: #e5eaf0;
}

.session-item.active {
  background: #c9ddff;
  color: #1a56db;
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
  color: #d54941;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}

.session-del:hover {
  background: rgba(213, 73, 65, 0.1);
  color: #c0392b;
}
</style>
