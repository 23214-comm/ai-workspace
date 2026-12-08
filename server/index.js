// 真实模型服务：把智谱的流式响应转成前端约定的 { delta } 格式
import { createServer } from 'node:http'

const PORT = process.env.PORT || 3001
const API_KEY = process.env.ZHIPU_API_KEY
const API_URL = 'https://open.bigmodel.cn/api/paas/v4/chat/completions'
const MODEL = 'glm-5.3-flashx'

const server = createServer((req, res) => {
  // 前后端分开部署时属于不同域名，必须放行跨域
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')

  // 预检请求直接放行
  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  // 保活探针：可用定时任务 ping，避免免费实例休眠
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('ok')
    return
  }

  if (req.method === 'POST' && req.url === '/api/chat') {
    const chunks = []

    req.on('data', (chunk) => {
      chunks.push(chunk)
    })

    req.on('end', async () => {
      // 先把字节拼齐再解码一次：逐块 toString 会在多字节汉字被 chunk 边界切开时产生乱码
      const body = Buffer.concat(chunks).toString('utf8')
      let messages, tools
      try {
        ;({ messages, tools } = JSON.parse(body || '{}'))
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ error: '请求体不是合法 JSON' }))
        return
      }

      if (!Array.isArray(messages)) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ error: 'messages 必须是数组' }))
        return
      }

      // 只保留模型认识的字段：id、status 是前端自己用的，去掉；
      // tool_calls / tool_call_id 是工具调用要用的，必须保留
      const payload = messages.map((m) => {
        const msg = { role: m.role, content: m.content ?? null }
        if (m.tool_calls) msg.tool_calls = m.tool_calls
        if (m.tool_call_id) msg.tool_call_id = m.tool_call_id
        return msg
      })

      // 强制涉及时必须调用工具，减少模型凭记忆编时间
      payload.unshift({
        role: 'system',
        content: '你有一个查询当前时间的工具。当用户询问当前时间或日期时，必须先调用该工具再回答；其他问题正常回答，不要提及工具。'
      })

      // 用户点取消或刷新时，浏览器会断开，及时停掉上游，别白烧 token
      const controller = new AbortController()
      res.on('close', () => {
        if (!res.writableEnded) controller.abort()
      })

      try {
        const upstream = await fetch(API_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: MODEL,
            messages: payload,
            temperature: 0.2,
            stream: true,
            ...(tools?.length ? { tools } : {}),
          }),
          signal: controller.signal,
        })

        // 上游失败：还没写头，可以正常返回 500，前端会识别成请求失败
        if (!upstream.ok) {
          const text = await upstream.text()
          console.error('上游返回错误', upstream.status, text)
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ error: '模型调用失败' }))
          return
        }

        // 上游通了，才告诉浏览器这是事件流
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        })

        const decoder = new TextDecoder()
        let buffer = ''

        for await (const chunk of upstream.body) {
          buffer += decoder.decode(chunk, { stream: true })
          const parts = buffer.split('\n\n')
          buffer = parts.pop() ?? ''

          for (const part of parts) {
            const line = part.trim()
            if (!line.startsWith('data:')) continue

            const data = line.slice(5).trim()

            if (data === '[DONE]') {
              res.write('data: [DONE]\n\n')
              res.end()
              return
            }

            try {
              const json = JSON.parse(data)
              const choice = json.choices?.[0]
              const delta = choice?.delta
              if (delta?.content) {
                res.write(`data: ${JSON.stringify({ delta: delta.content })}\n\n`)
              }
              if (delta?.tool_calls) {
                res.write(`data: ${JSON.stringify({ tool_calls: delta.tool_calls })}\n\n`)
              }
              if (choice?.finish_reason) {
                res.write(`data: ${JSON.stringify({ finish_reason: choice.finish_reason })}\n\n`)
              }
            } catch {
              // 空包或心跳，跳过
            }
          }
        }

        // 上游没给 [DONE] 就断了，补一个，前端才不会一直等
        res.write('data: [DONE]\n\n')
        res.end()
      } catch (err) {
        if (err.name === 'AbortError') return   // 客户端主动断开，不用报错
        console.error(err)
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ error: '服务异常' }))
        } else {
          res.end()
        }
      }
    })

    return
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end('Not Found')
})

server.listen(PORT, () => {
  console.log(`server: http://localhost:${PORT}`)
})