/**
 * Mês pelo nome e lista do mês saem do CÓDIGO (provocação de 2026-12-07): com a IA somando, "quanto gastei em novembro?" deu R$ 1.280
 * no lugar de 1.570 e a lista de novembro veio com datas inventadas. Mesma cliente de teste da provocação (Studio Camila).
 *   npx tsx test/mes-pelo-codigo.ts
 */
import assert from 'node:assert/strict'
import { mesPeloNome, perdeuAssunto, reconhecer, responderConsulta, type Base } from '../src/consultas.ts'

const HOJE = '2026-12-07'
let ok = 0
let falhas = 0
function caso(nome: string, fn: () => void) {
  try { fn(); ok++; console.log('  ok   ', nome) } catch (e) { falhas++; console.log('  FALHA', nome, '->', (e as Error).message.slice(0, 400)) }
}

const H: [string, 'entrada' | 'saida', number, string, string][] = [
  ['2026-10-05', 'entrada', 1200, 'Corte e escova Ana', 'servicos'], ['2026-10-05', 'saida', 900, 'Aluguel do salão', 'aluguel'],
  ['2026-10-12', 'saida', 230, 'Esmaltes', 'material'], ['2026-10-18', 'entrada', 800, 'Pacote de unhas', 'servicos'],
  ['2026-10-20', 'saida', 150, 'Gasolina', 'transporte'],
  ['2026-11-03', 'entrada', 1500, 'Progressiva Carla', 'servicos'], ['2026-11-05', 'saida', 900, 'Aluguel do salão', 'aluguel'],
  ['2026-11-08', 'saida', 120, 'Gasolina', 'transporte'], ['2026-11-10', 'saida', 180, 'Conta de luz', 'contas-casa'],
  ['2026-11-14', 'entrada', 650, 'Manicure da semana', 'servicos'], ['2026-11-15', 'saida', 200, 'Impulsionamento Instagram', 'marketing'],
  ['2026-11-22', 'entrada', 300, 'Kit hidratação', 'vendas'], ['2026-11-25', 'saida', 90, 'Gasolina', 'transporte'],
  ['2026-11-25', 'saida', 45, 'Almoço', 'alimentacao'], ['2026-11-28', 'entrada', 100, 'Pix do João', 'outras-entradas'],
  ['2026-11-30', 'saida', 35, 'Taxa da maquininha', 'taxas'],
  ['2026-12-01', 'entrada', 400, 'Escova Júlia', 'servicos'], ['2026-12-02', 'saida', 100, 'Gasolina', 'transporte'],
  ['2026-12-06', 'saida', 500, 'Retirada', 'retirada'], ['2026-12-06', 'entrada', 180, 'Design de sobrancelha', 'servicos'],
]
const base = (): Base => ({
  carteiras: [{ id: 'banco', nome: 'Nubank', tipo: 'banco', saldoInicial: 1000 }],
  lancs: H.map(([data, tipo, valor, descricao, categoriaId], i) => ({ id: `l${i}`, tipo, valor, data, descricao, carteiraId: 'banco', categoriaId, pessoal: categoriaId === 'retirada' })),
  categorias: [{ id: 'aluguel', nome: 'Aluguel' }, { id: 'transporte', nome: 'Transporte' }, { id: 'servicos', nome: 'Serviços prestados' }],
  fixas: [],
  contas: [],
})
const responder = (frase: string) => {
  const c = reconhecer(frase, HOJE)
  assert.ok(c, `"${frase}" tinha que sair do código, saiu null`)
  return responderConsulta(c, base(), HOJE)
}

console.log('mês pelo nome')
caso('"e quanto gastei em novembro?" dá 1.570 (a IA dava 1.280)', () => assert.match(responder('e quanto gastei em novembro?'), /Novembro: saiu R\$ 1\.570,00\./))
caso('"quanto faturei em novembro?" dá 2.550', () => assert.match(responder('quanto faturei em novembro?'), /Novembro: entrou R\$ 2\.550,00\./))
caso('"faturamento de outubro" dá 2.000', () => assert.match(responder('qual foi meu faturamento de outubro?'), /Outubro: entrou R\$ 2\.000,00\./))
caso('"saldo de novembro" é o resultado do mês, não o saldo da conta', () => {
  const t = responder('saldo de novembro')
  assert.match(t, /Novembro: entrou R\$ 2\.550,00, saiu R\$ 1\.570,00\./)
  assert.match(t, /Sobrou R\$ 980,00/)
})
caso('mês ainda não chegado é do ano passado ("dezembro" em março)', () => assert.equal(mesPeloNome('gastos de dezembro', '2027-03-10'), '2026-12'))
caso('dois meses na frase é comparação: fica com a IA', () => assert.equal(reconhecer('compara outubro e novembro', HOJE), null))
caso('mês com assunto ("gasolina em novembro") fica com a IA, que tem a busca', () => assert.equal(reconhecer('quanto gastei de gasolina em novembro?', HOJE), null))

console.log('lista do mês')
caso('"lista todos os gastos de novembro": todos, com a data real e o total que bate', () => {
  const t = responder('lista todos os gastos de novembro')
  for (const l of ['05/11: Aluguel do salão R$ 900,00', '08/11: Gasolina R$ 120,00', '10/11: Conta de luz R$ 180,00', '15/11: Impulsionamento Instagram R$ 200,00', '25/11: Gasolina R$ 90,00', '25/11: Almoço R$ 45,00', '30/11: Taxa da maquininha R$ 35,00'])
    assert.ok(t.includes(l), `faltou "${l}" em:\n${t}`)
  assert.ok(!/Progressiva|Manicure/.test(t), 'entrada não entra na lista de gastos')
  assert.match(t, /Total: saiu R\$ 1\.570,00\./)
})
caso('"o que eu lancei em outubro" mostra entradas e saídas', () => {
  const t = responder('o que eu lancei em outubro?')
  assert.match(t, /05\/10: Corte e escova Ana entrou R\$ 1\.200,00/)
  assert.match(t, /20\/10: Gasolina saiu R\$ 150,00/)
  assert.match(t, /Total: entrou R\$ 2\.000,00, saiu R\$ 1\.280,00\./)
})
caso('retirada aparece marcada e fica fora do total do negócio', () => {
  const t = responder('lista os gastos de dezembro')
  assert.match(t, /06\/12: Retirada R\$ 500,00 \(retirada do dono\)/)
  assert.match(t, /Total: saiu R\$ 100,00, fora R\$ 500,00 de retirada do dono\./)
})
caso('lista com assunto ("gastos de gasolina de novembro") fica com a IA', () => assert.equal(reconhecer('lista os gastos de gasolina de novembro', HOJE), null))
caso('"quem me pagou em novembro" fica com a IA', () => assert.equal(reconhecer('quem me pagou em novembro?', HOJE), null))
caso('lista de hoje, ontem e semana continua com a IA', () => {
  for (const f of ['o que eu lancei hoje?', 'me mostra o que eu lancei ontem', 'quais gastos dessa semana']) assert.equal(reconhecer(f, HOJE), null, f)
})

console.log('pergunta de data e reescrita')
caso('"quando foi a última vez que paguei aluguel?" não vira total do mês', () => assert.equal(reconhecer('quando foi a última vez que paguei aluguel?', HOJE), null))
caso('"que dia eu recebi da Carla" não vira total', () => assert.equal(reconhecer('que dia eu recebi da carla', HOJE), null))
caso('reescrita que perdeu "gazolina" não vale', () => assert.equal(perdeuAssunto('quanto gastei de gazolina no total', 'quanto gastei no total'), true))
caso('reescrita que corrigiu a digitação vale', () => assert.equal(perdeuAssunto('quanto gastei de gazolina no total', 'quanto gastei de gasolina no total'), false))
caso('reescrita que só arrumou o jeito de falar vale', () => assert.equal(perdeuAssunto('qto q eu faturei no mes passado', 'quanto faturei no mês passado'), false))

console.log(`\n${ok} ok, ${falhas} falha(s)`)
process.exit(falhas ? 1 : 0)
