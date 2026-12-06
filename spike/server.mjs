// Test server of the spike, in memory, no dependency. Not the product.
//
//   GET  /sync?since=N&hold=S   long poll: answers when a message with id > N
//                               exists, or with an empty list after S seconds
//   GET  /hold?seconds=S        answers after S seconds (timeout probe)
//   POST /send  {kind, text}    queue a message (kind: question, reply, context)
//   POST /ask   {to, question}  what the mod's `ask` tool calls; REPLY_AFTER_MS
//                               later a reply is queued
//   POST /log   {...}           the mod reports an event
//   GET  /log                   every recorded event, one JSON object per line
import { createServer } from 'node:http'

const PORT = Number(process.env.PORT ?? 8787)
const REPLY_AFTER_MS = Number(process.env.REPLY_AFTER_MS ?? 3000)

const messages = []
const events = []
const waiting = new Set()
const startedAt = Date.now()

const record = event => {
  const row = { t: ((Date.now() - startedAt) / 1000).toFixed(1), ...event }
  events.push(row)
  console.log(JSON.stringify(row))
}

const queue = (kind, text) => {
  const message = { id: messages.length + 1, kind, text }
  messages.push(message)
  for (const wake of waiting) wake()
  return message
}

const readJson = async request => {
  let text = ''
  for await (const chunk of request) text += chunk
  return text ? JSON.parse(text) : {}
}

const send = (response, body) => {
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(typeof body === 'string' ? body : JSON.stringify(body))
}

createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost')
  if (request.method === 'GET' && url.pathname === '/sync') {
    const since = Number(url.searchParams.get('since') ?? 0)
    const holdMs = Number(url.searchParams.get('hold') ?? 30) * 1000
    record({ event: 'sync', since })
    const answer = () => {
      const fresh = messages.filter(message => message.id > since)
      send(response, { cursor: fresh.at(-1)?.id ?? since, messages: fresh })
    }
    if (messages.some(message => message.id > since)) return answer()
    const wake = () => {
      clearTimeout(timer)
      waiting.delete(wake)
      answer()
    }
    const timer = setTimeout(wake, holdMs)
    waiting.add(wake)
    request.on('close', () => {
      clearTimeout(timer)
      waiting.delete(wake)
    })
    return
  }
  if (request.method === 'GET' && url.pathname === '/hold') {
    setTimeout(() => send(response, {}), Number(url.searchParams.get('seconds')) * 1000)
    return
  }
  if (request.method === 'POST' && url.pathname === '/send') {
    const { kind, text } = await readJson(request)
    const message = queue(kind, text)
    record({ event: 'queued', id: message.id, kind })
    return send(response, message)
  }
  if (request.method === 'POST' && url.pathname === '/ask') {
    const { to, question } = await readJson(request)
    const id = messages.length + 1
    record({ event: 'ask', to, question })
    setTimeout(() => {
      const reply = queue('reply', `Final answer from ${to}'s agent to "${question}": the code word is HERON-42.`)
      record({ event: 'queued', id: reply.id, kind: 'reply' })
    }, REPLY_AFTER_MS)
    return send(response, { id })
  }
  if (request.method === 'POST' && url.pathname === '/log') {
    record(await readJson(request))
    return send(response, {})
  }
  if (request.method === 'GET' && url.pathname === '/log') {
    return send(response, events.map(event => JSON.stringify(event)).join('\n') + '\n')
  }
  response.writeHead(404).end()
}).listen(PORT, '127.0.0.1', () => console.log(`spike server on http://127.0.0.1:${PORT}`))
