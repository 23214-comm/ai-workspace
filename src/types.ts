// 一条消息
export interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  status: 'streaming' | 'done' | 'stopped' | 'error'
}

// 一个会话
export interface Session {
  id: string
  title: string
  messages: Message[]
  updatedAt: number
}