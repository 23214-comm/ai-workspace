<template>
  <footer class="composer">
    <textarea v-model="input" class="composer-input" rows="2" placeholder="输入内容，Enter 发送（Shift + Enter 换行）"
      @keydown.enter="onEnter"></textarea>
    <button v-if="!isGenerating" class="composer-send" @click="emit('send')">发送</button>
    <button v-else class="composer-send" @click="emit('stop')">停止</button>
  </footer>
</template>

<script setup lang="ts">
const input = defineModel<string>({ required: true })

defineProps<{
  isGenerating: boolean
}>()

const emit = defineEmits<{
  send: []
  stop: []
}>()

// 回车发送，Shift+回车换行；输入法选词中的回车不算发送
const onEnter = (e: KeyboardEvent) => {
  if (e.isComposing) return
  if (e.shiftKey) return
  e.preventDefault()
  emit('send')
}
</script>

<style scoped>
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