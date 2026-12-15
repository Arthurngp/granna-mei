/**
 * A política de privacidade descreve o que vai para a IA do jeito que o código faz (auditoria de 14/12, A1).
 *   npx tsx test/politica.ts
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const raiz = new URL('../../', import.meta.url)
const codigo = readFileSync(new URL('server/src/banco.ts', raiz), 'utf8')
const politica = readFileSync(new URL('site/privacidade.html', raiz), 'utf8')

const m = codigo.match(/HISTORICO_MIN = (\d+) \* 60\b/)
assert.ok(m, 'não achei "HISTORICO_MIN = N * 60" em server/src/banco.ts: se a forma mudou, ajuste este teste')
const horas = Number(m[1])

const citadas = [...politica.matchAll(/últimas (\d+) horas/g)].map((x) => Number(x[1]))
assert.ok(citadas.length > 0, 'privacidade.html deixou de dizer de quantas horas é o histórico que vai para a IA')
for (const h of citadas) {
  assert.equal(h, horas, `privacidade.html diz "últimas ${h} horas", o código manda ${horas} h (HISTORICO_MIN em server/src/banco.ts)`)
}

// Ao responder pergunta, a IA recebe lançamentos e saldos (perguntas.ts, resumoDaBase e historicoDaBase).
assert.match(politica, /lançamentos e saldos/, 'privacidade.html não diz que lançamentos e saldos vão para a IA quando o cliente pergunta')

console.log(`ok politica: histórico de ${horas} h igual no código e na política; lançamentos e saldos citados`)
