// 验收测试用的假模型服务（OpenAI 兼容的 /v1/chat/completions）：回“回声：”加最后一条用户消息。
// 流式时按字切成几段发。不连任何真实模型。
import { createServer } from 'node:http'

const port = Number(process.argv[2] ?? 18873)

createServer((req, res) => {
  if (req.method === 'GET') {
    res.writeHead(200, { 'content-type': 'text/plain' })
    return res.end('ok')
  }
  if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) {
    res.writeHead(404)
    return res.end()
  }
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    const j = JSON.parse(body || '{}')
    const last = [...(j.messages ?? [])].reverse().find((m) => m.role === 'user')
    const prompt = typeof last?.content === 'string' ? last.content : JSON.stringify(last?.content ?? '')
    const text = `回声：${prompt}`
    if (!j.stream) {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ id: 'x', object: 'chat.completion', model: j.model, choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }] }))
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    const parts = text.match(/.{1,2}/gsu) ?? []
    let i = 0
    const tick = () => {
      if (i < parts.length) {
        res.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: parts[i++] } }] })}\n\n`)
        setTimeout(tick, 10)
      } else {
        res.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`)
        res.end('data: [DONE]\n\n')
      }
    }
    tick()
  })
}).listen(port, '127.0.0.1')
