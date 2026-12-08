/**
 * Valor que pede confirmação (provocação de 2026-12-07): "gastei 9999999 no mercado" entrava direto e "uns 30 ou 40 no almoço" virava dois
 * lançamentos. Banco, IA e gateway falsos (_falsos.ts).
 *   npx tsx test/valor-confirmar.ts
 */
import assert from 'node:assert/strict'
import { acao, acoes, caso, E, fim, ia, lancsU1, msg, U1 } from './_falsos.ts'

const { limiteDeValor, doisValoresComOu, acaoComValorAlto } = await import('../src/valor-confirmar.ts')
const pendente = () => (E.tabelas.conversas ?? [])[0]?.pendente as { confirmaValor?: boolean } | undefined

await caso('puro: limite é 10 vezes o maior, nunca menos de R$ 5.000', async () => {
  assert.equal(limiteDeValor(0), 5000)
  assert.equal(limiteDeValor(300), 5000)
  assert.equal(limiteDeValor(1500), 15000)
  assert.equal(acaoComValorAlto([acao({ valor: 4999 })] as never, 0), null)
  assert.ok(acaoComValorAlto([acao({ valor: 9999999 })] as never, 900))
})
await caso('puro: "30 ou 40" acha os dois valores; frases sem dúvida não', async () => {
  assert.deepEqual(doisValoresComOu('acho que gastei uns 30 ou 40 no almoço'), [30, 40])
  assert.deepEqual(doisValoresComOu('foi R$ 1.200 ou 1.500 o conserto'), [1200, 1500])
  assert.deepEqual(doisValoresComOu('paguei 25,50 ou 26 no pedágio'), [25.5, 26])
  for (const f of ['gastei 20 de uber e 35 de almoço', 'recebi 300 no pix ou na conta', 'gastei 40 de gasolina', 'pix ou dinheiro, 50 reais', 'paguei 50 ou 50']) assert.equal(doisValoresComOu(f), null, f)
})

await caso('valor absurdo: pergunta antes, e nada é gravado', async () => {
  ia.regras = [[/9999999/, acoes(acao({ valor: 9999999, descricao: 'Mercado' }))]]
  const r = await msg('gastei 9999999 no mercado')
  assert.match(r, /R\$ 9\.999\.999,00 de Mercado\? É bem mais do que você costuma anotar/, r)
  assert.equal(lancsU1().filter((l) => l.valor === 9999999).length, 0, 'não gravou')
  assert.equal(pendente()?.confirmaValor, true)
})
await caso('valor absurdo + SIM: grava uma vez, sem perguntar de novo', async () => {
  ia.regras = [[/9999999/, acoes(acao({ valor: 9999999, descricao: 'Mercado' }))]]
  await msg('gastei 9999999 no mercado')
  const r = await msg('sim')
  assert.match(r, /R\$ 9\.999\.999,00/, r)
  assert.doesNotMatch(r, /costuma anotar/, 'não pergunta de novo')
  assert.equal(lancsU1().filter((l) => l.valor === 9999999).length, 1)
})
await caso('valor absurdo + NÃO: não grava e avisa', async () => {
  ia.regras = [[/9999999/, acoes(acao({ valor: 9999999, descricao: 'Mercado' }))]]
  await msg('gastei 9999999 no mercado')
  const r = await msg('não')
  assert.match(r, /não anotei/, r)
  assert.equal(lancsU1().filter((l) => l.valor === 9999999).length, 0)
})
await caso('valor absurdo + "não, foi 99": grava o 99, não descarta', async () => {
  ia.regras = [[/foi 99/, acoes(acao({ valor: 99, descricao: 'Mercado' }))], [/9999999/, acoes(acao({ valor: 9999999, descricao: 'Mercado' }))]]
  await msg('gastei 9999999 no mercado')
  const r = await msg('não, foi 99')
  assert.doesNotMatch(r, /não anotei/, r)
  assert.deepEqual(lancsU1().filter((l) => l.descricao === 'Mercado').map((l) => l.valor), [99], r)
})
await caso('valor alto para o cliente mas dentro de 10x o maior: anota direto', async () => {
  E.tabelas.lancamentos.push({ user_id: U1, id: 'grande', tipo: 'entrada', valor: 3000, data: '2026-11-01', carteira_id: 'nubank', descricao: 'Pacote', categoria_id: 'material', pessoal: false })
  ia.regras = [[/equipamento/, acoes(acao({ valor: 12000, descricao: 'Equipamento' }))]]
  const r = await msg('gastei 12000 no equipamento')
  assert.doesNotMatch(r, /costuma anotar/, r)
  assert.equal(lancsU1().filter((l) => l.valor === 12000).length, 1)
})
await caso('"uns 30 ou 40": pergunta qual foi e não grava os dois', async () => {
  ia.regras = [[/almo/, acoes(acao({ valor: 30, descricao: 'Almoço' }), acao({ valor: 40, descricao: 'Almoço' }))]]
  const r = await msg('acho que gastei uns 30 ou 40 no almoço')
  assert.match(r, /Foi R\$ 30,00 ou R\$ 40,00\?/, r)
  assert.equal(lancsU1().filter((l) => l.descricao === 'Almoço').length, 0)
})
await caso('"uns 30 ou 40" + "40": grava só o 40', async () => {
  ia.regras = [
    [/: 40/, acoes(acao({ valor: 40, descricao: 'Almoço' }))],
    [/almo/, acoes(acao({ valor: 30, descricao: 'Almoço' }), acao({ valor: 40, descricao: 'Almoço' }))],
  ]
  await msg('acho que gastei uns 30 ou 40 no almoço')
  const r = await msg('40')
  assert.match(r, /R\$ 40,00/, r)
  assert.deepEqual(lancsU1().filter((l) => l.descricao === 'Almoço').map((l) => l.valor), [40])
})
fim()
