/**
 * Conversa sem atrito: o que a auditoria de 2026-11-22 achou, travado em teste (IA falsa, banco falso).
 *
 *  - a conta habitual do cliente por descrição (2 a 3 vezes seguidas na mesma conta) dispensa a pergunta "de qual conta?";
 *  - as perguntas dizem o valor ("Luz de R$ 89,00: saiu de qual conta?") e não carregam um rodapé longo;
 *  - "qual foi meu maior gasto?" não é o total do mês; resultado negativo não vira "Sobrou -R$";
 *  - a IA de perguntas recebe os números por palavra ("gasolina"), já somados;
 *  - "não foi 200, foi 250" com a pergunta aberta corrige o que está esperando, em vez de se perder;
 *  - "apaga tudo", número sozinho, preço e "exclui minha conta" têm resposta certa;
 *  - saudação varia, acompanha a hora e só dá a dica a quem está começando; risada fica em silêncio.
 *   npx tsx test/conversa.ts
 */
import assert from 'node:assert/strict'
import { acao, acoes, caso, E, fim, HOJE, ia, lancsU1, msg, msgCompleta, msgFoto, msgPdf, NUM, SEM_ACAO, somaDias, U1, semPrincipal } from './_falsos.ts'

const { construirHabitos, habitoDeCarteira } = await import('../src/interpretar.ts')
const { reconhecer } = await import('../src/consultas.ts')
const { ehApagarTudo, valorSozinho } = await import('../src/atalhos.ts')
const { ehAssuntoDaConta, MANUAL } = await import('../src/ajuda.ts')
const { despedidaDe } = await import('../src/despedida.ts')
const { MSG, ABRE_SAUDACAO, confirma } = await import('../src/voz.ts')
const { limparNomeDeDocumento } = await import('../src/midia.ts')

let k = 0
const hist = (tipo: 'entrada' | 'saida', descricao: string, carteira_id: string, dias: number, categoria_id = 'material', valor = 50) =>
  E.tabelas.lancamentos.push({ user_id: U1, id: `h${++k}`, tipo, valor, data: somaDias(HOJE, -dias), carteira_id, descricao, categoria_id, pessoal: false })
const pendenteDe = () => (E.tabelas.conversas ?? []).find((c) => c.telefone === NUM)?.pendente as { tipo?: string; texto?: string } | undefined

/* ---------- conta habitual ---------- */

await caso('puro: o hábito só nasce com 2 ou 3 vezes seguidas na mesma conta', async () => {
  const h = construirHabitos([
    { descricao: 'Conta de luz', tipo: 'saida', carteira_id: 'nubank' }, { descricao: 'Luz', tipo: 'saida', carteira_id: 'nubank' },
    { descricao: 'Gasolina', tipo: 'saida', carteira_id: 'dinheiro' }, { descricao: 'Gasolina', tipo: 'saida', carteira_id: 'nubank' },
    { descricao: 'Corte Juliana', tipo: 'entrada', carteira_id: 'nubank' },
  ])
  assert.equal(h['saida:luz'], 'nubank', 'duas vezes na mesma conta: hábito')
  assert.equal(h['saida:gasolina'], undefined, 'duas contas diferentes: sem hábito')
  assert.equal(h['entrada:juliana'], undefined, 'uma vez só não basta')
  assert.equal(habitoDeCarteira('Luz do ponto', 'saida', h), 'nubank', 'acha pela palavra que identifica a coisa')
  assert.equal(habitoDeCarteira('Luz', 'entrada', h), undefined, 'entrada e saída não se misturam')
})

await caso('quem sempre paga a luz no Nubank não é perguntado: anota direto e diz a conta usada', async () => {
  hist('saida', 'Conta de luz', 'nubank', 10); hist('saida', 'Luz', 'nubank', 40); hist('saida', 'Conta de luz', 'nubank', 70)
  ia.regras = [[/luz/, acoes(acao({ valor: 89, descricao: 'Luz', meio: null, carteira_id: null }))]]
  const r = await msg('paguei 89 de luz')
  assert.match(r, /saiu R\$ 89,00/, r)
  assert.match(r, /Conta usada: Nubank, a mesma das outras vezes\. Se foi em outra, é só me dizer\./)
  const nova = lancsU1().filter((l) => l.valor === 89)
  assert.equal(nova.length, 1, 'gravou')
  assert.equal(nova[0].carteira_id, 'nubank')
})

await caso('sem hábito (contas misturadas ou uma vez só), continua perguntando', async () => {
  semPrincipal()
  hist('saida', 'Gasolina', 'dinheiro', 10); hist('saida', 'Gasolina', 'nubank', 40)
  ia.regras = [[/gasolina/, acoes(acao({ valor: 40, descricao: 'Gasolina', meio: null, carteira_id: null }))]]
  const r = await msg('gastei 40 de gasolina')
  assert.match(r, /Gasolina de R\$ 40,00: saiu de qual conta\?/, r)
})

await caso('quem diz o meio manda mais que o hábito: pix vai para banco, não para o dinheiro', async () => {
  hist('saida', 'Lanche', 'dinheiro', 5); hist('saida', 'Lanche', 'dinheiro', 20)
  ia.regras = [[/lanche/, acoes(acao({ valor: 30, descricao: 'Lanche', meio: 'pix', carteira_id: null }))]]
  const r = await msg('lanche 30 no pix')
  assert.match(r, /Nubank/, 'pix só pode ser banco')
  assert.doesNotMatch(r, /mesma das outras vezes/)
})

await caso('o hábito vale para entrada também', async () => {
  hist('entrada', 'Corte Juliana', 'dinheiro', 3, 'vendas', 35); hist('entrada', 'Juliana', 'dinheiro', 20, 'vendas', 35)
  ia.regras = [[/Juliana/, acoes(acao({ valor: 35, descricao: 'Corte Juliana', movimento: 'entrada', categoria_id: 'vendas', meio: null, carteira_id: null }))]]
  const r = await msg('recebi 35 da Juliana')
  assert.match(r, /entrou R\$ 35,00/, r)
  assert.match(r, /Conta usada: Dinheiro, a mesma das outras vezes/)
})

/* ---------- perguntas mais claras ---------- */

await caso('a pergunta de conta diz o valor e tem um rodapé curto', async () => {
  semPrincipal()
  ia.regras = [[/aluguel/, acoes(acao({ valor: 900, descricao: 'Aluguel do ponto', meio: null, carteira_id: null }))], [/serviço/, acoes(acao({ valor: 300, descricao: 'Serviço', movimento: 'entrada', categoria_id: 'vendas', meio: null, carteira_id: null }))]]
  const a = await msg('paguei o aluguel 900')
  assert.match(a, /^Aluguel do ponto de R\$ 900,00: saiu de qual conta\?\n1\. Nubank\n2\. Dinheiro\n3\. Cartão Inter\n\nOutra conta\? Cadastre em .*\/ajustes e me mande de novo\.$/, a)
  const e = await msg('recebi 300 de serviço')
  assert.match(e, /^Serviço de R\$ 300,00: caiu em qual conta\?/, e)
})

await caso('a pergunta "negócio ou casa" diz o valor e o que acontece depois, sem "Depois eu lembro"', async () => {
  ia.regras = [[/internet/, acoes(acao({ valor: 100, descricao: 'Internet', meio: 'pix', talvez_pessoal: true }))]]
  const r = await msg('internet 100')
  assert.match(r, /^Internet de R\$ 100,00: é gasto do negócio ou da casa\?\n1\. Do negócio\n2\. Pessoal \(da casa\)\nDa próxima vez eu já sei\.$/, r)
})

/* ---------- consultas ---------- */

await caso('pergunta de ranking e comparação não vira o total do mês', async () => {
  for (const f of ['qual foi meu maior gasto?', 'o que mais saiu esse mês?', 'compara esse mês com o mês passado', 'qual a média de gastos por mês?', 'qual meu menor gasto?']) assert.equal(reconhecer(f), null, f)
  for (const f of ['quanto sobrou esse mês?', 'qual meu saldo?', 'quanto entrou hoje?', 'o que vence essa semana?']) assert.notEqual(reconhecer(f), null, f)
})

await caso('mês no vermelho (consulta direta): "Ficou R$ X abaixo", nunca "Sobrou -R$"', async () => {
  hist('entrada', 'Serviço', 'nubank', 2, 'vendas', 1000); hist('saida', 'Material', 'nubank', 3, 'material', 1500)
  const r = await msg('quanto sobrou esse mês?')
  assert.match(r, /Ficou R\$ 500,00 abaixo: saiu mais do que entrou\./, r)
  assert.doesNotMatch(r, /Sobrou -/)
})

await caso('a IA de perguntas recebe os números por palavra, já somados, e a regra de não vazar jargão', async () => {
  hist('saida', 'Gasolina', 'dinheiro', 2, 'outras-saidas', 40); hist('saida', 'Gasolina moto', 'dinheiro', 6, 'outras-saidas', 25); hist('entrada', 'Corte Juliana', 'nubank', 1, 'vendas', 90)
  ia.regras = [[/de gasolina/, { ...SEM_ACAO, intencao: 'pergunta', pergunta: 'quanto gastei de gasolina' }]]
  await msg('quanto gastei de gasolina esse mês?')
  assert.equal(ia.chamadas.resposta, 1)
  assert.equal(ia.ultimoResumo?.por_palavra.mes_atual.saidas.gasolina, 65, 'as duas gasolinas já somadas')
  assert.equal(ia.ultimoResumo?.por_palavra.mes_atual.entradas.juliana, 90)
  assert.ok(Array.isArray(ia.ultimoResumo?.por_descricao.mes_atual.saidas), 'e por descrição, para "quem mais me pagou"')
  assert.match(ia.ultimoSistemaPergunta, /Nunca diga a palavra "resumo"/)
  assert.match(ia.ultimoSistemaPergunta, /nunca "não tenho"/)
  assert.match(ia.ultimoSistemaPergunta, /Nunca diga "anotei"/)
})

/* ---------- correção com pergunta aberta ---------- */

await caso('"não foi 200, foi 250" com a pergunta aberta corrige o registro que espera, e a pergunta segue', async () => {
  semPrincipal()
  E.tabelas.conversas = [{ telefone: NUM, user_id: U1, pendente: { tipo: 'pergunta', texto: 'recebi 200 do João', pergunta: 'x', opcoes: [{ id: 'nubank', nome: 'Nubank' }, { id: 'dinheiro', nome: 'Dinheiro' }], forcar: {}, origem: 'texto' }, atualizado_em: new Date().toISOString() }]
  ia.regras = [
    [/não foi 200, foi 250/, { ...SEM_ACAO, intencao: 'corrigir', correcao: 'foi 250' }],
    [/Correção: foi 250/, acoes(acao({ valor: 250, descricao: 'João', movimento: 'entrada', categoria_id: 'vendas', meio: null, carteira_id: null }))],
  ]
  const r = await msg('não foi 200, foi 250')
  assert.doesNotMatch(r, /Não achei o lançamento/, r)
  assert.match(r, /João de R\$ 250,00: caiu em qual conta\?/, r)
  assert.match(pendenteDe()?.texto ?? '', /Correção: foi 250/, 'a pergunta guardada já carrega a correção')
  assert.equal(lancsU1().length, 0, 'nada gravado até ela dizer a conta')
})

/* ---------- atalhos ---------- */

await caso('puro: "apaga tudo" e número sozinho', async () => {
  for (const f of ['apaga tudo', 'Apague tudo', 'limpa todos os lançamentos', 'zera tudo', 'apaga todos os meus registros', 'deleta tudo por favor']) assert.equal(ehApagarTudo(f), true, f)
  for (const f of ['apaga o último', 'apaga isso', 'desfazer', 'recebi tudo', 'quanto sobrou']) assert.equal(ehApagarTudo(f), false, f)
  assert.equal(valorSozinho('150'), 150); assert.equal(valorSozinho('R$ 1.250,50'), 1250.5); assert.equal(valorSozinho('20 reais'), 20); assert.equal(valorSozinho('50 conto'), 50)
  for (const f of ['1', '2', '7', 'pix 50', 'recebi 150', '150 de luz', '', '0']) assert.equal(valorSozinho(f), null, `"${f}" não é valor sozinho`)
})

await caso('"apaga tudo": diz o que ela faz de verdade, sem IA e sem desfazer nada', async () => {
  ia.regras = [[/luz/, acoes(acao({ valor: 89, descricao: 'Luz' }))]]
  await msg('paguei 89 de luz')
  const antes = ia.chamadas.interpretacao
  const r = await msg('apaga tudo')
  assert.equal(r, MSG.apagarTudo)
  assert.match(r, /^Apagar tudo de uma vez é só pelo painel/)
  assert.equal(ia.chamadas.interpretacao, antes, 'não gastou IA')
  assert.equal(lancsU1().length, 1, 'e não apagou nada')
})

await caso('número sozinho: pergunta "de quê?", guarda a pergunta e fecha o registro na resposta', async () => {
  const r = await msg('150')
  assert.equal(r, 'R$ 150,00 de quê? Entrou ou saiu?')
  assert.equal(pendenteDe()?.tipo, 'pergunta')
  assert.equal(ia.chamadas.interpretacao, 0)
  ia.regras = [[/da Juliana/, acoes(acao({ valor: 150, descricao: 'Juliana', movimento: 'entrada', categoria_id: 'vendas', meio: 'pix' }))]]
  const r2 = await msg('recebi da Juliana no pix')
  assert.match(r2, /entrou R\$ 150,00/, r2)
  assert.equal(lancsU1().length, 1)
})

await caso('"1" solto não vira pergunta de valor (é resposta de lista)', async () => {
  ia.regras = [[/^.*$/, SEM_ACAO]]
  const r = await msg('1')
  assert.doesNotMatch(r, /de quê\?/)
})

await caso('puro: assunto da conta e da assinatura vai para a ajuda, e registro com a mesma palavra não', async () => {
  for (const f of ['como cancelo minha assinatura?', 'exclui minha conta', 'quero cancelar a conta', 'quanto custa isso?', 'quanto você cobra de comissão?', 'qual o preço do plano da granninha', 'esqueci minha senha', 'quero trocar meu número', 'é grátis?', 'tem período de teste?']) assert.equal(ehAssuntoDaConta(f), true, f)
  for (const f of ['paguei a mensalidade da academia', 'recebi a assinatura do cliente', 'quanto eu pago de luz', 'assinatura netflix', 'quanto custa o material?', 'recebi 50', 'quanto sobrou']) assert.equal(ehAssuntoDaConta(f), false, f)
})

await caso('"exclui minha conta" e "quanto custa isso?" vão para a ajuda (sem a IA de classificação)', async () => {
  const a = await msg('exclui minha conta')
  assert.equal(ia.chamadas.ajuda, 1)
  assert.equal(ia.chamadas.interpretacao, 0)
  assert.ok(a.length > 0)
  await msg('quanto custa isso?')
  assert.equal(ia.chamadas.ajuda, 2)
  assert.equal(ia.chamadas.interpretacao, 0)
  assert.match(MANUAL, /Excluir minha conta/)
  assert.match(MANUAL, /Cancelar assinatura/)
  assert.match(ia.ultimaAjuda.sistema, /NUNCA invente uma resposta/)
})

/* ---------- saudação e risada ---------- */

await caso('saudação acompanha a hora, varia e dá a dica de ajuda só a quem está começando', async () => {
  ia.regras = [[/oi|bom dia|boa tarde/, { ...SEM_ACAO, intencao: 'saudacao' }]]
  const novo = await msg('bom dia')
  assert.match(novo, /^Bom dia, Arthur! /)
  assert.match(novo, /pedir ajuda/, 'quem está começando recebe a dica')
  for (let i = 0; i < 6; i++) hist('saida', `Gasto ${i}`, 'nubank', i + 1)
  const veterano = await msg('boa tarde')
  assert.match(veterano, /^Boa tarde, Arthur! /)
  assert.doesNotMatch(veterano, /pedir ajuda/, 'quem já usa não ouve a dica de novo')
  const oi = await msg('oi')
  assert.match(oi, new RegExp(`^(${ABRE_SAUDACAO.join('|')}), Arthur! `))
  assert.ok(oi.length < 60, 'curta')
})

await caso('risada fica em silêncio, sem IA e sem resposta', async () => {
  for (const f of ['kkkkk', 'kkk', 'KKKKKKK', 'haha', 'hahaha', 'rsrs', 'kk', 'ahahah']) assert.equal(despedidaDe(f), 'silencio', f)
  const r = await msg('kkkkkkk')
  assert.equal(r, '')
  assert.equal(ia.chamadas.interpretacao + ia.chamadas.ajuda, 0)
  assert.equal(despedidaDe('kkk, paguei a luz'), null, 'risada com pedido segue o fluxo')
})

/* ---------- dica de categoria ---------- */

await caso('a dica de "Outros" usa o nome do que foi anotado, só para quem está começando e nunca em conta fixa', async () => {
  ia.regras = [
    [/barbante/, acoes(acao({ valor: 12, descricao: 'Barbante', categoria_id: null }))],
    [/aluguel/, acoes(acao({ tipo_acao: 'recorrente', valor: 900, descricao: 'Aluguel', dia_do_mes: 10, categoria_id: null, meio: null }))],
  ]
  const a = await msg('barbante 12 no pix')
  assert.match(a, /Ficou em "Outros"\. Quer uma categoria só pra Barbante\? É só responder: criar categoria Barbante/, a)
  assert.doesNotMatch(a, /Combustível/, 'sem o exemplo que não tem a ver')
  const f = await msg('aluguel 900 todo dia 10')
  assert.doesNotMatch(f, /Ficou em "Outros"/, 'conta fixa não leva a dica')
  for (let i = 0; i < 6; i++) hist('saida', `Gasto ${i}`, 'nubank', i + 1)
  const b = await msg('barbante 12 no pix')
  assert.doesNotMatch(b, /Ficou em "Outros"/, 'quem já usa não é cutucado')
})

/* ---------- fatura em PDF ---------- */

const FATURA = { tipo: 'fatura_cartao', meio: null, vencimento: '2026-12-10', resumo: 'Fatura do cartão', transacoes: [
  { descricao: 'Posto Shell', valor: 180, movimento: 'saida', data: '2026-11-05' }, { descricao: 'Papelaria Central', valor: 64.7, movimento: 'saida', data: '2026-11-12' },
  { descricao: 'Distribuidora Silva', valor: 245, movimento: 'saida', data: '2026-11-18' },
] }

await caso('fatura com UM cartão: uma pergunta só, e o "sim" já importa nesse cartão', async () => {
  ia.documento = FATURA
  const a = await msgPdf('fatura.pdf')
  assert.equal(a.status, 'pergunta')
  assert.match(a.resposta, /Li a fatura: 3 compras, somando R\$ 489,70, com vencimento em 10\/12\./)
  assert.match(a.resposta, /Quer que eu anote no Cartão Inter\?$/)
  assert.doesNotMatch(a.resposta, /número do cartão/, 'com um cartão só não pede número')
  const b = await msg('sim')
  assert.match(b, /Pronto, anotei as 3 compras no Cartão Inter, somando R\$ 489,70/, b)
  assert.doesNotMatch(b, /Em qual cartão/)
  assert.equal(lancsU1().filter((l) => l.tipo === 'compra_cartao').length, 3)
})

await caso('fatura com 2 compras IGUAIS no mesmo dia e 1 já anotada: anota só a que falta (e as duas, se nenhuma estava anotada)', async () => {
  const DUAS = { ...FATURA, transacoes: [
    { descricao: 'Padaria', valor: 8, movimento: 'saida', data: '2026-11-05' }, { descricao: 'Padaria', valor: 8, movimento: 'saida', data: '2026-11-05' },
  ] }
  const compras = () => lancsU1().filter((l) => l.tipo === 'compra_cartao')
  E.tabelas.lancamentos.push({ user_id: U1, id: 'ja-1', tipo: 'compra_cartao', valor: 8, data: '2026-11-05', carteira_id: 'cartao', descricao: 'Padaria', pessoal: false, fatura: '2026-12' })
  ia.documento = DUAS
  await msgPdf('fatura.pdf')
  assert.match(await msg('sim'), /anotei/, 'respondeu que não havia nada a anotar')
  assert.equal(compras().length, 2, 'a compra repetida de verdade foi pulada: a fatura ficou menor que a real')
  E.tabelas.lancamentos = E.tabelas.lancamentos.filter((l) => l.user_id !== U1)
  ia.documento = DUAS
  await msgPdf('fatura.pdf')
  await msg('sim')
  assert.equal(compras().length, 2, 'sem nenhuma anotada, entram as duas')
})

await caso('fatura com um cartão: "não" não importa nada, e o número "1" também continua valendo', async () => {
  ia.documento = FATURA
  await msgPdf('fatura.pdf')
  assert.match(await msg('não'), /Beleza, deixei a fatura quieta/)
  assert.equal(lancsU1().length, 0)
  await msgPdf('fatura.pdf')
  assert.match(await msg('1'), /anotei as 3 compras no Cartão Inter/)
})

await caso('fatura com DOIS cartões: pergunta o número, e o "sim" ainda pergunta qual', async () => {
  E.tabelas.carteiras.push({ user_id: U1, id: 'cartao2', nome: 'Nubank Cartão', tipo: 'cartao', saldo_inicial: 0, padrao: false, fechamento: 5, vencimento: 12, conta_pagamento_id: 'nubank' })
  ia.documento = FATURA
  const a = await msgPdf('fatura.pdf')
  assert.match(a.resposta, /Quer que eu anote\? Só me diz em qual cartão:\n1\. Cartão Inter\n2\. Nubank Cartão/, a.resposta)
  const b = await msg('sim')
  assert.match(b, /Em qual cartão\? Me manda o número:\n1\. Cartão Inter\n2\. Nubank Cartão/, b)
  const c = await msg('2')
  assert.match(c, /anotei as 3 compras no Nubank Cartão/, c)
  assert.equal(lancsU1().filter((l) => l.carteira_id === 'cartao2').length, 3)
})

/* ---------- A11: cartão com mais de 1000 compras (o banco devolve no máximo 1000 linhas por leitura) ---------- */

const { contextoDe } = await import('../src/banco.ts')
/** Compras antigas no cartão, gravadas antes de tudo: numa leitura sem paginar elas ocupam as 1000 linhas e o que veio depois some. */
const comprasAntigas = (n: number) => {
  for (let i = 0; i < n; i++) E.tabelas.lancamentos.push({ user_id: U1, id: `antiga-${String(i).padStart(4, '0')}`, tipo: 'compra_cartao', valor: 10, data: '2025-01-15', carteira_id: 'cartao', descricao: `Compra ${i}`, pessoal: false, fatura: '2025-01' })
}

await caso('compra no cartão com vencimento dia 30 numa fatura de fevereiro: a confirmação diz "vence 28/02", não "30/02"', async () => {
  const cartao = E.tabelas.carteiras.find((c) => c.id === 'cartao')!
  cartao.fechamento = 25
  cartao.vencimento = 30
  const { executar } = await import('../src/executar.ts')
  const ctx = await contextoDe(U1, HOJE)
  const r = await executar(U1, ctx, [{ ...acao({ valor: 50, movimento: 'saida', meio: 'credito', carteira_id: 'cartao', descricao: 'Mercado', data: '2027-01-28' }), noCartao: true, fatura: '2027-02' } as never], 'texto', null)
  assert.match(r.linhas.join('\n'), /vence 28\/02/, r.linhas.join(' | '))
})

await caso('A11: 1200 compras já pagas e uma nova de R$ 100: a fatura em aberto é R$ 100 (é dela que sai o "paguei a fatura")', async () => {
  comprasAntigas(1200)
  E.tabelas.lancamentos.push(
    { user_id: U1, id: 'pg-2025-01', tipo: 'transferencia', valor: 12000, data: '2025-02-10', carteira_id: 'nubank', carteira_destino_id: 'cartao', descricao: 'Fatura', pessoal: false },
    { user_id: U1, id: 'nova', tipo: 'compra_cartao', valor: 100, data: HOJE, carteira_id: 'cartao', descricao: 'Mercado', pessoal: false, fatura: HOJE.slice(0, 7) },
  )
  const ctx = await contextoDe(U1, HOJE)
  assert.deepEqual((ctx.faturasAbertas ?? []).map((f) => [f.cartaoId, f.falta]), [['cartao', 100]], 'o teto de 1000 linhas cortou compras e a fatura saiu errada')
})

await caso('A11: com 1200 compras antigas no cartão, importar a mesma fatura duas vezes não duplica', async () => {
  comprasAntigas(1200)
  ia.documento = FATURA
  await msgPdf('fatura.pdf')
  assert.match(await msg('sim'), /anotei as 3 compras no Cartão Inter/)
  ia.documento = FATURA
  await msgPdf('fatura.pdf')
  const b = await msg('sim')
  assert.equal(lancsU1().filter((l) => l.tipo === 'compra_cartao' && !String(l.id).startsWith('antiga-')).length, 3, 'importou em dobro: ' + b)
  assert.match(b, /Todas as 3 compras dessa fatura já estavam anotadas/, b)
})

/* ---------- nome de comprovante ---------- */

await caso('puro: nome de comprovante sem LTDA/SA e sem GRITAR, e nome normal fica como está', async () => {
  assert.equal(limparNomeDeDocumento('CEMIG DISTRIBUICAO SA'), 'Cemig Distribuicao')
  assert.equal(limparNomeDeDocumento('DISTRIBUIDORA SILVA LTDA'), 'Distribuidora Silva')
  assert.equal(limparNomeDeDocumento('PADARIA DA ESQUINA ME'), 'Padaria da Esquina')
  assert.equal(limparNomeDeDocumento('COMERCIAL JOSE E FILHOS S/A'), 'Comercial Jose e Filhos')
  assert.equal(limparNomeDeDocumento('TARIFA PACOTE SERVICOS'), 'Tarifa Pacote Servicos')
  assert.equal(limparNomeDeDocumento('CEMIG'), 'Cemig', 'sigla longa em maiúsculas também ganha caixa normal')
  for (const ok of ['Juliana Souza', 'iFood *Restaurante Sabor', 'Posto Shell', 'Amazon Marketplace 2/4', 'Casa', 'BB']) assert.equal(limparNomeDeDocumento(ok), ok, `"${ok}" não é mexido`)
})

await caso('a dica de categoria não repete razão social: nome longo vira "esse tipo de gasto"', async () => {
  assert.match(confirma.dicaCategoria('Barbante'), /Quer uma categoria só pra Barbante\? É só responder: criar categoria Barbante/)
  const longa = confirma.dicaCategoria('Cemig Distribuicao Energia')
  assert.match(longa, /categoria própria pra esse tipo de gasto/)
  assert.doesNotMatch(longa, /Cemig/)
})

await caso('foto de boleto da CEMIG: o cartão mostra "Cemig Distribuicao", não a razão social em maiúsculas', async () => {
  ia.documento = { tipo: 'comprovante', meio: 'boleto', vencimento: null, resumo: 'Boleto pago', transacoes: [{ descricao: 'CEMIG DISTRIBUICAO SA', valor: 189.9, movimento: 'saida', data: null }] }
  // A regra só casa se o texto que chegou na IA de interpretação já tem o nome limpo.
  ia.regras = [[/de Cemig Distribuicao /, acoes(acao({ valor: 189.9, descricao: 'Cemig Distribuicao', categoria_id: null, meio: 'boleto', carteira_id: 'nubank' }))]]
  const r = await msgFoto('cemig.png')
  assert.match(r.resposta, /saiu R\$ 189,90/, r.resposta)
  assert.match(r.resposta, /Cemig Distribuicao · /, r.resposta)
  assert.doesNotMatch(r.resposta, /CEMIG DISTRIBUICAO SA/)
  assert.match(r.resposta, /Quer uma categoria só pra Cemig Distribuicao\?/, 'a dica usa o nome limpo (curto o bastante)')
  assert.doesNotMatch(r.resposta, /CEMIG|SA\?/, 'nenhum rastro da razão social em maiúsculas')
})

/* ---------- foto sem valor ---------- */

await caso('imagem que não é comprovante: diz que não parece comprovante, sem a palavra "arquivo"', async () => {
  ia.documento = { tipo: 'outro', meio: null, vencimento: null, resumo: 'Receita de bolo', transacoes: [] }
  const r = await msgFoto('bolo.png')
  assert.equal(r.status, 'pergunta')
  assert.equal(r.resposta, 'Isso não parece um comprovante. Se foi um gasto ou uma venda, me diz o que foi e quanto.')
  assert.doesNotMatch(r.resposta, /arquivo/)
  assert.equal(lancsU1().length, 0)
})

await caso('comprovante que não deu para ler: foto pede de mais perto, PDF pede o valor', async () => {
  ia.documento = { tipo: 'comprovante', meio: null, vencimento: null, resumo: 'Comprovante borrado', transacoes: [] }
  const f = await msgFoto('borrada.png')
  assert.match(f.resposta, /Não consegui ler o valor nessa foto\. Tenta mandar de mais perto, ou me diz o que foi e quanto\./)
  const p = await msgPdf('doc.pdf')
  assert.match(p.resposta, /Não consegui ler o valor nesse PDF\. Me diz o que foi e quanto que eu anoto\./)
  assert.doesNotMatch(f.resposta + p.resposta, /arquivo/)
})

await caso('depois da foto sem valor, a pessoa responde em texto e o registro fecha normal', async () => {
  ia.documento = { tipo: 'outro', meio: null, vencimento: null, resumo: 'Imagem', transacoes: [] }
  await msgFoto('qualquer.png')
  ia.regras = [[/paguei 80 de material/, acoes(acao({ valor: 80, descricao: 'Material', meio: 'pix' }))]]
  const r = await msg('paguei 80 de material no pix')
  assert.match(r, /saiu R\$ 80,00/, r)
  assert.equal(lancsU1().length, 1)
})

/* ---------- valor diferente da conta em aberto ---------- */

const contaDe = (id: string) => (E.tabelas.contas ?? []).find((c) => c.user_id === U1 && c.id === id)
const ENERGIA_140 = [[/energia/, acoes(acao({ valor: 140, descricao: 'Energia', meio: 'pix' }))]] as [RegExp, unknown][]

await caso('"paguei 140 de energia" com a conta de 150 em aberto: pergunta antes de gravar', async () => {
  ia.regras = ENERGIA_140
  const r = await msgCompleta('paguei 140 de energia no pix')
  assert.equal(r.status, 'pergunta')
  assert.match(r.resposta, /^A conta de Energia está em R\$ 150,00 \(vence \d\d\/\d\d\), e você disse R\$ 140,00\.\n1\. Dar baixa na conta, pagando R\$ 140,00\n2\. Anotar como outro gasto e deixar a conta aberta\n\nMe manda o número\.$/, r.resposta)
  assert.equal(lancsU1().length, 0, 'nada gravado até ela escolher')
  assert.equal(contaDe('c1')?.status, 'aberta')
})

await caso('resposta 1: dá baixa na conta pagando o valor dito (R$ 140, não R$ 150)', async () => {
  ia.regras = ENERGIA_140
  await msg('paguei 140 de energia no pix')
  const r = await msg('1')
  assert.match(r, /Conta paga: R\$ 140,00\./, r)
  assert.equal(contaDe('c1')?.status, 'paga', 'a conta fecha')
  const l = lancsU1()
  assert.equal(l.length, 1)
  assert.equal(Number(l[0].valor), 140, 'o lançamento é o que ela pagou de verdade')
})

await caso('resposta 2: anota à parte e deixa a conta aberta', async () => {
  ia.regras = ENERGIA_140
  await msg('paguei 140 de energia no pix')
  const r = await msg('2')
  assert.match(r, /saiu R\$ 140,00/, r)
  assert.equal(contaDe('c1')?.status, 'aberta', 'a conta de 150 segue aberta')
  assert.equal(lancsU1().length, 1)
})

await caso('conta a receber: "recebendo" e "outro recebimento"; 1 dá baixa', async () => {
  ia.regras = [[/Joana/, acoes(acao({ valor: 250, descricao: 'Joana', movimento: 'entrada', categoria_id: 'vendas', meio: 'pix' }))]]
  const r = await msgCompleta('a Joana me pagou 250 no pix')
  assert.match(r.resposta, /^A conta de Joana está em R\$ 300,00 .*\n1\. Dar baixa na conta, recebendo R\$ 250,00\n2\. Anotar como outro recebimento e deixar a conta aberta/s, r.resposta)
  const ok = await msg('1')
  assert.match(ok, /Boa, recebeu R\$ 250,00\./, ok)
  assert.equal(contaDe('c2')?.status, 'paga')
})

await caso('mesmo valor da conta, outro nome ou o "boleto" do meio de pagamento: não pergunta nada', async () => {
  ia.regras = [
    [/energia/, acoes(acao({ tipo_acao: 'baixar_conta', valor: 150, descricao: 'Energia', conta_id: 'c1', meio: 'pix' }))],
    [/gasolina/, acoes(acao({ valor: 140, descricao: 'Gasolina', meio: 'pix' }))],
    [/fornecedor/, acoes(acao({ valor: 200, descricao: 'Fornecedor', meio: 'boleto' }))],
  ]
  assert.match(await msg('paguei 150 de energia'), /Conta paga: R\$ 150,00\./)
  assert.match(await msg('paguei 140 de gasolina no pix'), /saiu R\$ 140,00/)
  assert.match(await msg('paguei 200 do fornecedor no boleto'), /saiu R\$ 200,00/, 'a conta "Boleto velho" não conta só porque a frase diz boleto')
})

await caso('outra coisa no lugar de 1 ou 2: responde a outra coisa, nada é gravado às cegas, e a pergunta volta UMA vez', async () => {
  ia.regras = ENERGIA_140
  await msg('paguei 140 de energia no pix')
  const r = await msg('quanto sobrou esse mês?')
  // A resposta à outra pergunta vem primeiro; a pergunta da conta volta separada, no fim (antes ela sumia e o pagamento de 140 se perdia).
  assert.match(r, /^Este mês/)
  assert.match(r, /E ficou esse aqui esperando:\nA conta de Energia está em R\$ 150,00/)
  assert.equal(lancsU1().length, 0)
  assert.equal(contaDe('c1')?.status, 'aberta')
  // Ignorada de novo: sai, dizendo o que ficou sem anotar. Nada é gravado.
  const r2 = await msg('quanto sobrou esse mês?')
  assert.doesNotMatch(r2, /Dar baixa/)
  assert.match(r2, /Ficou sem anotar, porque a pergunta ficou sem resposta: "paguei 140 de energia no pix"/)
  assert.equal(lancsU1().length, 0)
  assert.equal(contaDe('c1')?.status, 'aberta')
})

/* ---------- conta que ficou negativa ---------- */

await caso('transferir mais do que tem no caixa: avisa que a conta ficou negativa, com o número', async () => {
  ia.regras = [[/caixa/, acoes(acao({ tipo_acao: 'transferencia', valor: 500, descricao: 'Caixa para Nubank', movimento: null, carteira_id: 'dinheiro', carteira_destino_id: 'nubank', meio: null }))]]
  const r = await msg('transferi 500 do caixa pro nubank')
  assert.match(r, /Atenção: Dinheiro ficou negativo, -R\$ 450,00\. Se foi engano de valor ou de conta, é só me dizer\./, r)
  assert.match(r, /Errou\? É só responder DESFAZER\.$/)
})

await caso('saída que mantém a conta positiva não avisa nada', async () => {
  ia.regras = [[/lanche/, acoes(acao({ valor: 20, descricao: 'Lanche', meio: 'dinheiro', carteira_id: 'dinheiro' }))]]
  const r = await msg('lanche 20 no dinheiro')
  assert.match(r, /saiu R\$ 20,00/)
  assert.doesNotMatch(r, /negativo/)
})

await caso('quem já estava negativo não é avisado de novo a cada registro', async () => {
  ia.regras = [
    [/caixa/, acoes(acao({ tipo_acao: 'transferencia', valor: 500, descricao: 'Caixa para Nubank', movimento: null, carteira_id: 'dinheiro', carteira_destino_id: 'nubank', meio: null }))],
    [/lanche/, acoes(acao({ valor: 30, descricao: 'Lanche', meio: 'dinheiro', carteira_id: 'dinheiro' }))],
  ]
  assert.match(await msg('transferi 500 do caixa pro nubank'), /ficou negativo/)
  const r = await msg('lanche 30 no dinheiro')
  assert.match(r, /saiu R\$ 30,00/)
  assert.doesNotMatch(r, /negativo/, 'já era negativo antes desta mensagem')
})

/* ---------- "paguei X todo mês" e valores diferentes ---------- */

await caso('"paguei o aluguel, 900, todo dia N" (N já chegou): registra a fixa e o pagamento deste mês', async () => {
  const dia = Number(HOJE.slice(8, 10))
  ia.regras = [[/aluguel/, acoes(acao({ tipo_acao: 'recorrente', valor: 900, descricao: 'Aluguel do ponto', dia_do_mes: dia, categoria_id: null, meio: 'pix' }))]]
  const r = await msg(`paguei o aluguel do ponto, 900, todo dia ${dia}`)
  assert.match(r, /Anotei a conta fixa: Aluguel do ponto de R\$ 900,00 todo dia/, r)
  assert.match(r, /saiu R\$ 900,00/, 'e o pagamento deste mês também')
  const pago = lancsU1().filter((l) => Number(l.valor) === 900)
  assert.equal(pago.length, 1)
  assert.equal(pago[0].data, `${HOJE.slice(0, 7)}-${String(dia).padStart(2, '0')}`)
  assert.equal(E.tabelas.contas.filter((c) => c.descricao === 'Aluguel do ponto' && String(c.vencimento).slice(0, 7) === HOJE.slice(0, 7)).length, 0, 'R$ 900 pagos e R$ 900 em aberto no mesmo mês')
  assert.ok(E.tabelas.contas.some((c) => c.descricao === 'Aluguel do ponto'), 'as contas dos próximos meses nascem')
})

await caso('o prompt manda uma ação por valor quando os valores são diferentes, e soma só quantidade vezes o mesmo preço', async () => {
  await msg('oi')
  ia.regras = [[/^.*$/, SEM_ACAO]]
  await msg('vendi um corte de 35 e outro de 40')
  assert.match(ia.ultimoSistema, /Valores DIFERENTES citados um a um \("um de 35, outro de 40 e outro de 50"\) são uma ação para cada valor, nunca uma soma\./)
  assert.match(ia.ultimoSistema, /quantidade vezes o MESMO preço \("3 cortes de 50", "2 escovas de 60"\) é UMA ação com o total/)
})

fim()
