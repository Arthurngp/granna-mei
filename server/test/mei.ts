/**
 * Lei nova do MEI (LC 238/2026, Resolução CGSN 198/2026) e a pergunta "Você é MEI?" (pedido do Arthur, 2026-12-15).
 * O teto muda pelo ano de hoje, sem deploy na virada; quem não é MEI não ouve falar de limite.
 */
import assert from 'node:assert/strict'
import { caso, fim, E, semear } from './_falsos.ts'

const { limiteMei, resumoDaBase, resumoDoCliente } = await import('../src/perguntas.ts')
const painel = await import('../../src/lib/mei.ts')

const U = 'u-mei'
const entrada = (id: string, data: string, valor: number) => ({ id, tipo: 'entrada', valor, data, categoriaId: 'servico', carteiraId: 'banco', pessoal: false, descricao: 'Serviço' })
const base = (lancs: ReturnType<typeof entrada>[]) => ({ carteiras: [{ id: 'banco', nome: 'Banco', tipo: 'banco', saldoInicial: 0 }], categorias: [], lancs, fixas: [], contas: [] }) as any

await caso('o teto do painel e o do WhatsApp são o mesmo em todo ano', async () => {
  for (let ano = 2020; ano <= 2035; ano++) assert.equal(painel.limiteMei(ano), limiteMei(ano), String(ano))
  assert.deepEqual([2026, 2027, 2028, 2030].map(limiteMei), [81000, 110000, 140000, 140000])
})

await caso('virada do ano: em 31/12/2026 o teto é 81 mil; em 01/01/2027 passa a 110 mil, sem deploy', async () => {
  const b = base([entrada('a', '2026-11-10', 90000), entrada('b', '2027-01-01', 1000)])
  const dez = resumoDaBase(b, '2026-12-31').mei as any
  assert.deepEqual([dez.limite_anual, dez.faturamento_do_ano, dez.falta], [81000, 90000, 0])
  const jan = resumoDaBase(b, '2027-01-01').mei as any
  assert.deepEqual([jan.limite_anual, jan.faturamento_do_ano, jan.falta, jan.usado], [110000, 1000, 109000, '1%'])
})

await caso('quem respondeu que não é MEI: o resumo não leva limite (a IA não fala de limite nem de DAS)', async () => {
  const r = resumoDaBase(base([entrada('a', '2026-11-10', 5000)]), '2026-12-15', '', [], false).mei as any
  assert.equal(r.limite_anual, undefined)
  assert.match(r.nao_e_mei, /não é MEI/)
  assert.equal(r.faturamento_do_ano, 5000)
})

await caso('o resumo do cliente lê a resposta do perfil; sem a coluna no banco, mostra o limite como antes', async () => {
  semear()
  E.tabelas.perfis = [{ id: U, nome: 'Ana', mei: false }]
  assert.equal(((await resumoDoCliente(U, '2026-12-15')).mei as any).limite_anual, undefined)
  E.tabelas.perfis = [{ id: U, nome: 'Ana' }]
  E.recusarColuna = 'mei'
  try {
    assert.equal(((await resumoDoCliente(U, '2026-12-15')).mei as any).limite_anual, 81000)
  } finally {
    E.recusarColuna = null
  }
})

fim()
