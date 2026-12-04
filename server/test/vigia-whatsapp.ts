/**
 * O vigia que religa a sessão do WhatsApp quando o gateway desiste dela. Sem banco, sem rede.
 *
 * Caso de origem (2026-11-30 21:20 a 2026-12-02 08:55, São Paulo): o WA-AKG esgotou 3 tentativas, marcou STOPPED e
 * ficou ~35 h parado com a credencial guardada; um `start` teria voltado sem QR.
 *   npx tsx test/vigia-whatsapp.ts
 */
import assert from 'node:assert/strict'
import { ESPERA_MIN_MS, ESPERA_MAX_MS, novoEstado, vigiar } from '../src/vigia-whatsapp.ts'

let n = 0
let falhou = 0
const caso = async (nome: string, fn: () => Promise<void>) => {
  try {
    await fn()
    n++
    console.log('  ok  ', nome)
  } catch (e) {
    falhou++
    console.log('  FALHA', nome, '->', (e as Error).message.slice(0, 220))
  }
}
const MIN = 60_000
const contador = () => {
  const c = { starts: [] as number[], fn: async () => {} }
  c.fn = async () => void c.starts.push(Date.now())
  return c
}

await caso('incidente de 30/11: STOPPED leva a start no primeiro batimento, e CONNECTED depois diz que voltou', async () => {
  const st = novoEstado()
  const c = contador()
  const t0 = 1_000_000_000
  assert.match((await vigiar(st, 'STOPPED', t0, c.fn))!, /mandei start/)
  assert.equal(c.starts.length, 1)
  assert.equal(await vigiar(st, 'CONNECTED', t0 + MIN, c.fn), 'sessão de volta')
  assert.equal(await vigiar(st, 'CONNECTED', t0 + 2 * MIN, c.fn), null)
})

await caso('não martela: depois do 1º start espera 5, 10, 20 e no máximo 30 min', async () => {
  const st = novoEstado()
  let starts = 0
  const fn = async () => void starts++
  const t0 = 2_000_000_000
  for (let m = 0; m <= 120; m++) await vigiar(st, 'STOPPED', t0 + m * MIN, fn)
  // 0, 5, 15, 35, 65, 95 min
  assert.equal(ESPERA_MIN_MS, 5 * MIN)
  assert.equal(ESPERA_MAX_MS, 30 * MIN)
  assert.equal(starts, 6)
})

await caso('LOGGED_OUT e SCAN_QR nunca recebem start (precisam de alguém lendo o QR)', async () => {
  const st = novoEstado()
  const c = contador()
  for (let m = 0; m < 60; m++) {
    assert.equal(await vigiar(st, 'LOGGED_OUT', m * MIN, c.fn), null)
    assert.equal(await vigiar(st, 'SCAN_QR', m * MIN, c.fn), null)
  }
  assert.equal(c.starts.length, 0)
})

await caso('gateway fora do ar (erro de rede, HTTP 502) não vira start', async () => {
  const st = novoEstado()
  const c = contador()
  assert.equal(await vigiar(st, 'gateway fora: fetch failed', 0, c.fn), null)
  assert.equal(await vigiar(st, 'HTTP 502', MIN, c.fn), null)
  assert.equal(c.starts.length, 0)
})

await caso('DISCONNECTED curto é o gateway tentando sozinho: só age se passar de 90 s', async () => {
  const st = novoEstado()
  const c = contador()
  const t0 = 3_000_000_000
  assert.equal(await vigiar(st, 'DISCONNECTED', t0, c.fn), null)
  assert.equal(await vigiar(st, 'DISCONNECTED', t0 + MIN, c.fn), null)
  assert.match((await vigiar(st, 'DISCONNECTED', t0 + 2 * MIN, c.fn))!, /mandei start/)
})

await caso('DISCONNECTED que voltou a CONNECTED antes de 90 s não deixa rastro', async () => {
  const st = novoEstado()
  const c = contador()
  await vigiar(st, 'DISCONNECTED', 0, c.fn)
  assert.equal(await vigiar(st, 'CONNECTED', MIN, c.fn), null)
  assert.equal(await vigiar(st, 'DISCONNECTED', 2 * MIN, c.fn), null)
  assert.equal(c.starts.length, 0)
})

await caso('start que falha fica no estado (para o /saude) e conta como tentativa', async () => {
  const st = novoEstado()
  const r = await vigiar(st, 'STOPPED', 0, async () => {
    throw new Error('gateway start 500: boom')
  })
  assert.match(r!, /start falhou/)
  assert.equal(st.ultimoErro, 'gateway start 500: boom')
  assert.equal(st.tentativas, 1)
  assert.equal(await vigiar(st, 'STOPPED', MIN, async () => {}), null) // respeita a espera
})

console.log(`\n${n} ok, ${falhou} falha(s)`)
if (falhou) process.exit(1)
