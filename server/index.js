// Mock 服务：把回复拆成一小段一小段推送（SSE），前端才能边收边显示
// 只用 Node 内置模块，不需要装任何依赖
import { createServer } from 'node:http'

const PORT = process.env.PORT || 3001

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const server = createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/api/chat') {
    let body = ''

    // 请求体是一段一段传过来的，先拼起来
    req.on('data', (chunk) => {
      body += chunk
    })

    req.on('end', async () => {
      const { messages } = JSON.parse(body || '{}')
      const last = messages?.at(-1)?.content ?? ''
      const reply = `（Mock 回复）你刚才说的是：${last}。这条是一段一段推给你的，注意看字是怎么一个个出现的。`

      // 关键：告诉浏览器这是事件流，而且不要缓存
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      })

      // 一个字一个字往外写，每个事件以两个换行结束
      for (const ch of reply) {
        res.write(`data: ${JSON.stringify({ delta: ch })}\n\n`)
        await sleep(30)
      }

      // 收尾标记，前端看到它就停止等待
      res.write('data: [DONE]\n\n')
      res.end()
    })

    return
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end('Not Found')
})

server.listen(PORT, () => {
  console.log(`mock server: http://localhost:${PORT}`)
})
