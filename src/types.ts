// 一次工具调用
export interface ToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}


// 一条消息
export interface Message {
  id: string
  role: 'user' | 'assistant' | 'tool'
  content: string
  status: 'streaming' | 'done' | 'stopped' | 'error'
  toolCalls?: ToolCall[]
  toolCallId?: string
}

// 一个会话
export interface Session {
  id: string
  title: string
  messages: Message[]
  updatedAt: number
}