/**
 * Sobras da provocação de 2026-12-07 (rodadas 1 e 2). Banco, IA e gateway falsos (_falsos.ts).
 *   npx tsx test/sobras-conversa.ts
 */
import assert from 'node:assert/strict'
import { acao, acoes, caso, E, fim, HOJE, ia, lancsU1, msg, SEM_ACAO, somaDias, semPrincipal } from './_falsos.ts'

const { dataImpossivel, desfazerOutro, largarPergunta, reclamacao, textoParaMostrar, verboSozinho } = await import('../src/atalhos.ts')
const { ehAssuntoDaConta } = await import('../src/ajuda.ts')
const { agrupar } = await import('../src/rajada.ts')
const DESFAZER = { ...SEM_ACAO, intencao: 'desfazer' }
const gas = (valor: number) => acoes(acao({ valor, descricao: 'Gasolina', categoria_id: 'transporte', carteira_id: 'nubank' }))

await caso('puro: "o primeiro", "o anterior" e "o outro" não são o último', async () => {
  for (const f of ['desfaz o primeiro', 'apaga o anterior', 'desfaz o outro', 'tira o penúltimo', 'desfaz a primeira']) assert.equal(desfazerOutro(f), true, f)
  for (const f of ['desfazer', 'desfaz', 'apaga o último', 'DESFAZER isso']) assert.equal(desfazerOutro(f), false, f)
  assert.equal(textoParaMostrar('recebi 80000\n(resposta para "R$ 80.000,00?")\nsim'), 'recebi 80000')
})

await caso('"desfaz o primeiro" pergunta qual, em ordem, e desfaz o escolhido (não o último)', async () => {
  ia.regras = [[/desfaz o primeiro/, DESFAZER], [/de novo/, gas(41)], [/gasolina/, gas(40)]]
  await msg('gastei 40 de gasolina')
  await msg('gastei 41 de gasolina de novo')
  const p = await msg('desfaz o primeiro')
  assert.match(p, /Qual eu desfaço\?\n1\. gastei 40 de gasolina\n2\. gastei 41 de gasolina de novo/, p)
  assert.equal(lancsU1().filter((l) => l.descricao === 'Gasolina').length, 2, 'nada desfeito antes da resposta')
  const r = await msg('1')
  assert.match(r, /Pronto, desfiz: "gastei 40 de gasolina"/, r)
  assert.deepEqual(lancsU1().filter((l) => l.descricao === 'Gasolina').map((l) => l.valor), [41])
})

await caso('"desfaz o primeiro" + "não": não mexe em nada', async () => {
  ia.regras = [[/desfaz o primeiro/, DESFAZER], [/gasolina/, gas(40)]]
  await msg('gastei 40 de gasolina')
  await msg('desfaz o primeiro')
  const r = await msg('não')
  assert.match(r, /não desfiz nada/, r)
  assert.equal(lancsU1().filter((l) => l.descricao === 'Gasolina').length, 1)
})

await caso('DESFAZER sozinho continua desfazendo o último, sem pergunta', async () => {
  ia.regras = [[/^[\s\S]*desfazer/i, DESFAZER], [/de novo/, gas(41)], [/gasolina/, gas(40)]]
  await msg('gastei 40 de gasolina')
  await msg('gastei 41 de gasolina de novo')
  const r = await msg('desfazer')
  assert.match(r, /Pronto, desfiz: "gastei 41 de gasolina de novo"/, r)
  assert.deepEqual(lancsU1().filter((l) => l.descricao === 'Gasolina').map((l) => l.valor), [40])
})

await caso('puro: reclamação, verbo sozinho e cancelar', async () => {
  for (const f of ['tá errado isso', 'ta errado', 'errou', 'você errou', 'isso tá errado']) assert.equal(reclamacao(f), 'errado', f)
  for (const f of ['isso não funciona', 'não funciona', 'não tá funcionando', 'bugou', 'deu erro']) assert.equal(reclamacao(f), 'nao_funciona', f)
  for (const f of ['tá errado o valor, era 50', 'gastei 40', 'não funciona o pix da loja hoje', 'oi']) assert.equal(reclamacao(f), null, f)
  for (const f of ['gastei', 'Paguei', 'recebi um pix']) assert.ok(verboSozinho(f), f)
  for (const f of ['gastei 50', 'gastei no mercado', 'paguei a luz']) assert.equal(verboSozinho(f), null, f)
  for (const f of ['quero cancelar essa porcaria', 'quero cancelar', 'como cancelar?', 'quero desistir disso']) assert.equal(ehAssuntoDaConta(f), true, f)
  for (const f of ['quero cancelar a internet', 'cancelei a internet', 'quero cancelar o pedido do João']) assert.equal(ehAssuntoDaConta(f), false, f)
})

await caso('"tá errado isso" depois de um lançamento: aponta o último e o caminho, sem IA e sem mexer em nada', async () => {
  ia.regras = [[/gasolina/, gas(40)]]
  await msg('gastei 40 de gasolina')
  const antes = ia.chamadas.interpretacao
  const r = await msg('tá errado isso')
  assert.match(r, /Me diz o que tá errado no último \("gastei 40 de gasolina"\).*DESFAZER/s, r)
  assert.equal(ia.chamadas.interpretacao, antes, 'não gastou IA')
  assert.equal(lancsU1().filter((l) => l.descricao === 'Gasolina').length, 1)
})

await caso('"isso não funciona" não vira saudação', async () => {
  const r = await msg('isso não funciona')
  assert.doesNotMatch(r, /Tô por aqui|Oi/, r)
  assert.match(r, /Me conta o que você tentou fazer/, r)
})

await caso('"gastei" sozinho pergunta, e "50 no mercado" fecha o registro junto', async () => {
  ia.regras = [[/gastei[\s\S]*50 no mercado/, acoes(acao({ valor: 50, descricao: 'Mercado', carteira_id: 'nubank' }))]]
  const p = await msg('gastei')
  assert.match(p, /Quanto foi e com o quê\?/, p)
  const r = await msg('50 no mercado')
  assert.match(r, /R\$ 50,00/, r)
  assert.deepEqual(lancsU1().filter((l) => l.descricao === 'Mercado').map((l) => l.valor), [50])
})

await caso('"quero cancelar essa porcaria" vai para a ajuda (assinatura), não para "fora do assunto"', async () => {
  const antes = ia.chamadas.ajuda
  const r = await msg('quero cancelar essa porcaria')
  assert.doesNotMatch(r, /não sei te ajudar/, r)
  assert.equal(ia.chamadas.ajuda, antes + 1, 'foi para a ajuda')
})

await caso('rajada "gastei" / "50" / "no mercado" vira uma mensagem só; "2" sozinho continua separado', async () => {
  const ev = (content: string, i: number) => ({ event: 'message.received', data: { type: 'TEXT', content, key: { id: 'r' + i } } }) as never
  const u = agrupar(['gastei', '50', 'no mercado'].map(ev))
  assert.equal(u.length, 1, JSON.stringify(u.map((x) => (x.ev as { data: { content: string } }).data.content)))
  assert.equal((u[0].ev as { data: { content: string } }).data.content, 'gastei\n50\nno mercado')
  assert.equal(agrupar(['2', 'e anota 20 de café'].map(ev)).length, 2, 'opção de 1 dígito fica sozinha')
})

await caso('"gastei 50 dia 31/02" avisa que a data não existe e não grava', async () => {
  assert.equal(dataImpossivel('gastei 50 dia 31/02'), '31/02')
  assert.equal(dataImpossivel('foi dia 32'), 'dia 32')
  for (const f of ['gastei 50 dia 29/02', 'dia 31/12', 'dia 5', 'gastei 50', 'paguei dia 30/04', 'paguei dia 20, 50 de luz', 'paguei dia 20 50 de luz', 'dia 5,30 de gasolina']) assert.equal(dataImpossivel(f), null, f)
  assert.equal(dataImpossivel('gastei 50 dia 31-02'), '31/02')
  ia.regras = [[/31\/02/, acoes(acao({ valor: 50, descricao: 'Gasto', carteira_id: 'nubank' }))]]
  const r = await msg('gastei 50 dia 31/02')
  assert.match(r, /31\/02 não existe/, r)
  assert.equal(lancsU1().filter((l) => l.valor === 50).length, 0)
})

await caso('"tá errado isso" e depois "era 65": corrige o último (antes virava "Não achei essa conta em aberto")', async () => {
  ia.regras = [
    [/Correção: era 65/, gas(65)],
    [/era 65/, { ...SEM_ACAO, intencao: 'acoes', acoes: [acao({ tipo_acao: 'baixar_conta', valor: 65, descricao: 'Conta' })] }], // como a IA real leu
    [/gasolina/, gas(60)],
  ]
  await msg('gastei 60 de gasolina')
  await msg('tá errado isso')
  const r = await msg('era 65')
  assert.match(r, /corrigi/i, r)
  assert.deepEqual(lancsU1().filter((l) => l.descricao === 'Gasolina').map((l) => l.valor), [65])
})

await caso('"tá errado isso" e depois um lançamento novo: o lançamento novo vale sozinho', async () => {
  ia.regras = [[/uber/, acoes(acao({ valor: 25, descricao: 'Uber', categoria_id: 'transporte', carteira_id: 'nubank' }))], [/gasolina/, gas(60)]]
  await msg('gastei 60 de gasolina')
  await msg('tá errado isso')
  await msg('gastei 25 de uber')
  assert.deepEqual(lancsU1().map((l) => `${l.descricao} ${l.valor}`).sort(), ['Gasolina 60', 'Uber 25'])
})

await caso('"paguei" + "80 de material" vira "paguei 80 de material" (sem o "(resposta para ...)" que a IA lia como conta)', async () => {
  ia.regras = [
    [/\(resposta para/, { ...SEM_ACAO, intencao: 'acoes', acoes: [acao({ tipo_acao: 'baixar_conta', valor: 80, descricao: 'Conta' })] }],
    [/paguei 80 de material/, acoes(acao({ valor: 80, descricao: 'Material', carteira_id: 'nubank' }))],
  ]
  await msg('paguei')
  const r = await msg('80 de material')
  assert.match(r, /R\$ 80,00/, r)
  assert.deepEqual(lancsU1().filter((l) => l.descricao === 'Material').map((l) => l.valor), [80])
})

await caso('"ta errado" e depois "foi ontem" (a IA leu como saudação): corrige a data; "oi" continua sendo oi', async () => {
  ia.regras = [[/Correção: foi ontem/, gas(60)], [/foi ontem/, { ...SEM_ACAO, intencao: 'saudacao' }], [/^[\s\S]*\boi\b/, { ...SEM_ACAO, intencao: 'saudacao' }], [/gasolina/, gas(60)]]
  await msg('gastei 60 de gasolina')
  await msg('ta errado')
  const r = await msg('foi ontem')
  assert.match(r, /corrigi/i, r)
  assert.equal(lancsU1().filter((l) => l.descricao === 'Gasolina')[0].data, somaDias(HOJE, -1))
})
await caso('"ta errado" e depois "oi": é cumprimento, não mexe no lançamento', async () => {
  ia.regras = [[/^[\s\S]*\boi\b/, { ...SEM_ACAO, intencao: 'saudacao' }], [/gasolina/, gas(60)]]
  await msg('gastei 60 de gasolina')
  await msg('ta errado')
  const r = await msg('oi')
  assert.doesNotMatch(r, /corrigi/i, r)
  assert.deepEqual(lancsU1().filter((l) => l.descricao === 'Gasolina').map((l) => l.valor), [60])
})

await caso('TESTE DO ARTHUR: café esperando a conta + "desfaz o primeiro" não anota nada (antes anotou o café no Nubank)', async () => {
  semPrincipal()
  for (const f of ['desfaz o primeiro', 'DESFAZER', 'apaga isso', 'esquece', 'cancela esse', 'deixa pra lá', 'não anota']) assert.equal(largarPergunta(f), true, f)
  for (const f of ['1', 'nubank', 'no cartão', 'gastei 12 de café', 'dinheiro']) assert.equal(largarPergunta(f), false, f)
  ia.regras = [
    [/desfaz o primeiro/, acoes(acao({ valor: 12, descricao: 'Café', carteira_id: 'nubank' }))], // como a IA leu quando virou resposta
    [/12 de cafe/, { ...SEM_ACAO, intencao: 'acoes', falta: 'De qual conta foi o gasto? 1. Nubank 2. Dinheiro' }],
    [/café/, acoes(acao({ valor: 10, descricao: 'Café', carteira_id: null, meio: null }))],
  ]
  const p1 = await msg('gastei 10 reais num café')
  assert.match(p1, /qual conta/, p1)
  await msg('gastei 12 de cafe')
  const r = await msg('desfaz o primeiro')
  assert.match(r, /não anotei "gastei 12 de cafe"/, r)
  assert.match(r, /E ficou esse aqui esperando/, 'o café de 10 continua perguntado: ' + r)
  assert.equal(lancsU1().filter((l) => l.descricao === 'Café').length, 0, 'nada anotado')
})

await caso('já anotado + outro esperando: DESFAZER larga o que espera e avisa; DESFAZER de novo tira o anotado', async () => {
  semPrincipal()
  ia.regras = [[/^[\s\S]*desfazer/i, DESFAZER], [/café/, acoes(acao({ valor: 10, descricao: 'Café', carteira_id: null, meio: null }))], [/gasolina/, gas(40)]]
  await msg('gastei 40 de gasolina')
  await msg('gastei 10 reais num café')
  const r1 = await msg('desfazer')
  assert.match(r1, /não anotei "gastei 10 reais num café".*DESFAZER de novo/s, r1)
  assert.equal(lancsU1().filter((l) => l.descricao === 'Gasolina').length, 1, 'a gasolina continua')
  const r2 = await msg('desfazer')
  assert.match(r2, /desfiz: "gastei 40 de gasolina"/, r2)
  assert.equal(lancsU1().length, lancsU1().filter((l) => l.descricao !== 'Gasolina').length)
})

await caso('a IA escreve a pergunta de conta sozinha (sem lista): o código pergunta com a lista numerada', async () => {
  semPrincipal()
  ia.regras = [[/12 de cafe/, { ...SEM_ACAO, intencao: 'acoes', acoes: [acao({ valor: 12, descricao: 'Café', carteira_id: null, meio: null })], falta: 'De qual conta foi o gasto? 1. Nubank 2. Dinheiro' }]]
  const r = await msg('gastei 12 de cafe')
  assert.match(r, /Café de R\$ 12,00: saiu de qual conta\?\n1\./, r)
  assert.ok(((E.tabelas.conversas ?? [])[0]?.pendente as { opcoes?: unknown[] })?.opcoes?.length, 'guardou as opções')
})
fim()
