/**
 * Ajuda natural da Granninha: quem pede ajuda recebe uma resposta em conversa, baseada só no que ela faz de verdade.
 *
 *  - pedido geral ("ajuda", "o que você faz?", "você é um robô?") é decidido por código, sem gastar a IA de classificação;
 *  - dúvida específica ("dá pra mandar áudio?") chega pela IA como intenção "ajuda" e é respondida com o MANUAL;
 *  - frase de registro que só contém a palavra "ajuda" NUNCA vira pedido de ajuda (nada de perder lançamento);
 *  - IA fora, resposta vazia ou com link de fora: a pessoa recebe a ajuda fixa, nunca fica sem resposta nem recebe link alheio;
 *  - ajuda no meio de uma pergunta não vira a resposta da pergunta, e a pergunta continua em aberto.
 *   npx tsx test/ajuda.ts
 */
import assert from 'node:assert/strict'
import { acao, acoes, caso, E, fim, ia, lancsU1, msg, NUM, SEM_ACAO } from './_falsos.ts'

const { ehPedidoDeAjuda, MANUAL, ajudaFixa, ehComandoAjuda, modoDuvidas, fraseDoComando } = await import('../src/ajuda.ts')
const { ehConfigurar } = await import('../src/config-whats.ts')

const AJUDA_IA = { ...SEM_ACAO, intencao: 'ajuda' }

await caso('pedido geral de ajuda: responde com a IA da ajuda, sem gastar a classificação', async () => {
  const frases = ['me ajuda', 'preciso de ajuda', 'o que você faz?', 'oq vc faz', 'como funciona?', 'como eu uso isso?', 'quem é você?', 'você é um robô?', 'vc é uma pessoa de verdade?', 'não entendi', 'to perdida', 'pra que serve?', 'no que você pode me ajudar?']
  for (const f of frases) {
    const antes = ia.chamadas.ajuda
    const r = await msg(f)
    assert.equal(ia.chamadas.ajuda, antes + 1, `"${f}" devia chamar a ajuda`)
    assert.match(r, /Granninha/, `"${f}" devia receber a resposta da ajuda`)
  }
  assert.equal(ia.chamadas.interpretacao, 0, 'nenhuma dessas gastou a IA de classificação')
  assert.equal(lancsU1().length, 0, 'ajuda não grava nada')
})

await caso('/ajuda, ajuda, menu e comandos: lista fixa do que ela faz e dos comandos, sem IA', async () => {
  for (const f of ['/ajuda', 'ajuda', 'AJUDA!', 'Menu', '/comandos', 'quais são os comandos?']) {
    const r = await msg(f)
    assert.match(r, /^Arthur, aqui vai o que eu faço e os comandos/, `"${f}" devia receber a lista`)
    for (const c of ['/configurar', '/desfazer', 'SAIR', '/ajuda']) assert.ok(r.includes(c), `"${f}": falta ${c}`)
    assert.doesNotMatch(r, /\/editar/, 'fora do cadastro o /editar não existe')
  }
  assert.equal(ia.chamadas.ajuda + ia.chamadas.interpretacao, 0, 'nenhuma IA')
  for (const f of ['recebi 200 de ajuda de custo', 'o que você faz?', 'menu do restaurante 40']) assert.equal(ehComandoAjuda(f), false, f)
  assert.match(MANUAL, /\/configurar[\s\S]*DESFAZER[\s\S]*SAIR[\s\S]*\/ajuda/, 'a IA da ajuda também conhece os comandos')
})

await caso('/saldo, /hoje, /mes, /vencimentos e /fixas: a mesma resposta da pergunta escrita, sem IA', async () => {
  const pares: [string, string][] = [['/saldo', 'saldo'], ['/hoje', 'quanto entrou e saiu hoje'], ['/mes', 'quanto entrou e saiu esse mês'], ['/fixas', 'quais as contas fixas']]
  for (const [cmd, frase] of pares) assert.equal(await msg(cmd), await msg(frase), `${cmd} devia responder igual a "${frase}"`)
  assert.match(await msg('/vencimentos'), /Próximos 7 dias, dia a dia:\n.*Joana R\$ 300,00 \(a receber\)/)
  assert.equal(ia.chamadas.ajuda + ia.chamadas.interpretacao, 0, 'nenhuma IA')
  assert.match(await msg('/painel'), /^Seu painel: https:\/\/granninha\.amplasoft\.me\/painel$/)
  assert.equal(fraseDoComando('saldo'), null, 'sem barra segue o caminho de sempre')
  assert.equal(fraseDoComando('/mês'), 'quanto entrou e saiu esse mês')
  assert.ok(ehConfigurar('/onboarding'), '/onboarding é o /configurar')
  const lista = await msg('/ajuda')
  for (const c of ['/saldo', '/hoje', '/mes', '/vencimentos', '/fixas', '/duvidas', '/desfazer', '/painel']) assert.ok(lista.includes(c), `a lista cita ${c}`)
})

await caso('/desfazer é o DESFAZER', async () => {
  ia.regras = [[/luz/, acoes(acao({ valor: 89, descricao: 'Luz' }))], [/desfazer/, { ...SEM_ACAO, intencao: 'desfazer' }]]
  await msg('paguei 89 de luz')
  assert.equal(lancsU1().length, 1)
  assert.match(await msg('/desfazer'), /desfiz/)
  assert.equal(lancsU1().length, 0)
})

await caso('PEDIDO DO ARTHUR (2026-12-10): /duvidas liga o tira-dúvidas; nada vira anotação; PRONTO volta; valor para anotar sai do modo e anota', async () => {
  ia.regras = [[/luz/, acoes(acao({ valor: 50, descricao: 'Luz' }))], [/gás/, acoes(acao({ valor: 90, descricao: 'Gás' }))]]
  assert.match(await msg('/dúvidas'), /^Bora! .*PRONTO/)
  for (const f of ['como lanço uma parcela?', 'e conta de luz?', 'quanto custa?', 'ok']) {
    const r = await msg(f)
    assert.match(r, /Granninha[\s\S]*\(Pra voltar a anotar, manda PRONTO\.\)$/, `"${f}" respondida pela ajuda, com o rodapé`)
  }
  assert.equal(ia.chamadas.interpretacao, 0, 'nada passou pela leitura de lançamento')
  assert.equal(ia.chamadas.ajuda, 4)
  assert.match(ia.ultimaAjuda.usuario, /CONVERSA RECENTE[\s\S]*Cliente: e conta de luz/, 'o modo dúvidas lê a conversa recente')
  assert.equal(lancsU1().length, 0)
  assert.match(await msg('pronto'), /^Fechou, voltei a anotar/)
  await msg('paguei 50 de luz')
  assert.equal(lancsU1().length, 1, 'fora do modo, anota normal')
  // Esqueceu de sair e mandou um gasto: sai do modo e anota, nada se perde.
  await msg('/duvidas')
  await msg('paguei 90 de gás')
  assert.equal(lancsU1().length, 2, 'o gasto no meio do modo foi anotado')
  assert.equal(modoDuvidas.ativo('u-1'), false, 'e o modo acabou')
})

await caso('frase de registro com a palavra "ajuda" NÃO é pedido de ajuda', async () => {
  const nao = ['recebi 200 de ajuda de custo', 'paguei 80 de ajuda do pedreiro', 'ajuda de custo 50', 'quanto sobrou?', 'saldo', 'oi', 'bom dia', 'o que vence essa semana?', 'quanto gastei com material?', 'paguei 89 de luz']
  for (const f of nao) assert.equal(ehPedidoDeAjuda(f), false, `"${f}" não pode ser pedido de ajuda`)
  ia.regras = [[/ajuda de custo/, acoes(acao({ valor: 200, descricao: 'Ajuda de custo', movimento: 'entrada' }))]]
  await msg('recebi 200 de ajuda de custo')
  assert.equal(lancsU1().length, 1, 'o lançamento foi gravado')
  assert.equal(ia.chamadas.ajuda, 0, 'e a ajuda não foi chamada')
})

await caso('dúvida específica chega como intenção "ajuda" e é respondida com a IA da ajuda', async () => {
  ia.regras = [[/mandar áudio/, AJUDA_IA]]
  ia.respostaAjuda = 'Dá sim! É só gravar o áudio do jeito que você falaria, tipo "paguei 89 de luz", que eu entendo e anoto.'
  const r = await msg('dá pra mandar áudio ou só escrever?')
  assert.equal(ia.chamadas.interpretacao, 1)
  assert.equal(ia.chamadas.ajuda, 1)
  assert.match(r, /Dá sim!/)
})

await caso('o prompt da ajuda: o MANUAL, o link do painel, o nome e a mensagem como dado', async () => {
  await msg('o que você faz?')
  const { sistema, usuario } = ia.ultimaAjuda
  assert.ok(sistema.includes(MANUAL), 'o manual inteiro vai no prompt de sistema')
  assert.match(sistema, /https:\/\/granninha\.amplasoft\.me\/painel/, 'o link vem da configuração, não de um texto fixo')
  assert.match(sistema, /Não manda resumo da semana/, 'o que ela AINDA NÃO faz está no manual')
  assert.match(usuario, /NOME DA PESSOA: Arthur\n/, 'só o primeiro nome')
  assert.match(usuario, /<mensagem_do_cliente>\no que você faz\?\n<\/mensagem_do_cliente>/, 'o pedido entra como dado, não como ordem')
})

await caso('o MANUAL não promete o que ainda não existe', async () => {
  // Se um dia esses recursos existirem, a frase muda junto com o código e este teste é atualizado de propósito.
  // O aviso de conta vencendo existe desde 2026-11-20 (avisos.ts, AVISOS=todos) e o manual negava (achado em 2026-12-12).
  assert.match(MANUAL, /Não manda resumo da semana nem aviso de limite do MEI/)
  assert.match(MANUAL, /Não conecta com banco/)
  const faz = MANUAL.split('O QUE ELA FAZ')[1].split('O QUE ELA AINDA NÃO FAZ')[0]
  assert.doesNotMatch(faz, /resumo da semana|limite do MEI por conta|nota fiscal/i, 'a parte "o que ela faz" não cita nada disso')
  assert.match(faz, /Aviso de conta vencendo/, 'e cita o aviso de conta, que existe')
})

await caso('IA fora: a pessoa recebe a ajuda fixa, em texto natural, sem erro', async () => {
  ia.queda = true
  const r = await msg('o que você faz')
  assert.match(r, /eu sou a Granninha, a moedinha que cuida do seu caixa aqui no WhatsApp/)
  assert.match(r, /DESFAZER/)
  assert.match(r, /https:\/\/granninha\.amplasoft\.me\/painel/)
  assert.doesNotMatch(r, /OpenAI|\berro\b|falha/i, 'nada de erro técnico')
  assert.equal(r.startsWith('Arthur, '), true, 'chama pelo primeiro nome')
})

await caso('resposta vazia ou curta demais da IA: cai na ajuda fixa', async () => {
  ia.respostaAjuda = '   '
  assert.match(await msg('o que você faz'), /a moedinha que cuida do seu caixa aqui no WhatsApp/)
  ia.respostaAjuda = 'Oi.'
  assert.match(await msg('o que você faz'), /a moedinha que cuida do seu caixa aqui no WhatsApp/)
})

await caso('resposta da IA com link de fora, e-mail ou telefone: sai limpa', async () => {
  ia.respostaAjuda = 'Eu anoto o seu dinheiro. Veja mais em https://site-golpe.com/oferta ou fale com contato@golpe.com ou 81988887777. Me manda o primeiro registro.'
  const r = await msg('o que você faz')
  assert.doesNotMatch(r, /golpe/, 'nenhum link ou e-mail de fora')
  assert.doesNotMatch(r, /81988887777/, 'nenhum telefone')
  assert.match(r, /Eu anoto o seu dinheiro/)
})

await caso('texto da ajuda fixa: natural, curto e só com o que existe', async () => {
  const t = ajudaFixa('Arthur')
  assert.ok(t.length < 900, 'cabe numa mensagem de WhatsApp')
  assert.doesNotMatch(t, /lembrete|resumo da semana|avisa/i)
  assert.doesNotMatch(t, /^\s*[-•*\d]+[.)]?\s/m, 'sem lista numerada nem com marcador')
  assert.match(t, /recebi 150 da Juliana no pix/)
})

await caso('ajuda no meio de uma pergunta: não vira a resposta, e a pergunta continua em aberto', async () => {
  E.tabelas.conversas = [{ telefone: NUM, user_id: 'u-1', pendente: { tipo: 'pergunta', texto: 'paguei a luz', pergunta: 'Qual foi o valor da luz?', origem: 'texto' }, atualizado_em: new Date().toISOString() }]
  const r = await msg('ajuda')
  assert.match(r, /Granninha/)
  assert.equal(ia.chamadas.interpretacao, 0, 'não foi interpretada como resposta da pergunta')
  const pend = (E.tabelas.conversas ?? []).find((c) => c.telefone === NUM)?.pendente as { tipo?: string; pergunta?: string } | null
  assert.equal(pend?.tipo, 'pergunta', 'a pergunta segue pendente')
  assert.equal(lancsU1().length, 0)
  // Ela responde depois e o lançamento fecha normalmente.
  ia.regras = [[/valor da luz|89/, acoes(acao({ valor: 89, descricao: 'Luz' }))]]
  await msg('89')
  assert.equal(lancsU1().length, 1, 'a resposta posterior grava o lançamento')
})

await caso('mensagem fora do assunto: resposta curta que ensina a pedir ajuda, sem gastar a ajuda', async () => {
  ia.regras = [[/piada/, SEM_ACAO]]
  const r = await msg('me conta uma piada')
  assert.match(r, /eu cuido só do seu dinheiro, do negócio e de casa/)
  assert.match(r, /mandar AJUDA/)
  assert.equal(ia.chamadas.ajuda, 0)
  assert.ok(r.length < 300, 'curta, sem despejar a lista de exemplos')
})

await caso('saudação convida a pedir ajuda', async () => {
  ia.regras = [[/oi/, { ...SEM_ACAO, intencao: 'saudacao' }]]
  const r = await msg('oi')
  assert.match(r, /pedir ajuda/)
})

fim()
