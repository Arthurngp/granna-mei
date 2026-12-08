/**
 * Correção de data (provocação de 2026-12-07): "na verdade foi ontem" respondia "Pronto, corrigi" com a data ainda de hoje, e Antes igual
 * a Agora. Banco, IA e gateway falsos (_falsos.ts).
 *   npx tsx test/corrigir-data.ts
 */
import assert from 'node:assert/strict'
import { acao, acoes, caso, fim, HOJE, ia, lancsU1, msg, SEM_ACAO, somaDias } from './_falsos.ts'

const { dataDaCorrecao } = await import('../src/duplicata.ts')
const mercado = (x = {}) => acoes(acao({ valor: 45, descricao: 'Mercado', carteira_id: 'nubank', ...x }))

await caso('puro: data dita na correção', async () => {
  const h = '2026-12-07'
  assert.equal(dataDaCorrecao('na verdade foi ontem', h), '2026-12-06')
  assert.equal(dataDaCorrecao('foi anteontem', h), '2026-12-05')
  assert.equal(dataDaCorrecao('foi dia 5', h), '2026-12-05')
  assert.equal(dataDaCorrecao('foi dia 20', h), '2026-11-20', 'dia que ainda não chegou é do mês passado')
  assert.equal(dataDaCorrecao('dia 03/12', h), '2026-12-03')
  assert.equal(dataDaCorrecao('dia 25/12', h), '2025-12-25', 'data com mês ainda não chegada é do ano passado')
  assert.equal(dataDaCorrecao('dia 31/02', h), null, 'data impossível')
  assert.equal(dataDaCorrecao('não, era 54', h), null)
})

await caso('"na verdade foi ontem": a data muda de verdade e o Antes/Agora mostra', async () => {
  ia.regras = [
    [/Correção: foi ontem/, mercado()], // a IA reinterpretando devolve sem data (= hoje), como na provocação
    [/na verdade foi ontem/, { ...SEM_ACAO, intencao: 'corrigir', correcao: 'foi ontem' }],
    [/mercado/, mercado()],
  ]
  await msg('gastei 45 no mercado')
  const r = await msg('na verdade foi ontem')
  const ativos = lancsU1().filter((l) => l.descricao === 'Mercado')
  assert.equal(ativos.length, 1, 'um só lançamento')
  assert.equal(ativos[0].data, somaDias(HOJE, -1), r)
  const ddmm = (d: string) => d.slice(8, 10) + '/' + d.slice(5, 7)
  assert.match(r, new RegExp(`Antes: .*· ${ddmm(HOJE)}\\nAgora: .*· ${ddmm(somaDias(HOJE, -1))}`), r)
})

await caso('correção que não muda nada não diz "corrigi" e não mexe no lançamento', async () => {
  ia.regras = [
    [/Correção: corrige aí/, mercado()],
    [/corrige o mercado aí/, { ...SEM_ACAO, intencao: 'corrigir', correcao: 'corrige aí' }],
    [/mercado/, mercado()],
  ]
  await msg('gastei 45 no mercado')
  const id = lancsU1().find((l) => l.descricao === 'Mercado')!.id
  const r = await msg('corrige o mercado aí')
  assert.doesNotMatch(r, /corrigi/i, r)
  assert.match(r, /Não mudei nada/, r)
  assert.deepEqual(lancsU1().filter((l) => l.descricao === 'Mercado').map((l) => l.id), [id], 'o mesmo lançamento, intacto')
})

await caso('"não, era 54" continua corrigindo o valor', async () => {
  ia.regras = [
    [/Correção: era 54/, mercado({ valor: 54 })],
    [/não, era 54/, { ...SEM_ACAO, intencao: 'corrigir', correcao: 'era 54' }],
    [/mercado/, mercado()],
  ]
  await msg('gastei 45 no mercado')
  const r = await msg('não, era 54')
  assert.match(r, /corrigi/i, r)
  assert.deepEqual(lancsU1().filter((l) => l.descricao === 'Mercado').map((l) => l.valor), [54])
})
fim()
