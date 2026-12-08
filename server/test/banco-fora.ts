/**
 * Banco fora (2026-12-07: PGRST003 por horas, /saude seguia "ok" e ninguém soube). Sobe o servidor de verdade com o batimento rápido,
 * um PostgREST falso que dá para derrubar e um gateway falso que guarda o que foi enviado.
 *   npx tsx test/banco-fora.ts
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { type AddressInfo } from 'node:net'

let fora = false
const gravadoNaSaude: Record<string, unknown>[] = []
const db = createServer((req, res) => {
  let corpo = ''
  req.on('data', (c) => (corpo += c))
  req.on('end', () => {
    if (fora) {
      res.writeHead(503, { 'Content-Type': 'application/json' }).end(JSON.stringify({ code: 'PGRST003', message: 'Timed out acquiring connection from connection pool.' }))
      return
    }
    const url = new URL(req.url ?? '/', 'http://x')
    if (url.pathname.endsWith('/granninha_saude')) {
      if (req.method === 'PATCH') gravadoNaSaude.push(JSON.parse(corpo || '{}'))
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify([{ alerta_whats: '5581999998888', alerta_ligado: true, alerta_tipo: null, alerta_em: null }]))
        return
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Range': '0-0/0' }).end('[]')
  })
})
const enviados: string[] = []
const gw = createServer((req, res) => {
  let corpo = ''
  req.on('data', (c) => (corpo += c))
  req.on('end', () => {
    if (req.method === 'POST' && /\/send$/.test(req.url ?? '')) enviados.push(JSON.parse(corpo).message.text)
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: { status: 'CONNECTED', me: { id: '5581000000000@s.whatsapp.net' } } }))
  })
})
const ia = createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }))
})
for (const s of [db, gw, ia]) await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))
const porta = (s: typeof db) => (s.address() as AddressInfo).port
process.env.SUPABASE_URL = `http://127.0.0.1:${porta(db)}`
process.env.SUPABASE_SERVICE_ROLE_KEY = 'falsa'
process.env.WA_GATEWAY_URL = `http://127.0.0.1:${porta(gw)}`
process.env.WA_GATEWAY_API_KEY = 'falsa'
process.env.WA_SESSAO = 'teste'
process.env.WA_WEBHOOK_SECRET = 'falso'
process.env.OPENAI_API_KEY = 'falsa'
process.env.OPENAI_BASE_URL = `http://127.0.0.1:${porta(ia)}`
process.env.SAUDE_CHAVE = 'chave-de-teste'
process.env.BATIMENTO_MS = '150'
delete process.env.SEM_BATIMENTO

const { iniciar } = await import('../src/index.ts')
const srv = iniciar(0)
await new Promise<void>((ok) => srv.once('listening', ok))
const saude = async () => (await (await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/saude`, { headers: { Authorization: 'Bearer chave-de-teste' } })).json()) as { banco: { ok: boolean; falhas_seguidas: number; desde: string | null; ultimo_erro: string | null } }
const ate = async (cond: () => boolean | Promise<boolean>, ms = 8000) => {
  const fim = Date.now() + ms
  while (!(await cond())) {
    if (Date.now() > fim) throw new Error('não aconteceu a tempo')
    await new Promise((ok) => setTimeout(ok, 50))
  }
}
const doBanco = () => enviados.filter((t) => /banco/i.test(t))

let falhas = 0
const caso = async (nome: string, fn: () => Promise<void>) => {
  try { await fn(); console.log('  ok   ', nome) } catch (e) { falhas++; console.log('  FALHA', nome, '->', (e as Error).message.slice(0, 300)) }
}

await caso('banco de pé: /saude diz ok e ninguém é avisado', async () => {
  await ate(async () => (await saude()).banco?.ok === true)
  await new Promise((ok) => setTimeout(ok, 500))
  assert.equal(doBanco().length, 0)
})
await caso('banco cai: /saude conta as falhas e, na 3ª seguida, o Arthur é avisado UMA vez', async () => {
  fora = true
  await ate(async () => (await saude()).banco.falhas_seguidas >= 1)
  const s = await saude()
  assert.equal(s.banco.ok, false)
  assert.match(s.banco.ultimo_erro ?? '', /connection pool/i)
  await ate(() => doBanco().length >= 1)
  assert.match(doBanco()[0], /banco da Granninha não está respondendo/, doBanco()[0])
  await new Promise((ok) => setTimeout(ok, 1000)) // vários batimentos com o banco ainda fora
  assert.equal(doBanco().length, 1, 'não repete a cada batimento: ' + JSON.stringify(doBanco()))
})
await caso('banco volta: /saude zera e sai o aviso de que voltou', async () => {
  fora = false
  await ate(() => doBanco().length >= 2)
  assert.match(doBanco()[1], /O banco voltou/, doBanco()[1])
  assert.equal((await saude()).banco.ok, true)
  await new Promise((ok) => setTimeout(ok, 600))
  assert.equal(doBanco().length, 2, 'avisou que voltou uma vez só')
  assert.ok(gravadoNaSaude.some((g) => g.alerta_tipo === null), 'o fim do aviso foi guardado no banco que voltou')
})

srv.close(); db.close(); gw.close(); ia.close()
console.log(falhas ? `\n${falhas} falha(s)` : '\n3 casos ok')
process.exit(falhas ? 1 : 0)
