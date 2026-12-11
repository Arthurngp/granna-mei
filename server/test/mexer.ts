/**
 * Apagar e mudar o valor de um lançamento citado pela conversa (mexer.ts), pedido do Arthur em 2026-12-11.
 *
 *  - "apaga a luz" apaga A LUZ, não o último lançamento (o defeito que estava no ar: a IA lia como DESFAZER);
 *  - nada é mexido sem o SIM; "não" não mexe; vários pedem um SIM só, com a quantidade e o total;
 *  - só os lançamentos da própria pessoa; no SIM, relê do banco e não mexe se mudou;
 *  - a conta paga por um lançamento apagado volta a ficar em aberto, e o DESFAZER recoloca tudo (mesmo id, conta paga de novo).
 *   npx tsx test/mexer.ts
 */
import assert from 'node:assert/strict'
import { caso, E, fim, HOJE, ia, lancsU1, msg, SEM_ACAO, U1, U2 } from './_falsos.ts'
import { somaDias } from '../src/consultas.ts'

const ONTEM = somaDias(HOJE, -1)
const lanc = (id: string, valor: number, descricao: string, data = HOJE, tipo = 'saida') => ({ user_id: U1, id, tipo, valor, data, hora: '10:00', carteira_id: 'nubank', categoria_id: 'outras-saidas', descricao, pessoal: false, origem: 'texto', criado_em: `${data}T10:00:00Z` })
const semearLancs = () => {
  E.tabelas.lancamentos.push(lanc('l-luz', 89, 'Conta de luz', ONTEM), lanc('l-merc', 50, 'Mercado', ONTEM), lanc('l-juli', 200, 'Recebimento · Juliana', HOJE, 'entrada'), lanc('l-pao', 12, 'Pão'))
  E.tabelas.lancamentos.push({ ...lanc('l-u2', 89, 'Conta de luz', ONTEM), user_id: U2 })
}
const ids = () => lancsU1().map((l) => l.id).sort()
const DESFAZER = { ...SEM_ACAO, intencao: 'desfazer' }

await caso('DEFEITO QUE ESTAVA NO AR (2026-12-11): "apaga a luz" apaga a luz depois do SIM, não o último; DESFAZER recoloca com o mesmo id', async () => {
  semearLancs()
  const r = await msg('apaga a luz')
  assert.match(r, /^Apago este\?\n\d\d\/\d\d · saiu R\$ 89,00 · Conta de luz\n\n1\. Sim, apaga/)
  assert.deepEqual(ids(), ['l-juli', 'l-luz', 'l-merc', 'l-pao'], 'nada sai antes do SIM')
  assert.match(await msg('1'), /^Pronto, apaguei:\n.*Conta de luz[\s\S]*DESFAZER/)
  assert.deepEqual(ids(), ['l-juli', 'l-merc', 'l-pao'], 'saiu só a luz; o pão (último) ficou')
  assert.ok(E.tabelas.lancamentos.some((l) => l.id === 'l-u2'), 'a luz de outra pessoa ficou')
  ia.regras = [[/desfazer/, DESFAZER]]
  assert.match(await msg('desfazer'), /desfiz/)
  assert.deepEqual(ids(), ['l-juli', 'l-luz', 'l-merc', 'l-pao'], 'a luz voltou')
  assert.equal(lancsU1().find((l) => l.id === 'l-luz')?.valor, 89)
})

await caso('"exclui o mercado de ontem": acha pelo nome e pelo dia; os R$ 200 da Juliana nunca saem', async () => {
  semearLancs()
  assert.match(await msg('exclui o mercado de ontem'), /Apago este\?\n.*Mercado/)
  await msg('sim')
  assert.deepEqual(ids(), ['l-juli', 'l-luz', 'l-pao'])
})

await caso('a IA lê como DESFAZER mas a frase diz qual ("desfaz o mercado"): procura e confirma, nunca apaga o último', async () => {
  semearLancs()
  ia.regras = [[/mercado/, DESFAZER]]
  const r = await msg('desfaz o mercado')
  assert.match(r, /Apago este\?\n.*Mercado/)
  assert.deepEqual(ids(), ['l-juli', 'l-luz', 'l-merc', 'l-pao'], 'nada saiu, nem o pão')
})

await caso('não achou: diz que não achou e não apaga nada (antes apagava o último)', async () => {
  semearLancs()
  assert.match(await msg('apaga a gasolina'), /^Não achei nenhum lançamento/)
  ia.regras = [[/padaria/, DESFAZER]]
  assert.match(await msg('desfaz a padaria'), /^Não achei nenhum lançamento/)
  assert.equal(lancsU1().length, 4)
})

await caso('"não" não mexe em nada', async () => {
  semearLancs()
  await msg('apaga o pão')
  assert.match(await msg('não'), /^Beleza, não mexi em nada/)
  assert.equal(lancsU1().length, 4)
})

await caso('dois que batem: pergunta qual; a escolha ainda pede o SIM', async () => {
  semearLancs()
  E.tabelas.lancamentos.push(lanc('l-merc2', 35, 'Mercado'))
  const r = await msg('apaga o mercado')
  assert.match(r, /^Achei 2\. Qual eu apago\?\n1\. .*R\$ 35,00 · Mercado\n2\. .*R\$ 50,00 · Mercado/)
  assert.match(await msg('2'), /^Apago este\?\n.*R\$ 50,00 · Mercado/)
  assert.equal(lancsU1().length, 5, 'a escolha não apaga')
  await msg('1')
  assert.deepEqual(ids(), ['l-juli', 'l-luz', 'l-merc2', 'l-pao'])
})

await caso('"apaga os gastos de hoje": um SIM com quantidade e total; a entrada de hoje fica', async () => {
  semearLancs()
  E.tabelas.lancamentos.push(lanc('l-gas', 100, 'Gasolina'))
  const r = await msg('apaga os gastos de hoje')
  assert.match(r, /^Apago estes 2\? Somam R\$ 112,00\./)
  await msg('sim')
  assert.deepEqual(ids(), ['l-juli', 'l-luz', 'l-merc'])
})

await caso('"muda o valor do mercado de ontem pra 85": confirma, muda, e o DESFAZER volta o valor', async () => {
  semearLancs()
  assert.match(await msg('muda o valor do mercado de ontem pra 85'), /^Mudo o valor deste de R\$ 50,00 para R\$ 85,00\?/)
  assert.equal(lancsU1().find((l) => l.id === 'l-merc')?.valor, 50)
  assert.match(await msg('1'), /^Pronto, mudei de R\$ 50,00 para R\$ 85,00/)
  assert.equal(lancsU1().find((l) => l.id === 'l-merc')?.valor, 85)
  ia.regras = [[/desfazer/, DESFAZER]]
  await msg('desfazer')
  assert.equal(lancsU1().find((l) => l.id === 'l-merc')?.valor, 50)
})

await caso('conta paga pelo lançamento apagado volta a ficar em aberto; o DESFAZER deixa paga de novo', async () => {
  semearLancs()
  E.tabelas.contas.push({ user_id: U1, id: 'c-luz', tipo: 'pagar', descricao: 'Luz', valor: 89, vencimento: ONTEM, status: 'paga', pago_em: ONTEM, lancamento_id: 'l-luz' })
  await msg('apaga a luz de ontem')
  assert.match(await msg('sim'), /A conta que ele pagava voltou a ficar em aberto/)
  const c = () => E.tabelas.contas.find((x) => x.id === 'c-luz')!
  assert.equal(c().status, 'aberta')
  assert.equal(c().lancamento_id, null)
  ia.regras = [[/desfazer/, DESFAZER]]
  await msg('desfazer')
  assert.equal(c().status, 'paga')
  assert.equal(c().lancamento_id, 'l-luz')
})

await caso('mudou entre a pergunta e o SIM: não mexe', async () => {
  semearLancs()
  await msg('apaga o pão')
  lancsU1().find((l) => l.id === 'l-pao')!.valor = 15
  assert.match(await msg('sim'), /^Isso mudou ou já saiu/)
  assert.equal(lancsU1().length, 4)
})

await caso('"apaga o último", "apaga tudo" e lançamento novo seguem o caminho de sempre', async () => {
  semearLancs()
  ia.regras = [[/último/, DESFAZER], [/tirei 500/, { ...SEM_ACAO }]]
  assert.match(await msg('apaga tudo'), /^Apagar tudo de uma vez é só pelo painel/)
  assert.equal(lancsU1().length, 4)
  assert.doesNotMatch(await msg('apaga o último'), /Apago este/)
})

fim()
