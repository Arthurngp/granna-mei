/**
 * Busca no histórico com erro de digitação e sinônimo (pedido do Arthur em 2026-12-06: "podem ser enviadas palavras erradas e sinônimos").
 * Erro de digitação: código, no vocabulário do próprio cliente. Sinônimo: a IA de interpretação devolve "termos_busca" na MESMA chamada.
 *   npx tsx test/busca-tolerante.ts
 */
import assert from 'node:assert/strict'
import { caso, E, fim, ia, msg, semear, U1 } from './_falsos.ts'

const { historicoDaBase, distancia } = await import('../src/perguntas.ts')
type Base = Parameters<typeof historicoDaBase>[0]

const HOJE = '2026-11-18'
let n = 0
const mov = (tipo: 'entrada' | 'saida', valor: number, data: string, descricao: string, categoriaId?: string) => ({ id: `m${++n}`, tipo, valor, data, descricao, carteiraId: 'nubank', categoriaId })
function base(): Base {
  return {
    carteiras: [{ id: 'nubank', nome: 'Nubank', tipo: 'banco', saldoInicial: 0 }],
    categorias: [{ id: 'transporte', nome: 'Transporte' }],
    fixas: [],
    contas: [],
    lancs: [
      mov('saida', 120, '2026-10-02', 'gasolina'),
      mov('saida', 80, '2026-11-03', 'gasolina posto'),
      mov('saida', 300, '2026-11-10', 'oficina do carro'),
      mov('saida', 50, '2026-11-11', 'gasolina e oficina'), // tem as duas palavras: no total junto conta UMA vez
      mov('entrada', 400, '2026-11-12', 'Mario pagou o serviço'),
      mov('saida', 90, '2026-11-13', 'conta de luz'),
      mov('saida', 30, '2026-11-14', 'uber', 'transporte'),
    ],
  }
}

await caso('distância de edição: conta trocas, faltas e sobras, e para no limite', async () => {
  assert.equal(distancia('gasolna', 'gasolina', 2), 1)
  assert.equal(distancia('maria', 'mario', 1), 1)
  assert.equal(distancia('oficna', 'oficina', 2), 1)
  assert.ok(distancia('gasolina', 'aluguel', 2) > 2)
})

await caso('erro de digitação: "gasolna" acha "gasolina" no vocabulário do cliente e avisa que foi por aproximação', async () => {
  const h = historicoDaBase(base(), HOJE, 'quanto gastei de gasolna?')
  const g = h.busca_em_todo_o_historico.find((x) => x.palavra === 'gasolina')!
  assert.equal(g.palavra_pedida, 'gasolna')
  assert.equal(g.achada_por_aproximacao, true)
  assert.equal(g.total_saidas, 250)
})

await caso('palavra exata não vira aproximação; nome parecido ("Maria" com só "Mario" anotado) vira, para a IA confirmar', async () => {
  const exata = historicoDaBase(base(), HOJE, 'quanto gastei de gasolina?').busca_em_todo_o_historico[0]
  assert.equal(exata.palavra, 'gasolina')
  assert.ok(!('achada_por_aproximacao' in exata))
  const maria = historicoDaBase(base(), HOJE, 'quanto a Maria me pagou?').busca_em_todo_o_historico[0]
  assert.deepEqual([maria.palavra, maria.palavra_pedida, maria.achada_por_aproximacao, maria.total_entradas], ['mario', 'maria', true, 400])
})

await caso('palavra de 3 letras só exata ("lua" não vira "luz"); palavra sem parecido nenhum não acha nada', async () => {
  assert.deepEqual(historicoDaBase(base(), HOJE, 'quanto gastei de lua?').busca_em_todo_o_historico, [])
  assert.equal(historicoDaBase(base(), HOJE, 'quanto gastei de luz?').busca_em_todo_o_historico[0].total_saidas, 90)
  assert.deepEqual(historicoDaBase(base(), HOJE, 'quanto gastei de aluguel?').busca_em_todo_o_historico, [])
})

await caso('sinônimo: com os termos da IA, "o carro" junta gasolina e oficina num total só, sem contar duas vezes o lançamento que tem as duas', async () => {
  const h = historicoDaBase(base(), HOJE, 'quanto gastei com o carro?', ['gasolina', 'oficina', 'combustível'])
  assert.deepEqual(h.busca_combinada!.palavras.sort(), ['carro', 'gasolina', 'oficina'])
  // 120 + 80 + 300 + 50 (uma vez só) = 550
  assert.equal(h.busca_combinada!.total_saidas, 550)
  assert.equal(h.busca_combinada!.vezes, 4)
  // Sem os termos, "carro" sozinho só acha a oficina do carro.
  assert.equal(historicoDaBase(base(), HOJE, 'quanto gastei com o carro?').busca_combinada, null)
})

await caso('categoria sugerida como termo também entra (Transporte acha o uber)', async () => {
  const h = historicoDaBase(base(), HOJE, 'quanto gastei com locomoção?', ['transporte'])
  assert.equal(h.busca_em_todo_o_historico.find((x) => x.palavra === 'transporte')?.total_saidas, 30)
})

await caso('ponta a ponta: os termos_busca da IA de interpretação chegam até o resumo da IA que responde', async () => {
  semear()
  E.tabelas.lancamentos = [
    { user_id: U1, id: 'g1', tipo: 'saida', valor: 70, data: '2026-11-03', descricao: 'gasolina', carteira_id: 'nubank', categoria_id: null, pessoal: false },
    { user_id: U1, id: 'o1', tipo: 'saida', valor: 200, data: '2026-11-04', descricao: 'oficina', carteira_id: 'nubank', categoria_id: null, pessoal: false },
  ]
  ia.regras = [[/carro/, { intencao: 'pergunta', acoes: [], pergunta: 'quanto gastei com o carro?', correcao: null, falta: null, termos_busca: ['gasolina', 'oficina', 'x'.repeat(80)] }]]
  assert.equal(await msg('e o carro, quanto já gastei com ele'), 'RESPOSTA-DA-IA')
  const c = ia.ultimoResumo!.historico.busca_combinada
  // "carro" não está em nenhum lançamento deste cliente: só entram as palavras que existem (e o termo gigante foi descartado).
  assert.deepEqual([...c.palavras].sort(), ['gasolina', 'oficina'])
  assert.equal(c.total_saidas, 270)
})

await caso('print do Arthur (2026-12-06 21:44): "quando foi meus últimos lançamentos? pfvr" e a insistência "não pode consultar?" chegam à IA com a lista dos últimos, sem resposta fixa no caminho', async () => {
  semear()
  E.tabelas.lancamentos = [
    { user_id: U1, id: 'a1', tipo: 'saida', valor: 35, data: '2026-12-05', descricao: 'almoço', carteira_id: 'nubank', categoria_id: null, pessoal: false, criado_em: '2026-12-05T15:00:00Z' },
    { user_id: U1, id: 'a2', tipo: 'entrada', valor: 500, data: '2026-12-06', descricao: 'venda bolo', carteira_id: 'nubank', categoria_id: null, pessoal: false, criado_em: '2026-12-06T12:00:00Z' },
  ]
  const pergunta = { intencao: 'pergunta', acoes: [], pergunta: 'quais foram meus últimos lançamentos?', correcao: null, falta: null, termos_busca: [] }
  ia.regras = [[/lançamentos|consultar/, pergunta]]
  for (const texto of ['Granninha, quando foi\nMeus últimos lançamentos?\nPf R\nPfvr', 'Vc não pode consultar e pegar de lá?']) {
    ia.ultimoResumo = null
    assert.equal(await msg(texto), 'RESPOSTA-DA-IA', texto)
    assert.deepEqual(ia.ultimoResumo!.historico.ultimos_lancamentos.map((l: { descricao: string }) => l.descricao), ['venda bolo', 'almoço'], texto)
  }
})

fim()
process.exit(0)
