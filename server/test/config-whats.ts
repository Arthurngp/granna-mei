/**
 * Configuração da conta pela conversa do WhatsApp (itens at-12 e at-13). Uma conta nova, que entrou pelo cadastro só com o WhatsApp, confirma o
 * número e configura tudo por mensagem: ramo, banco e saldo (dito ou por print), outro banco ou dinheiro, cartão, DAS e contas de todo mês.
 * Banco e IA falsos, processar() de verdade.
 *   npx tsx test/config-whats.ts
 */
import assert from 'node:assert/strict'
process.env.ONBOARDING_WHATS = 'on'
const { acao, acoes, caso, E, fim, HOJE, ia, processar, SEM_ACAO, semear, semPrincipal } = await import('./_falsos.ts')
const C = await import('../src/config-whats.ts')
const F = await import('../src/config-whats-fluxo.ts')

const NOVA = 'u-nova'
const NUM = '5581977776666'
const CODIGO = '482913'
const SEM_ENFEITE = /[—–]|\p{Extended_Pictographic}/u

/** Conta que terminou o cadastro novo (só o WhatsApp) e ainda não confirmou: o site gravou a conta de banco genérica e as categorias. */
function semearNova(extra: { via?: string | null } = {}) {
  E.tabelas.perfis.push({ id: NOVA, nome: 'Bia Lima', negocio: '', ramo: '', whats_chave: '8177776666', whats_verificado: false, exclusao_em: null, onboarding_via: extra.via === undefined ? 'whats' : extra.via, onboarding_passo: 6, onboarding_feito: false })
  E.tabelas.assinaturas.push({ user_id: NOVA, status: 'trial', trial_fim: '2099-12-31' })
  E.tabelas.verificacoes = [{ user_id: NOVA, codigo: CODIGO, expira_em: '2099-01-01T00:00:00Z' }]
  E.tabelas.carteiras.push({ user_id: NOVA, id: 'banco', nome: 'Conta do banco', tipo: 'banco', saldo_inicial: 0, padrao: true, fechamento: null, vencimento: null, conta_pagamento_id: null })
  for (const c of C.categoriasPadrao('outro')) E.tabelas.categorias.push({ user_id: NOVA, ...c })
}
let seq = 0
const ev = (tipo: string, extra: Record<string, unknown>) => ({
  event: 'message.received',
  data: { key: { id: `C${Date.now()}${++seq}`, remoteJid: `${NUM}@s.whatsapp.net`, fromMe: false }, from: `${NUM}@s.whatsapp.net`, isGroup: false, chatType: 'PERSONAL', type: tipo, ...extra },
})
// A dica do /editar sai uma vez no cadastro; os testes de fluxo olham a pergunta (o teste da dica olha a resposta crua).
const falaCrua = async (texto: string) => (await processar(ev('TEXT', { content: texto }) as Parameters<typeof processar>[0])).resposta ?? ''
const fala = async (texto: string) => (await falaCrua(texto)).replace(/^Se eu anotar algo errado, manda \/editar\.\n\n/, '').replace(/\n\nSe eu anotar algo errado, manda \/editar\./, '')
const foto = async (arquivo = 'p.jpg') => (await processar(ev('IMAGE', { fileUrl: `/api/media/${arquivo}`, caption: '' }) as Parameters<typeof processar>[0])).resposta ?? ''
const perfil = () => E.tabelas.perfis.find((p) => p.id === NOVA)! as Record<string, any>
const estado = () => perfil().config_whats as Record<string, any> | null | undefined
/** Pula até chegar na etapa: os testes não dependem de quantas perguntas vêm antes. */
const pularAte = async (et: string) => { for (let i = 0; i < 15 && estado()?.etapa !== et; i++) await fala('pular'); assert.equal(estado()?.etapa, et) }
const carteiras = () => E.tabelas.carteiras.filter((c) => c.user_id === NOVA) as Record<string, any>[]
const carteira = (nome: string) => carteiras().find((c) => c.nome === nome)
const lancs = () => E.tabelas.lancamentos.filter((l) => l.user_id === NOVA) as Record<string, any>[]
const saldoDe = (id: string) => {
  const c = carteiras().find((x) => x.id === id)!
  let s = Number(c.saldo_inicial)
  for (const l of lancs()) if (l.carteira_id === id) s += l.tipo === 'entrada' ? Number(l.valor) : -Number(l.valor)
  return Math.round(s * 100) / 100
}
const confirmar = async () => fala(`Meu código Granninha: ${CODIGO}`)

/* ===================== leitura das respostas, funções puras ===================== */

await caso('pura: ramo, banco, valor e cartão lidos por código; frase de gasto nunca vira nome de banco', async () => {
  assert.equal(C.lerRamo('4'), 'servicos')
  assert.equal(C.lerRamo('beleza'), 'beleza')
  assert.equal(C.lerRamo('9'), null)
  assert.equal(C.lerRamo('paguei 50 de luz'), null)
  for (const [dito, nome] of [['nubank', 'Nubank'], ['nu', 'Nubank'], ['no Nubank', 'Nubank'], ['itau', 'Itaú'], ['Banco do Brasil', 'Banco do Brasil'], ['caixa tem', 'Caixa'], ['Cooperativa Rural', 'Cooperativa Rural']]) {
    assert.equal(C.lerBanco(dito), nome, dito)
  }
  for (const nao of ['paguei a luz', 'quanto tenho?', 'recebi 150 no pix', 'oi', 'sim', 'pronto', 'conta corrente da empresa do meu marido', 'banco 123']) assert.equal(C.lerBanco(nao), null, nao)
  for (const [dito, v] of [['1.250,00', 1250], ['1250', 1250], ['R$ 300', 300], ['300 reais', 300], ['0', 0], ['zero', 0], ['89,9', 89.9]] as const) assert.equal(C.lerValor(dito), v, dito)
  for (const nao of ['mil', 'uns 300', '-50', '1,2,3']) assert.equal(C.lerValor(nao), null, nao)
  assert.deepEqual(C.lerCartao('Nubank dia 10'), { banco: 'Nubank', dia: 10 })
  assert.deepEqual(C.lerCartao('nubank 10'), { banco: 'Nubank', dia: 10 })
  assert.deepEqual(C.lerCartao('cartão do itaú, vence dia 5'), { banco: 'Itaú', dia: 5 })
  assert.deepEqual(C.lerCartao('Inter'), { banco: 'Inter', dia: null })
  for (const nao of ['paguei 50 de luz', 'paguei a luz', 'nubank dia 45', 'dia 10 e dia 20 no nubank']) assert.equal(C.lerCartao(nao), null, nao)
  assert.equal(C.fechamentoDe(10), 3)
  assert.equal(C.fechamentoDe(5), 28)
  assert.equal(C.ehEspecie('dinheiro'), true)
  assert.equal(C.ehEspecie('Nubank'), false)
  for (const t of [C.boasVindas('Bia'), C.TEXTO_FIM, C.MAIS_FIXA, ...(['ramo', 'ocupacao', 'banco', 'saldo', 'mais_banco', 'cartao', 'cartao_dia', 'das', 'fixas'] as const).map((etapa) => C.pergunta({ etapa, em: '' }, 'Nubank'))]) {
    assert.doesNotMatch(t, SEM_ENFEITE, t)
  }
})

/* ===================== a conversa inteira ===================== */

await caso('ponta a ponta: confirma o número e configura tudo pela conversa, uma pergunta por vez', async () => {
  semearNova()
  const r0 = await confirmar()
  assert.equal(perfil().whats_verificado, true)
  assert.match(r0, /^Pronto, Bia! Número confirmado/)
  assert.match(r0, /você trabalha com o quê\?$/)
  // Pedido do Arthur (28/11): curta, amiga, sem lista numerada e sem ensinar comando.
  assert.doesNotMatch(r0, /\n\d\.|PULAR/)
  assert.ok(r0.length < 140, `primeira mensagem longa demais (${r0.length})`)
  assert.equal(estado()?.etapa, 'ramo')

  const r1 = await fala('4')
  assert.match(r1, /^Boa, Bia! Anotei que você trabalha com serviços\.\n\nE o dinheiro do trabalho cai em qual banco\?/)
  assert.equal(perfil().ramo, 'servicos')
  assert.equal(E.tabelas.categorias.find((c) => c.user_id === NOVA && c.id === 'material')?.nome, 'Material de trabalho')

  const r2 = await fala('nubank')
  assert.match(r2, /^Quanto tem no Nubank hoje\? Me manda o valor certinho que aparece no app, tipo 1\.234,56\.$/)
  assert.doesNotMatch(r2, /mais ou menos/)
  assert.ok(carteira('Nubank') && !carteira('Conta do banco'), 'a conta genérica virou Nubank')

  const r3 = await fala('1.250,00')
  assert.match(r3, /^Anotei R\$ 1\.250,00 no Nubank\.\n\nTem mais alguma conta de banco/)
  assert.equal(saldoDe('banco'), 1250)

  const r4 = await fala('dinheiro')
  assert.match(r4, /^Quanto tem em dinheiro hoje/)
  assert.equal(carteira('Dinheiro')?.tipo, 'dinheiro')
  await fala('200')
  assert.equal(saldoDe(carteira('Dinheiro')!.id), 200)
  const r5a = await fala('não')
  assert.match(r5a, /^E dinheiro guardado: tem caixinha, poupança ou investimento\?/)
  // O dinheiro em casa já foi dito: a pergunta dele não vem.
  const r5 = await fala('não')
  assert.match(r5, /^Usa cartão de crédito\?/)

  const r6 = await fala('Nubank dia 10')
  assert.match(r6, /^Anotei o Cartão Nubank, com a fatura vencendo todo dia 10\./)
  assert.match(r6, /Tem outro cartão\?/)
  const k = carteira('Cartão Nubank')!
  assert.deepEqual([k.tipo, k.vencimento, k.fechamento, k.conta_pagamento_id], ['cartao', 10, 3, 'banco'])
  assert.equal(await fala('não'), 'Você é MEI?')
  const r7 = await fala('sou')
  assert.match(r7, /^Quer que eu te lembre do DAS \(R\$ 86,05\) todo dia 20\?/)

  const r8 = await fala('sim')
  assert.match(r8, /^Combinado, te lembro do DAS todo dia 20\.\n\nÚltima coisa: quais contas chegam todo mês\?/)
  const das = E.tabelas.fixas.find((f) => f.user_id === NOVA && f.das)
  assert.ok(das, 'o DAS não virou conta fixa')
  const contasDas = E.tabelas.contas.filter((c) => c.user_id === NOVA && c.fixa_id === das!.id)
  assert.ok(contasDas.length >= 2 && contasDas.every((c) => c.das && c.tipo === 'pagar' && String(c.vencimento) >= HOJE), 'as contas do DAS não nasceram')

  // Conta fixa pelo caminho normal (leitor de mensagens): a configuração só pergunta se tem mais.
  ia.regras = [[/aluguel/, acoes(acao({ tipo_acao: 'recorrente', valor: 900, descricao: 'Aluguel', categoria_id: 'aluguel', dia_do_mes: 10, meio: null }))]]
  const r9 = await fala('aluguel 900 dia 10')
  assert.match(r9, /Anotei a conta fixa: Aluguel de R\$ 900,00 todo dia 10/)
  assert.match(r9, /Tem mais alguma conta de todo mês\?$/)
  const r10 = await fala('pronto')
  assert.equal(r10, C.TEXTO_FIM + '\n\nPix, débito ou comprovante sem dizer o banco eu anoto no Nubank. O Nubank é a sua conta principal; pra trocar, manda /configurar.')
  assert.equal(estado()?.etapa, 'fim')
  assert.equal(perfil().onboarding_feito, true)

  // Terminou: a conversa volta ao normal, sem pergunta de configuração no fim.
  ia.regras = [[/pão/, acoes(acao({ valor: 12, descricao: 'Pão', carteira_id: 'banco' }))]]
  const r11 = await fala('paguei 12 de pão no nubank')
  assert.match(r11, /R\$ 12,00/)
  assert.doesNotMatch(r11, /Última coisa|Usa cartão|cai em qual banco/)
  assert.equal(ia.chamadas.interpretacao, 2, 'só o aluguel e o pão passaram pela IA; as respostas da configuração são por código')
  assert.equal(ia.chamadas.configuracao, 0, 'resposta que o código lê não gasta a IA da configuração')
})

await caso('CAÇA: conta já configurada que confirma o número de novo (trocou o número no painel) não recomeça o questionário', async () => {
  semearNova()
  await confirmar()
  for (let i = 0; i < 10 && estado()?.etapa !== 'fim'; i++) await fala('pular')
  assert.equal(estado()?.etapa, 'fim')
  Object.assign(perfil(), { whats_verificado: false })
  E.tabelas.verificacoes = [{ user_id: NOVA, codigo: CODIGO, expira_em: '2099-01-01T00:00:00Z' }] // código novo, como depois de trocar o número
  const r = await confirmar()
  assert.equal(perfil().whats_verificado, true)
  assert.doesNotMatch(r, /trabalha com o quê/, r)
  assert.equal(estado()?.etapa, 'fim')
})
await caso('CAÇA: confirmar o número de novo no meio da configuração não zera: segue de onde estava', async () => {
  semearNova()
  await confirmar()
  await fala('sou eletricista')
  const etapa = estado()?.etapa
  Object.assign(perfil(), { whats_verificado: false })
  E.tabelas.verificacoes = [{ user_id: NOVA, codigo: CODIGO, expira_em: '2099-01-01T00:00:00Z' }] // código novo, como depois de trocar o número
  assert.doesNotMatch(await confirmar(), /trabalha com o quê/)
  assert.equal(perfil().whats_verificado, true)
  assert.equal(estado()?.etapa, etapa)
})

await caso('CONVERSA REAL (2026-12-10): na pergunta da principal, "tenho 50 reais em espécie comigo" segue o cadastro, não vira lançamento; XP é investimento', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  await fala('nubank')
  await fala('150')
  await fala('inter')
  await fala('80')
  assert.match(await fala('não'), /^Qual delas é a sua conta principal: Nubank ou Inter\?/)
  const r = await fala('tenho 50 reais em espécie comigo')
  assert.match(r, /^Deixei o Nubank como principal\./, r)
  assert.doesNotMatch(r, /caiu em qual conta/)
  assert.equal(saldoDe(carteira('Dinheiro')!.id), 50)
  assert.equal(lancs().length, 0)
})
await caso('CONVERSA REAL (2026-12-10): "o xp" vira investimento, fora do caixa, e não entra na pergunta da principal', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  await fala('nubank')
  await fala('150')
  await fala('o xp')
  await fala('500')
  assert.equal(carteira('XP')?.tipo, 'investimento')
  assert.doesNotMatch(await fala('não'), /principal/)
})
await caso('CONVERSA REAL (2026-12-10): depois do cadastro, "no meu saldo eu tenho, na verdade, é 3,80" acerta o saldo', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  await fala('nubank')
  await fala('14')
  await pularAte('fim')
  const r = await fala('Eu esqueci de falar, no meu saldo eu tenho, na verdade, é 3,80. Esqueci de mandar o valor correto.')
  assert.match(r, /^Pronto, o Nubank agora está com R\$ 3,80\. Antes eu tinha R\$ 14,00 no Nubank\.$/, r)
  assert.equal(saldoDe(carteira('Nubank')!.id), 3.8)
  assert.equal(lancs().length, 0)  // Queixa com gasto dentro não é saldo: "paguei 50" nunca vira saldo de 50.
  await fala('meu saldo tá errado, paguei 50 de luz e não apareceu')
  assert.notEqual(saldoDe(carteira('Nubank')!.id), 50)
})

await caso('PEDIDO DO ARTHUR (2026-12-10): profissão dita como verbo não vira "você é faço unha"', async () => {
  semearNova(); await confirmar()
  await fala('8')
  assert.match(await fala('faço bolo de pote'), /^Boa, Bia! Anotei que você faz bolo de pote\.\n\n/)
})
await caso('"faço unha, uso o nubank": a profissão sai sem o banco, e o banco entra', async () => {
  semearNova(); await confirmar()
  await fala('8')
  const r = await fala('faço unha, uso o nubank')
  assert.match(r, /^Boa, Bia! Anotei que você faz unha\.\n\n/)
  assert.ok(carteira('Nubank'))
})
for (const regime of ['CLT', 'sou autônoma', 'sou empresário', 'MEI']) await caso(`PEDIDO DO ARTHUR (2026-12-10): "${regime}" não é profissão: pergunta o que faz`, async () => {
  semearNova()
  await confirmar()
  assert.match(await fala(regime), /^E o que você faz, exatamente\?/)
  assert.ok(!perfil().ocupacao)
  await fala('comércio de roupas')
  assert.equal(perfil().ramo, 'comercio')
})
await caso('PEDIDO DO ARTHUR (2026-12-10): várias caixinhas do Nubank viram contas separadas; cripto é investimento', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  await fala('nubank')
  await fala('150')
  await fala('não')
  await fala('caixinha da viagem no nubank 300')
  await fala('caixinha da reforma 200')
  await fala('caixinha do nubank 100')
  await fala('tenho outra caixinha no nubank 50')
  await fala('cripto 2.000')
  const inv = carteiras().filter((c) => c.tipo === 'investimento')
  assert.deepEqual(inv.map((c) => [c.nome, saldoDe(c.id)]), [['Caixinha Viagem Nubank', 300], ['Caixinha Reforma', 200], ['Caixinha Nubank', 100], ['Caixinha Nubank 2', 50], ['Cripto', 2000]])
  assert.ok(!carteiras().find((c) => c.tipo === 'investimento' && c.padrao), 'caixinha nunca é principal')
})
await caso('PEDIDO DO ARTHUR (2026-12-10): "0,05 bitcoin" não vira R$ 0,05; caixinha e dinheiro não gastam o limite de bancos', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  await fala('nubank')
  await fala('150')
  for (const [b, v] of [['inter', '80'], ['itaú', '90'], ['santander', '70']]) { await fala(b); await fala(v) }
  await fala('dinheiro 50')
  await fala('caixinha do nubank 40')
  assert.match(await fala('bradesco 10'), /Tem mais alguma conta de banco/, 'com 5 bancos a pergunta ainda vem')
})
await caso('cripto em moeda pergunta o valor em reais', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  await fala('nubank')
  await fala('150')
  await fala('não')
  assert.match(await fala('tenho 0,05 bitcoin'), /Quanto tem na Cripto hoje/)
  assert.equal(saldoDe(carteira('Cripto')!.id), 0)
})

// Até a pergunta do cartão: Inter 150, sem caixinha, sem dinheiro vivo.
const ateCartao = async () => { semearNova(); await confirmar(); await fala('4'); await fala('inter'); await fala('150'); await fala('não'); await fala('não'); return fala('não') }
await caso('PEDIDO DO ARTHUR (2026-12-10): mensagem picotada no cartão: "cartão" // "nubank" // "10"', async () => {
  assert.match(await ateCartao(), /^Usa cartão de crédito\?/)
  assert.match(await fala('cartão'), /^Boa! De qual banco/)
  assert.match(await fala('nubank'), /^E a fatura do Nubank vence que dia\?/)
  assert.match(await fala('10'), /^Anotei o Cartão Nubank, com a fatura vencendo todo dia 10\./)
  assert.equal(carteira('Cartão Nubank')?.vencimento, 10)
})
await caso('PEDIDO DO ARTHUR (2026-12-10): "nubank e inter" sem o dia pergunta o dia de cada um; o Inter não some', async () => {
  await ateCartao()
  assert.match(await fala('uso'), /^Boa! De qual banco/)
  assert.match(await fala('nubank e inter'), /^E a fatura do Nubank vence que dia\?/)
  assert.match(await fala('10'), /Anotei o Cartão Nubank.*\n\nE a fatura do Inter vence que dia\?/s)
  assert.match(await fala('dia 15'), /^Anotei o Cartão Inter, com a fatura vencendo todo dia 15\./)
  assert.deepEqual(carteiras().filter((c) => c.tipo === 'cartao').map((c) => [c.nome, c.vencimento]), [['Cartão Nubank', 10], ['Cartão Inter', 15]])
})
await caso('PEDIDO DO ARTHUR (2026-12-10): "Você é MEI?" antes do DAS; quem não é MEI não ganha DAS', async () => {
  await ateCartao()
  assert.equal(await fala('não'), 'Você é MEI?')
  assert.match(await fala('não sou'), /^Última coisa: quais contas chegam todo mês\?/)
  assert.ok(!E.tabelas.fixas.some((f) => f.user_id === NOVA && f.das))
  assert.equal(perfil().mei, false, 'a resposta fica no perfil: o painel esconde o limite do MEI')
})
await caso('PEDIDO DO ARTHUR (2026-12-15): banco ainda sem a coluna "mei": a resposta não fica guardada e o cadastro segue igual', async () => {
  await ateCartao()
  E.recusarColuna = 'mei'
  try {
    assert.equal(await fala('não'), 'Você é MEI?')
    assert.match(await fala('não sou'), /^Última coisa: quais contas chegam todo mês\?/)
  } finally {
    E.recusarColuna = null
  }
  assert.equal(perfil().mei, undefined)
})
await caso('"Você é MEI?" respondido com "talvez mais pra frente" (a IA lê pular): fica sem resposta, não vira "não sou MEI"', async () => {
  await ateCartao()
  assert.equal(await fala('não'), 'Você é MEI?')
  ia.regrasConfig = [[/talvez mais pra frente/, { eh_resposta: true, pular: true, sim_nao: null }]]
  assert.match(await fala('talvez mais pra frente'), /^Última coisa/)
  assert.equal(perfil().mei, undefined, 'pular não é dizer que não é MEI')
})
await caso('"Você é MEI?" respondido com um não que só a IA entende: grava não é MEI', async () => {
  await ateCartao()
  assert.equal(await fala('não'), 'Você é MEI?')
  ia.regrasConfig = [[/trabalho registrado/, { eh_resposta: true, pular: false, sim_nao: 'nao' }]]
  assert.match(await fala('trabalho registrado numa loja'), /^Última coisa/)
  assert.equal(perfil().mei, false)
})
await caso('"sou MEI, pode lembrar" responde as duas; MEI que não quer lembrete fica sem DAS', async () => {
  await ateCartao()
  await fala('não')
  assert.match(await fala('sou mei, pode lembrar'), /^Combinado, te lembro do DAS todo dia 20\./)
  assert.ok(E.tabelas.fixas.some((f) => f.user_id === NOVA && f.das))
  assert.equal(perfil().mei, true)
})
await caso('quem disse "sou MEI" na profissão não ouve "Você é MEI?" de novo', async () => {
  semearNova(); await confirmar()
  await fala('sou MEI'); await fala('comércio de roupas'); await fala('inter'); await fala('150'); await fala('não'); await fala('não'); await fala('não')
  assert.match(await fala('não'), /^Quer que eu te lembre do DAS \(R\$ 86,05\)/)
  assert.equal(perfil().mei, true)
})
await caso('MEI que não quer o lembrete: sem DAS', async () => {
  await ateCartao()
  await fala('não')
  assert.match(await fala('sim'), /^Quer que eu te lembre do DAS/)
  assert.match(await fala('não'), /^Última coisa/)
  assert.ok(!E.tabelas.fixas.some((f) => f.user_id === NOVA && f.das))
  assert.equal(perfil().mei, true, 'não querer o lembrete não é dizer que não é MEI')
})
await caso('PEDIDO DO ARTHUR (2026-12-10): conta fixa picotada "aluguel" // "1000" // "dia 18" vira uma conta só', async () => {
  ia.regras = [[/aluguel 1000 dia 18/, acoes(acao({ tipo_acao: 'recorrente', valor: 1000, descricao: 'Aluguel', categoria_id: 'aluguel', dia_do_mes: 18, meio: null }))]]
  await ateCartao()
  await fala('não')
  await fala('não sou')
  assert.match(await fala('aluguel'), /^Aluguel: quanto é e que dia vence\?/)
  assert.match(await fala('1000'), /^E vence que dia\?/)
  await fala('dia 18')
  assert.match(await fala('/editar'), /• Conta de todo mês: Aluguel, R\$ 1\.000,00 todo dia 18/)
  await fala('pronto')
  const fx = E.tabelas.fixas.filter((f) => f.user_id === NOVA)
  assert.deepEqual(fx.map((f) => [f.descricao, Number(f.valor), f.dia]), [['Aluguel', 1000, 18]])
  assert.ok(!estado()?.fixaParcial)
})
await caso('PEDIDO DO ARTHUR (2026-12-10): /editar no cadastro mostra o anotado, corrige e volta para a pergunta onde parou', async () => {
  semearNova(); await confirmar(); await fala('4'); await fala('nubank'); await fala('150'); await fala('inter 80')
  const dica = await falaCrua('não')
  assert.match(dica, /^Se eu anotar algo errado, manda \/editar\.\n\nQual delas é a sua conta principal/)
  await fala('nubank')
  const r = await fala('/editar')
  assert.match(r, /Até agora eu anotei:\n• Nubank: R\$ 150,00 \(principal\)\n• Inter: R\$ 80,00/)
  assert.match(await fala('o inter é 95'), /^Pronto, o Inter agora está com R\$ 95,00\..*Voltando pro cadastro: E dinheiro guardado/s)
  assert.equal(saldoDe(carteira('Inter')!.id), 95)
  await fala('editar')
  assert.match(await fala('tira o inter'), /^Tirei o Inter\./)
  assert.ok(!carteira('Inter'))
  assert.match(await fala('pronto'), /^Beleza\..*Voltando pro cadastro: E dinheiro guardado/s)
  assert.equal(estado()?.etapa, 'reserva')
})
await caso('PEDIDO DO ARTHUR (2026-12-10): /ajuda no meio do cadastro manda a lista com o /editar e volta para a pergunta', async () => {
  semearNova(); await confirmar(); await fala('4'); await fala('nubank')
  const r = await fala('/ajuda')
  assert.match(r, /aqui vai o que eu faço e os comandos/)
  assert.match(r, /\/editar: corrige o que eu anotei no cadastro/)
  assert.match(r, /Voltando pro cadastro: .*Nubank/s)
  assert.equal(estado()?.etapa, 'saldo', 'o cadastro segue na mesma pergunta')
  assert.match(await fala('150'), /Tem mais alguma conta/)
})
await caso('/editar não tira a única conta (sem ela o gasto iria para conta nenhuma, A19)', async () => {
  semearNova(); await confirmar(); await fala('4'); await fala('nubank'); await fala('150')
  await fala('/editar')
  assert.match(await fala('tira o nubank'), /é a sua única conta/)
  assert.ok(carteira('Nubank'), 'a conta continua')
})
await caso('/editar não apaga conta que já tem lançamento', async () => {
  semearNova(); await confirmar(); await fala('4'); await fala('nubank'); await fala('150')
  E.tabelas.lancamentos.push({ user_id: NOVA, id: 'l-x', tipo: 'saida', valor: 10, data: HOJE, descricao: 'x', carteira_id: carteira('Nubank')!.id })
  // Uma segunda conta: com o Nubank sendo a única, a trava da última conta responderia antes.
  E.tabelas.carteiras.push({ user_id: NOVA, id: 'w-inter', nome: 'Inter', tipo: 'banco', saldo_inicial: 0, padrao: false })
  await fala('/editar')
  assert.match(await fala('apaga o nubank'), /já tem coisa anotada/)
  assert.ok(carteira('Nubank'))
})

await caso('PULAR em todas as etapas: termina sem gravar nada além do mínimo', async () => {
  semearNova()
  await confirmar()
  const respostas = []
  for (let i = 0; i < 10 && estado()?.etapa !== 'fim'; i++) respostas.push(await fala('pular'))
  assert.equal(estado()?.etapa, 'fim', JSON.stringify(respostas))
  assert.equal(respostas.at(-1), C.TEXTO_FIM)
  assert.equal(perfil().ramo, '')
  assert.deepEqual(carteiras().map((c) => c.nome), ['Conta do banco'])
  assert.equal(E.tabelas.fixas.filter((f) => f.user_id === NOVA).length, 0)
})

await caso('"outro" ramo pergunta a ocupação; número fora da lista repete a pergunta', async () => {
  semearNova()
  await confirmar()
  const r = await fala('12')
  assert.match(r, /^Não entendi esse número\. Me conta: você trabalha com o quê\?/)
  assert.match(await fala('8'), /^E o que você faz, exatamente\?/)
  assert.match(await fala('fotógrafa'), /^Boa, Bia! Você é fotógrafa, anotado\.\n\nE o dinheiro do trabalho cai em qual banco\?/)
  assert.deepEqual([perfil().ramo, perfil().ocupacao], ['outro', 'fotógrafa'])
})

await caso('um gasto no meio da configuração: é anotado, e a pergunta da configuração volta no fim (até 2 vezes; depois a etapa é pulada)', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  ia.regras = [[/gás/, acoes(acao({ valor: 30, descricao: 'Gás', carteira_id: 'banco', categoria_id: null }))]]
  const r1 = await fala('paguei 30 de gás no pix')
  assert.match(r1, /R\$ 30,00/)
  assert.match(r1, /\n\nE o dinheiro do trabalho cai em qual banco\?/)
  assert.equal(lancs().length, 1)
  assert.equal(ia.chamadas.configuracao, 0, 'lançamento no meio da configuração não passa pela IA da configuração')
  const r2 = await fala('paguei 30 de gás no pix de novo')
  assert.match(r2, /cai em qual banco/)
  // Terceira vez ignorada: a etapa do banco é pulada e vem a próxima.
  const r3 = await fala('paguei 30 de gás no pix mais uma')
  assert.doesNotMatch(r3, /cai em qual banco/)
  assert.match(r3, /Quanto tem nessa conta hoje/)
  assert.equal(estado()?.etapa, 'saldo')
})

await caso('pergunta própria da conversa vem primeiro: a da configuração espera a vez', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  E.tabelas.carteiras.push({ user_id: NOVA, id: 'din', nome: 'Dinheiro', tipo: 'dinheiro', saldo_inicial: 0, padrao: false, fechamento: null, vencimento: null, conta_pagamento_id: null })
  for (const c of E.tabelas.carteiras) if (c.user_id === NOVA) c.padrao = false // sem principal: a marmita pergunta a conta
  ia.regras = [[/marmita/, acoes(acao({ valor: 18, descricao: 'Marmita', meio: null, carteira_id: null, categoria_id: null }))]]
  const p = await fala('comprei uma marmita de 18')
  assert.match(p, /saiu de qual conta\?/)
  assert.doesNotMatch(p, /cai em qual banco/, 'duas perguntas na mesma mensagem')
  // "Dinheiro" aqui é a resposta da pergunta em aberto ("saiu de qual conta?"), não a resposta da configuração (que criaria uma conta Dinheiro
  // e perguntaria o saldo dela, deixando a marmita sem anotar).
  const r = await fala('Dinheiro')
  assert.match(r, /R\$ 18,00/, r)
  assert.equal(lancs().find((l) => Number(l.valor) === 18)?.carteira_id, 'din')
  assert.match(r, /\n\nE o dinheiro do trabalho cai em qual banco\?/)
  assert.equal(carteiras().filter((c) => c.tipo === 'dinheiro').length, 1, 'a configuração criou outra conta Dinheiro')
  assert.equal(estado()?.etapa, 'banco')
})

await caso('print da tela de saldo na etapa do banco: põe o banco e o saldo de uma vez, e nunca vira lançamento', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  ia.documento = { tipo: 'saldo', meio: null, vencimento: null, resumo: 'Tela de saldo', banco: 'NU PAGAMENTOS - IP', saldo: 1237.45, transacoes: [] }
  const r = await foto()
  assert.match(r, /^Li o print: Nubank, com R\$ 1\.237,45 de saldo\. Anotado\.\n\nTem mais alguma conta/)
  assert.equal(saldoDe('banco'), 1237.45)
  assert.equal(carteiras().find((c) => c.id === 'banco')?.nome, 'Nubank')
  assert.equal(lancs().length, 0)
})

await caso('extrato importado depois do saldo, na mesma conta: o saldo de hoje continua o lido (não soma em dobro)', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  await fala('nubank')
  await fala('1.000')
  assert.equal(saldoDe('banco'), 1000)
  ia.documento = {
    tipo: 'extrato', meio: null, vencimento: null, resumo: 'Extrato', banco: 'Nubank', saldo: 1000,
    transacoes: [{ descricao: 'Cliente Ana', valor: 300, movimento: 'entrada', data: HOJE }, { descricao: 'Mercado', valor: 80, movimento: 'saida', data: HOJE }],
  }
  const e = await foto('extrato.jpg')
  assert.match(e, /Conferi o extrato do Nubank: 2 movimentos/)
  const s = await fala('sim')
  assert.match(s, /anotei os 2 que faltavam/)
  assert.equal(lancs().length, 2)
  assert.equal(saldoDe('banco'), 1000, 'o histórico do extrato somou em cima do saldo de hoje')
  assert.match(s, /Tem mais alguma conta/, 'a configuração segue depois do extrato')
})

await caso('conta que já tem lançamento: o saldo dito é o de hoje (o inicial desconta o lançado)', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  await fala('nubank')
  E.tabelas.lancamentos.push({ user_id: NOVA, id: 'l1', tipo: 'saida', valor: 10, carteira_id: 'banco', data: HOJE, descricao: 'x', pessoal: false })
  const r = await fala('500')
  assert.match(r, /^Anotei R\$ 500,00 no Nubank\./, r)
  assert.equal(Number(carteiras().find((c) => c.id === 'banco')!.saldo_inicial), 510)
  assert.equal(saldoDe('banco'), 500)
})

await caso('A11: conta com mais de 1000 lançamentos: o saldo dito continua sendo o de hoje (a leitura não pode parar em 1000)', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  await fala('nubank')
  for (let i = 0; i < 1200; i++) E.tabelas.lancamentos.push({ user_id: NOVA, id: `l${String(i).padStart(4, '0')}`, tipo: 'saida', valor: 1, carteira_id: 'banco', data: HOJE, descricao: 'x', pessoal: false })
  const r = await fala('500')
  assert.match(r, /^Anotei R\$ 500,00 no Nubank\./, r)
  assert.equal(Number(carteiras().find((c) => c.id === 'banco')!.saldo_inicial), 1700, 'o inicial descontou só os 1000 primeiros lançamentos')
  assert.equal(saldoDe('banco'), 500)
})

await caso('cartão sem o dia: pergunta o dia antes de gravar', async () => {
  semearNova()
  await confirmar()
  await pularAte('cartao')
  assert.match(await fala('Inter'), /^E a fatura do Inter vence que dia\?/)
  assert.equal(carteiras().filter((c) => c.tipo === 'cartao').length, 0)
  assert.match(await fala('15'), /^Anotei o Cartão Inter, com a fatura vencendo todo dia 15/)
  assert.equal(carteira('Cartão Inter')?.vencimento, 15)
})

await caso('reação ("certo", "show", "kkkk") nas etapas de banco e cartão não vira nome de conta', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  for (const t of ['certo', 'show', 'kkkk', 'blz', 'massa', 'top', 'entendi']) {
    await fala(t)
    assert.equal(carteiras().find((c) => c.id === 'banco')?.nome, 'Conta do banco', t)
    assert.ok(!estado()?.bancoNome, `"${t}" foi pedido como nome de banco`)
  }
  for (const t of ['show', 'certo', 'top']) assert.equal(C.lerCartao(t), null, t)
  assert.deepEqual(C.lerCartao('Riachuelo dia 10'), { banco: 'Riachuelo', dia: 10 }, 'cartão de loja com o dia vale')
  assert.deepEqual(C.lerCartao('cartão Riachuelo'), { banco: 'Riachuelo', dia: null }, 'com a palavra cartão também')
})

await caso('banco que não é conhecido: confirma antes de virar conta; SIM cria, outro nome confirma de novo, banco conhecido entra direto', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  // Nome que o código não conhece passa pela IA da configuração (pode ser banco escrito errado); aqui ela diz que é um banco fora da lista.
  const banco = (nome: string) => ({ eh_resposta: true, contas: [{ tipo: 'banco', banco: null, nome_dito: nome, saldo: null }] })
  ia.regrasConfig = [[/Cooperativa Rural/, banco('Cooperativa Rural')], [/Cooperativa do Vale/, banco('Cooperativa do Vale')]]
  assert.match(await fala('Cooperativa Rural'), /^Cooperativa Rural é o nome do seu banco, né\?/)
  assert.equal(carteiras().find((c) => c.id === 'banco')?.nome, 'Conta do banco', 'virou conta antes de confirmar')
  assert.match(await fala('Coop Sertão'), /^Coop Sertão é o nome do seu banco, né\?/)
  assert.match(await fala('sim'), /^Quanto tem no Coop Sertão hoje/)
  assert.equal(carteiras().find((c) => c.id === 'banco')?.nome, 'Coop Sertão')
  // Outra conta: banco conhecido dito na confirmação entra direto.
  await fala('100')
  assert.match(await fala('Cooperativa do Vale'), /^Cooperativa do Vale é o nome do seu banco, né\?/)
  assert.match(await fala('é o nubank'), /^Quanto tem no Nubank hoje/)
  assert.ok(carteira('Nubank'))
})

await caso('extrato ANTES do saldo (na etapa do banco): o saldo de hoje vem do extrato, a conta ganha o nome do banco e a configuração segue', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  ia.documento = {
    tipo: 'extrato', meio: null, vencimento: null, resumo: 'Extrato', banco: 'Banco Inter', saldo: 842.3,
    transacoes: [{ descricao: 'Cliente Ana', valor: 180, movimento: 'entrada', data: HOJE }, { descricao: 'Atacadão', valor: 96.4, movimento: 'saida', data: HOJE }],
  }
  const e = await foto('extrato.jpg')
  assert.match(e, /Conferi o extrato.*: 2 movimentos/)
  const s = await fala('sim')
  assert.match(s, /anotei os 2 que faltavam/)
  assert.equal(saldoDe('banco'), 842.3, 'o saldo de hoje não é o do extrato')
  assert.equal(carteiras().find((c) => c.id === 'banco')?.nome, 'Inter')
  assert.equal(estado()?.etapa, 'mais_banco')
  assert.match(s, /Tem mais alguma conta/, 'a configuração não seguiu para a etapa certa: ' + s)
})

await caso('extrato numa conta que já tinha lançamento antes: o saldo dela não é trocado pelo do extrato', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  E.tabelas.lancamentos.push({ user_id: NOVA, id: 'l-antes', tipo: 'saida', valor: 10, carteira_id: 'banco', data: HOJE, descricao: 'Pão', pessoal: false })
  ia.documento = {
    tipo: 'extrato', meio: null, vencimento: null, resumo: 'Extrato', banco: 'Banco Inter', saldo: 842.3,
    transacoes: [{ descricao: 'Cliente Ana', valor: 180, movimento: 'entrada', data: HOJE }, { descricao: 'Atacadão', valor: 96.4, movimento: 'saida', data: HOJE }],
  }
  await foto('extrato.jpg')
  await fala('sim')
  assert.equal(Number(carteiras().find((c) => c.id === 'banco')!.saldo_inicial), 0, 'trocou o saldo de uma conta que já tinha história')
  assert.equal(saldoDe('banco'), 73.6)
})

await caso('extrato na etapa do saldo e depois o valor dito: vale o do extrato, e a Granninha diz qual ficou', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  await fala('nubank')
  ia.documento = {
    tipo: 'extrato', meio: null, vencimento: null, resumo: 'Extrato', banco: 'Nubank', saldo: 500,
    transacoes: [{ descricao: 'Mercado', valor: 50, movimento: 'saida', data: HOJE }, { descricao: 'Cliente Rui', valor: 120, movimento: 'entrada', data: HOJE }],
  }
  const fx = await foto('extrato.jpg')
  assert.match(fx, /Conferi o extrato do Nubank: 2 movimentos/)
  await fala('sim')
  assert.equal(saldoDe('banco'), 500)
  // Já foi para "mais algum banco?"; se mesmo assim disser um valor, nada muda (é resposta de outra coisa) e o saldo segue o do extrato.
  assert.equal(estado()?.etapa, 'mais_banco')
})

/* ===================== a conversa do Arthur no chip (28/11): o que tinha que dar certo ===================== */

const servicoVideomaker = { eh_resposta: true, ramo: 'servicos', ocupacao: 'videomaker' }
const ultimaMsg = () => E.tabelas.mensagens.at(-1) as Record<string, any>

await caso('"Sou videomaker": resposta livre é entendida (ramo e ocupação), e o custo da IA entra na mensagem', async () => {
  semearNova()
  await confirmar()
  ia.regrasConfig = [[/videomaker/i, servicoVideomaker]]
  const r = await fala('Sou videomaker')
  assert.match(r, /^Boa, Bia! Você é videomaker, anotado\.\n\nE o dinheiro do trabalho cai em qual banco\?$/)
  assert.deepEqual([perfil().ramo, perfil().ocupacao], ['servicos', 'videomaker'])
  assert.equal(E.tabelas.categorias.find((c) => c.user_id === NOVA && c.id === 'material')?.nome, 'Material de trabalho')
  assert.equal(ia.chamadas.configuracao, 1)
  assert.equal(ia.chamadas.interpretacao, 0, 'caiu na conversa comum ("não sei te ajudar")')
  assert.ok((ultimaMsg().ia_chamadas ?? []).length >= 1, 'o custo da IA da configuração não entrou na mensagem')
})

await caso('IA fora do ar: "Sou videomaker" ainda é aceito como ocupação, e a configuração não trava', async () => {
  semearNova()
  await confirmar()
  ia.queda = true
  try {
    const r = await fala('Sou videomaker')
    assert.match(r, /^Boa, Bia! Você é videomaker, anotado\.\n\nE o dinheiro do trabalho cai em qual banco\?/)
    assert.deepEqual([perfil().ramo, perfil().ocupacao], ['outro', 'videomaker'])
    assert.equal(estado()?.etapa, 'banco')
  } finally {
    ia.queda = false
  }
})

await caso('banco escrito errado: "Você quis dizer Nubank?", sem gastar IA; com o valor junto, o saldo não é perguntado de novo', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  for (const [errado, certo] of [['nubak', 'Nubank'], ['bradeco', 'Bradesco'], ['santader', 'Santander'], ['nubnk', 'Nubank']]) assert.equal(C.sugerirBanco(errado), certo, errado)
  for (const curto of ['nu', 'bb', 'itau', 'inter', 'neon', 'next', 'xp', 'c6', 'show', 'certo']) assert.equal(C.sugerirBanco(curto), null, curto)
  assert.match(await fala('nubak'), /^Você quis dizer Nubank\?$/)
  assert.equal(carteiras().find((c) => c.id === 'banco')?.nome, 'Conta do banco', 'virou conta antes de confirmar')
  assert.match(await fala('sim'), /^Quanto tem no Nubank hoje/)
  assert.equal(carteiras().find((c) => c.id === 'banco')?.nome, 'Nubank')
  await fala('450')
  // Outro banco escrito errado, já com o valor: confirma e anota o saldo dito, sem perguntar de novo.
  assert.match(await fala('bradeco 300'), /^Você quis dizer Bradesco\?$/)
  assert.match(await fala('isso'), /^Anotei R\$ 300,00 no Bradesco\.\n\nTem mais alguma conta/)
  assert.equal(saldoDe(carteira('Bradesco')!.id), 300)
  // Não era: pede o nome de novo e não cria nada.
  assert.match(await fala('santader'), /^Você quis dizer Santander\?$/)
  assert.match(await fala('não'), /^Ah, tá\. Então me escreve o nome do banco/)
  assert.ok(!carteira('Santander'))
  assert.equal(ia.chamadas.configuracao, 0)
})

await caso('"Nubank, tenho 450": banco e saldo de uma vez; dito de novo depois, não pergunta o saldo outra vez', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  assert.match(await fala('Nubank, tenho 450 lá'), /^Anotei R\$ 450,00 no Nubank\.\n\nTem mais alguma conta de banco ou carteira digital, tipo Mercado Pago ou PicPay\?$/)
  assert.equal(saldoDe('banco'), 450)
  const r = await fala('nubank')
  assert.match(r, /^No Nubank já tá anotado: R\$ 450,00\.\n\nTem mais alguma conta/)
  assert.equal(carteiras().filter((c) => c.tipo === 'banco').length, 1, 'criou um segundo Nubank')
  assert.equal(ia.chamadas.configuracao, 0)
})

await caso('caixinha é dinheiro guardado (fora do disponível), não banco; "caixinha do nubank" não vira um segundo Nubank', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  await fala('nubank 450')
  assert.match(await fala('caixinha'), /^Quanto tem na Caixinha Nubank hoje/)
  const cx = carteira('Caixinha Nubank')!
  assert.deepEqual([cx.tipo, cx.padrao], ['investimento', false])
  assert.match(await fala('uns 1.200'), /^Me manda o valor certinho que aparece no app, com os centavos, tipo 612,40\./)
  assert.equal(saldoDe(cx.id), 0, 'gravou o valor de cabeça antes de pedir o certinho')
  assert.match(await fala('1.234,56'), /^Anotei R\$ 1\.234,56 na Caixinha Nubank\./)
  assert.equal(saldoDe(cx.id), 1234.56)
  assert.equal(carteiras().filter((c) => c.tipo === 'banco').length, 1)
  assert.equal(C.lerReserva('caixinha do nubank'), 'Caixinha Nubank')
  assert.equal(C.lerReserva('cofrinho em casa'), null, 'cofrinho em casa é dinheiro em espécie')
  assert.equal(C.ehEspecie('guardo em casa'), true)
  assert.equal(C.lerReserva('paguei 50 da caixinha'), null)
  assert.equal(ia.chamadas.configuracao, 0)
})

await caso('"recebo no nubank", "pago tudo pelo inter", "entrou no nubank": verbo sem valor é resposta, não lançamento; dois bancos vão para a IA', async () => {
  for (const [frase, banco] of [['recebo no nubank', 'Nubank'], ['pago tudo pelo inter', 'Inter'], ['entrou no nubank', 'Nubank']]) {
    semear()
    semearNova()
    await confirmar()
    await fala('4')
    const r = await fala(frase)
    assert.match(r, new RegExp(`^Quanto tem no ${banco} hoje`), `${frase} → ${r} (${ultimaMsg().erro ?? ''})`)
    assert.equal(carteiras().find((c) => c.id === 'banco')?.nome, banco, frase)
    assert.equal(lancs().length, 0, frase)
  }
  assert.equal(C.pareceLancamento('recebi 200 no pix'), true)
  assert.equal(C.pareceLancamento('recebo no nubank'), false)
  // Dois bancos numa frase curta: o código não escolhe um e esquece o outro.
  semear()
  semearNova()
  await confirmar()
  await fala('4')
  ia.regrasConfig = [[/nubank e inter/, { eh_resposta: true, contas: [{ tipo: 'banco', banco: 'Nubank', nome_dito: 'nubank', saldo: null }, { tipo: 'banco', banco: 'Inter', nome_dito: 'inter', saldo: null }] }]]
  assert.match(await fala('nubank e inter'), /^Quanto tem no Nubank hoje/)
  assert.ok(carteira('Inter'), 'o Inter sumiu')
  assert.match(await fala('100'), /^Anotei R\$ 100,00 no Nubank\.\n\nQuanto tem no Inter hoje/)
})

await caso('lançamento no meio da configuração continua lançamento (nem a IA da configuração é chamada); a pergunta volta no fim', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  await fala('nubank 450')
  ia.regras = [[/gasolina/, acoes(acao({ valor: 50, descricao: 'Gasolina', carteira_id: 'banco', categoria_id: null }))]]
  const r = await fala('paguei 50 de gasolina')
  assert.match(r, /R\$ 50,00/)
  assert.match(r, /\n\nTem mais alguma conta/)
  assert.equal(lancs().length, 1)
  assert.equal(ia.chamadas.configuracao, 0)
  assert.equal(estado()?.etapa, 'mais_banco')
})

await caso('respostas que só a IA entende: "uso o nubank e o inter" pergunta o saldo de cada um; "tenho não" no cartão segue', async () => {
  semearNova()
  await confirmar()
  await fala('4')
  ia.regrasConfig = [
    [/nubank e o inter/, { eh_resposta: true, contas: [{ tipo: 'banco', banco: 'Nubank', nome_dito: 'nubank', saldo: 300 }, { tipo: 'banco', banco: 'Inter', nome_dito: 'inter', saldo: null }] }],
    [/tenho não/, { eh_resposta: true, sim_nao: 'nao' }],
    [/banco inventado/, { eh_resposta: true, contas: [{ tipo: 'banco', banco: 'Banco Que Nao Existe', nome_dito: 'x', saldo: 999999999999 }] }],
  ]
  const r = await fala('uso o nubank e o inter, no nubank tem 300')
  assert.match(r, /^Anotei R\$ 300,00 no Nubank\.\n\nQuanto tem no Inter hoje/)
  assert.match(await fala('80'), /^Anotei R\$ 80,00 no Inter\.\n\nTem mais alguma conta/)
  // Dois bancos: pergunta qual é a principal e diz para que ela serve (pedido do Arthur, 2026-12-09).
  assert.match(await fala('não'), /^Qual delas é a sua conta principal: Nubank ou Inter\? É nela que eu anoto pix, débito e comprovante quando você não disser o banco\.$/)
  assert.match(await fala('o inter'), /^Fechado, o Inter é a sua principal\. Pix, débito ou comprovante sem dizer o banco eu anoto no Inter\.\n\nE dinheiro guardado/)
  assert.deepEqual(carteiras().filter((c) => c.padrao).map((c) => c.nome), ['Inter'])
  assert.match(await fala('não'), /^E dinheiro vivo/)
  assert.match(await fala('não'), /^Usa cartão de crédito\?/)
  assert.equal(await fala('tenho não'), 'Você é MEI?')
  // O que a IA devolve é conferido: banco fora da lista não vira nome, valor absurdo não vira saldo.
  const { validar } = await import('../src/config-entender.ts')
  const v = validar({ eh_resposta: true, ramo: 'astronauta', ocupacao: 'quanto custa?', contas: [{ tipo: 'banco', banco: 'Banco Que Nao Existe', nome_dito: 'x', saldo: 1e12 }], cartao_dia: 45 } as never)
  assert.deepEqual([v.ramo, v.ocupacao, v.contas[0].banco, v.contas[0].saldo, v.cartao_dia], [null, null, null, null, null])
})

/* ===================== quem fica de fora ===================== */

await caso('conta do cadastro antigo (sem a marca) confirma como sempre, sem configuração', async () => {
  semearNova({ via: null })
  const r = await confirmar()
  assert.doesNotMatch(r, /perguntas rápidas/)
  assert.ok(!estado())
  ia.regras = [[/^4$/, SEM_ACAO]]
  await fala('4')
  assert.equal(perfil().ramo, '')
})

await caso('chave ONBOARDING_WHATS desligada: ninguém entra na configuração', async () => {
  process.env.ONBOARDING_WHATS = 'off'
  try {
    semearNova()
    const r = await confirmar()
    assert.doesNotMatch(r, /perguntas rápidas/)
    assert.ok(!estado())
  } finally {
    process.env.ONBOARDING_WHATS = 'on'
  }
})

await caso('banco sem a migration (colunas não existem): confirma como sempre e nada quebra', async () => {
  semearNova()
  E.recusarColuna = 'onboarding_via'
  try {
    const r = await confirmar()
    assert.equal(perfil().whats_verificado, true)
    assert.doesNotMatch(r, /perguntas rápidas/)
    ia.regras = [[/pão/, acoes(acao({ valor: 12, descricao: 'Pão', carteira_id: 'banco' }))]]
    assert.match(await fala('paguei 12 de pão'), /R\$ 12,00/)
  } finally {
    E.recusarColuna = null
    F.esquecerColunaFaltando()
  }
})

await caso('configuração abandonada há mais de 7 dias: para de perguntar', async () => {
  semearNova()
  await confirmar()
  const velho = new Date(Date.now() - 8 * 24 * 3600_000).toISOString()
  perfil().config_whats = { ...estado(), em: velho, inicio: velho }
  ia.regras = [[/pão/, acoes(acao({ valor: 12, descricao: 'Pão', carteira_id: 'banco' }))]]
  const r = await fala('paguei 12 de pão')
  assert.doesNotMatch(r, /o que você faz/, r)
  assert.equal(estado()?.etapa, 'fim', JSON.stringify(perfil()))
})

/* ===================== provocação do cadastro (IA real, 2026-12-09) ===================== */

await caso('PROVOCAÇÃO: "não tenho cartão" pula o cartão (antes criava o "Cartão Nã Tenho"); "é só isso" e "não uso não" também', async () => {
  for (const f of ['não tenho cartão', 'não uso cartão', 'é só isso', 'só isso mesmo', 'não uso não', 'nenhum', 'não tenho mais nenhuma']) assert.equal(C.ehNao(f), true, f)
  for (const f of ['nubank', 'não sei', 'nao lembro o dia', 'sim']) assert.equal(C.ehNao(f), false, f)
  semearNova()
  await confirmar()
  await fala('beleza')
  await fala('nubank')
  await fala('1500')
  await fala('não')
  await fala('não tenho caixinha')
  await fala('não guardo')
  assert.equal(estado()?.etapa, 'cartao')
  const r = await fala('não tenho cartão')
  assert.doesNotMatch(r, /fatura do/, r)
  assert.equal(carteiras().filter((c) => c.tipo === 'cartao').length, 0)
  assert.equal(estado()?.etapa, 'das')
})

await caso('PROVOCAÇÃO: na pergunta do banco, "não" e "não sei" deixam "Conta do banco" e seguem (antes voltava a mesma pergunta)', async () => {
  for (const resp of ['não', 'não sei']) {
    semear()
    semearNova()
    await confirmar()
    await fala('beleza')
    const r = await fala(resp)
    assert.match(r, /deixo como "Conta do banco"/, `${resp}: ${r}`)
    assert.equal(estado()?.etapa, 'saldo', resp)
  }
})

await caso('PROVOCAÇÃO: número solto em "mais alguma conta?" não vira dinheiro (antes "2" = R$ 2,00 em dinheiro)', async () => {
  semearNova()
  await confirmar()
  await fala('beleza')
  await fala('nubank')
  await fala('1500')
  const r = await fala('2')
  assert.match(r, /Não entendi esse número/, r)
  assert.equal(carteiras().filter((c) => c.tipo === 'dinheiro').length, 0)
})

await caso('PROVOCAÇÃO: gasto no meio da configuração e depois "tenho 1000": o saldo de hoje fica 1000 (antes descartava e ficava -18)', async () => {
  semearNova()
  await confirmar()
  await fala('beleza')
  ia.regras = [[/marmita/, acoes(acao({ valor: 18, descricao: 'Marmita', meio: null, carteira_id: null, categoria_id: null }))]]
  await fala('gastei 18 de marmita')
  assert.equal(lancs().length, 1)
  await fala('nubank')
  const r = await fala('tenho 1000')
  assert.match(r, /Anotei R\$ 1\.000,00 no Nubank/, r)
  assert.equal(saldoDe('banco'), 1000)
})

await caso('PROVOCAÇÃO 2: "uns 2k" é 2.000 (antes R$ 2,00); "tô no negativo 200" é -200 (antes +200)', async () => {
  for (const [f, v] of [['uns 2k', 2000], ['2 mil', 2000], ['1,5k', 1500], ['tenho 1000', 1000], ['tô no negativo 200', -200], ['-150', -150], ['devendo 80 reais', -80], ['nubank dia 10', null]] as const) assert.equal(C.valorNaFrase(f), v, f)
  semearNova()
  await confirmar()
  await fala('beleza')
  await fala('inter')
  assert.match(await fala('uns 2k'), /^Me manda o valor certinho que aparece no app, com os centavos, tipo 612,40\./)
  // Insistiu no de cabeça: fica ele, com o lembrete do /configurar.
  const r = await fala('uns 2k mesmo')
  assert.match(r, /^Fica esse por enquanto\. Quando puder, confere no app e manda \/configurar.*Anotei R\$ 2\.000,00 no Inter/s, r)
  semear()
  semearNova()
  await confirmar()
  await fala('beleza')
  await fala('caixa')
  const n = await fala('tô no negativo 200')
  assert.match(n, /Anotei -R\$ 200,00 na Caixa/, n)
  assert.equal(saldoDe('banco'), -200)
})

await caso('PROVOCAÇÃO 2: "é só isso" e "não tenho" fecham as contas de todo mês (antes caíam na conversa e a pergunta voltava)', async () => {
  for (const resp of ['é só isso', 'não tenho']) {
    semear()
    semearNova()
    await confirmar()
    await pularAte('fixas')
    assert.equal(estado()?.etapa, 'fixas', resp)
    await fala(resp)
    assert.equal(estado()?.etapa ?? 'fim', 'fim', resp)
  }
})

await caso('PROVOCAÇÃO 2: gasto antes de dizer o saldo não mostra "Saldo -R$ 18" nem "ficou negativo"', async () => {
  semearNova()
  await confirmar()
  await fala('beleza')
  ia.regras = [[/marmita/, acoes(acao({ valor: 18, descricao: 'Marmita', meio: null, carteira_id: null, categoria_id: null }))]]
  const r = await fala('gastei 18 de marmita')
  assert.match(r, /saiu R\$ 18,00/, r)
  assert.doesNotMatch(r, /Saldo|negativ/, r)
})

await caso('CASO REAL (Rodrigo, 2026-12-09): mandou aluguel e depois outra coisa: encerra, sem repetir "quais contas chegam todo mês?"', async () => {
  semearNova()
  await confirmar()
  await pularAte('fixas')
  assert.equal(estado()?.etapa, 'fixas')
  ia.regras = [
    [/aluguel/i, acoes(acao({ tipo_acao: 'recorrente', valor: 750, descricao: 'Aluguel', categoria_id: 'aluguel', dia_do_mes: 10, meio: null }))],
    [/paguei/i, { ...SEM_ACAO, intencao: 'pergunta', pergunta: 'o que paguei este mês?' }],
  ]
  assert.match(await fala('Aluguel 750 dia 10'), /Tem mais alguma conta de todo mês\?$/)
  const r = await fala('Sim já paguei')
  assert.doesNotMatch(r, /quais contas chegam todo mês/, r)
  assert.match(r, /tá tudo configurado/, r)
  assert.equal(estado()?.etapa ?? 'fim', 'fim')
  assert.doesNotMatch(await fala('Já cadastrei porque está perguntando novamente'), /quais contas chegam todo mês/)
})

await caso('contas de todo mês: "sim" pede a conta em vez de cair na conversa', async () => {
  semearNova()
  await confirmar()
  await pularAte('fixas')
  assert.match(await fala('sim'), /uma por vez/)
  assert.equal(estado()?.etapa, 'fixas')
})

/* ===================== rodada 3 da provocação (2026-12-09) ===================== */

await caso('R3: profissão + banco + saldo na mesma frase não são perguntados de novo; "caixa de som" não é banco', async () => {
  assert.deepEqual(F.contasNaFrase('trabalho com caixa de som'), [])
  assert.deepEqual(F.contasNaFrase('uso o itaú e o bradesco').map((c) => c.nome), ['Itaú', 'Bradesco'])
  semearNova()
  await confirmar()
  ia.regrasConfig = [[/cabeleireira/, { eh_resposta: true, ramo: 'beleza', ocupacao: 'cabeleireira' }]]
  assert.match(await fala('sou cabeleireira, uso o nubank, tenho uns 2 mil lá'), /^Me manda o valor certinho que aparece no app, com os centavos, tipo 612,40\./)
  // O valor certinho entra no lugar, e a frase inteira (profissão e banco) é lida de novo.
  const r = await fala('2.000')
  assert.match(r, /Anotei R\$ 2\.000,00 no Nubank/, r)
  assert.equal(perfil().ocupacao, 'cabeleireira')
  assert.doesNotMatch(r, /cai em qual banco/, r)
  assert.equal(carteira('Nubank')?.saldo_inicial, 2000)
  assert.equal(estado()?.etapa, 'mais_banco')
})

await caso('R3: "uns 600" na pergunta do banco guarda o valor e pergunta o banco; o banco dito depois fica com 600', async () => {
  semearNova()
  await confirmar()
  await fala('beleza')
  assert.match(await fala('uns 600'), /^Me manda o valor certinho que aparece no app, com os centavos, tipo 612,40\./)
  const r = await fala('600')
  assert.match(r, /R\$ 600,00\. E esse dinheiro tá em qual banco\?/, r)
  const r2 = await fala('nubank')
  assert.match(r2, /Anotei R\$ 600,00 no Nubank/, r2)
  assert.equal(carteira('Nubank')?.saldo_inicial, 600)
})

await caso('R3: "não" e "é só isso" na pergunta do saldo deixam em zero e seguem (antes "não sei te ajudar")', async () => {
  for (const resp of ['não', 'é só isso', 'pronto']) {
    semear()
    semearNova()
    await confirmar()
    await fala('beleza')
    await fala('nubank')
    const r = await fala(resp)
    assert.match(r, /deixo em zero/, `${resp}: ${r}`)
    assert.equal(estado()?.etapa, 'mais_banco', resp)
  }
})

await caso('R3: dois cartões na mesma frase viram dois cartões (antes o segundo sumia)', async () => {
  semearNova()
  await confirmar()
  await pularAte('cartao')
  const r = await fala('sim, nubank dia 10 e itaú dia 5')
  assert.match(r, /Cartão Nubank \(dia 10\) e Cartão Itaú \(dia 5\)/, r)
  assert.deepEqual(carteiras().filter((c) => c.tipo === 'cartao').map((c) => [c.nome, c.vencimento]), [['Cartão Nubank', 10], ['Cartão Itaú', 5]])
})

await caso('R3: "não quero configurar agora" para tudo; gasto funciona sem a pergunta voltar; CONFIGURAR retoma de onde parou', async () => {
  for (const f of ['não quero configurar agora', 'depois eu vejo isso', 'tô sem tempo']) assert.equal(C.ehAdiar(f), true, f)
  for (const f of ['depois', 'nubank', 'não']) assert.equal(C.ehAdiar(f), false, f)
  for (const f of ['CONFIGURAR', '/ajustes', 'configurações', 'terminar cadastro']) assert.equal(C.ehConfigurar(f), true, f)
  semearNova()
  await confirmar()
  await fala('beleza')
  const r = await fala('não quero configurar agora')
  assert.match(r, /paro por aqui.*CONFIGURAR/s, r)
  ia.regras = [[/uber/, acoes(acao({ valor: 30, descricao: 'Uber', meio: null, carteira_id: null, categoria_id: null }))]]
  const g = await fala('gastei 30 de uber')
  assert.doesNotMatch(g, /qual banco/, g)
  const v = await fala('CONFIGURAR')
  assert.match(v, /^Bora!\n\nE o dinheiro do trabalho cai em qual banco\?/, v)
  assert.equal(estado()?.etapa, 'banco')
})

await caso('R3: "ok" logo depois da pergunta não fica em silêncio: a pergunta volta', async () => {
  semearNova()
  await confirmar()
  const r = await fala('ok')
  assert.match(r, /trabalha com o quê/, r)
})

await caso('R3: "por que está perguntando novamente?" recebe desculpa, não "não sei te ajudar"; "já mandei 50" segue sendo lançamento', async () => {
  const { reclamacao } = await import('../src/atalhos.ts')
  assert.equal(reclamacao('Já cadastrei porque está perguntando novamente'), 'repetiu')
  assert.equal(reclamacao('Já falei cacete por que pergunta de novo ?'), 'repetiu')
  assert.equal(reclamacao('já mandei 50 pro fornecedor'), null)
  semearNova()
  await confirmar()
  await pularAte('fixas')
  await fala('pronto')
  const r = await fala('Já cadastrei porque está perguntando novamente')
  assert.match(r, /Desculpa a repetição/, r)
})

/* ===================== caixinha e dinheiro em casa como perguntas próprias; /configurar depois (Arthur, 2026-12-09) ===================== */

await caso('CAIXINHA: cada pergunta só passa com "não"; "não" na caixinha pula só ela; banco + valor na caixinha é dinheiro guardado', async () => {
  semearNova()
  await confirmar()
  await fala('beleza')
  await fala('nubank')
  await fala('800')
  assert.equal(estado()?.etapa, 'mais_banco')
  const r1 = await fala('não')
  assert.match(r1, /^E dinheiro guardado: tem caixinha, poupança ou investimento\?/, r1)
  const r2 = await fala('nubank 500')
  assert.match(r2, /^Anotei R\$ 500,00 na Reserva Nubank\.\n\nAlém da Reserva Nubank, tem outra/, r2)
  assert.equal(carteira('Reserva Nubank')?.tipo, 'investimento')
  assert.equal(carteira('Reserva Nubank')?.saldo_inicial, 500)
  assert.equal(carteiras().filter((c) => c.tipo === 'banco').length, 1, 'não virou um segundo Nubank')
  const r3 = await fala('não')
  assert.match(r3, /^E dinheiro vivo: guarda algum em casa/, r3)
  assert.match(await fala('uns 200'), /^Conta certinho quanto tem, tipo 150 ou 87,50\./)
  // Não sabe agora: fica o de cabeça, com o lembrete.
  const r4 = await fala('não sei')
  assert.match(r4, /^Fica esse por enquanto.*Anotei R\$ 200,00 em dinheiro\.\n\nUsa cartão de crédito\?/s, r4)
  assert.equal(carteira('Dinheiro')?.saldo_inicial, 200)
})

await caso('CAIXINHA: dita junto com o banco não volta crua ("Além da..."); dinheiro vivo "sim" pergunta quanto', async () => {
  semearNova()
  await confirmar()
  await fala('beleza')
  await fala('nubank')
  await fala('800')
  await fala('caixinha do nubank 300')
  assert.equal(carteira('Caixinha Nubank')?.saldo_inicial, 300)
  const r = await fala('não')
  assert.match(r, /^Além da Caixinha Nubank, tem outra caixinha/, r)
  assert.equal(estado()?.etapa, 'reserva')
  semear()
  semearNova()
  await confirmar()
  await pularAte('especie')
  const s = await fala('sim')
  assert.match(s, /^Quanto tem em dinheiro hoje/, s)
  assert.match(await fala('150'), /Anotei R\$ 150,00 em dinheiro\.\n\nUsa cartão/)
})

await caso('CAIXINHA: a pergunta repetida também mostra o "Além da" (perguntaViva no depoisDaMensagem)', async () => {
  semearNova()
  await confirmar()
  await fala('beleza')
  await fala('nubank')
  await fala('800')
  await fala('caixinha do nubank 300')
  await fala('não')
  ia.regras = [[/uber/, acoes(acao({ valor: 30, descricao: 'Uber', carteira_id: 'banco' }))]]
  const antes = JSON.stringify(estado())
  const r = await fala('gastei 30 de uber')
  assert.match(r, /Além da Caixinha Nubank, tem outra caixinha/, r + ' | ' + antes + ' | ' + JSON.stringify(estado()))
})

await caso('ESTADO ANTIGO: quem ficou parado em mais_banco (antes da mudança) segue: "não" vai para a caixinha', async () => {
  semearNova()
  await confirmar()
  perfil().config_whats = { ...estado(), etapa: 'mais_banco', bancos: 1 }
  assert.match(await fala('não'), /^E dinheiro guardado/)
})

await caso('/CONFIGURAR depois do fim: pergunta o que tem de novo, faz só aquele bloco e encerra', async () => {
  semearNova()
  await confirmar()
  await pularAte('fim')
  const r = await fala('/configurar')
  assert.match(r, /^Bora!\n\nO que tem de novo pra configurar\?/, r)
  assert.equal(estado()?.etapa, 'novo')
  assert.match(await fala('cartão'), /De qual banco é o cartão/)
  assert.match(await fala('inter dia 5'), /Anotei o Cartão Inter.*Tem outro cartão\?/s)
  const f = await fala('não')
  assert.match(f, /^Feito!/, f)
  assert.equal(estado()?.etapa, 'fim')
  // De novo, já com o dado junto: "caixinha do nubank 800".
  await fala('/configurar')
  const c = await fala('caixinha do nubank 800')
  assert.match(c, /Anotei R\$ 800,00 na Caixinha/, c)
  assert.match(await fala('não'), /^Feito!/)
  assert.match(await fala('/ajustes'), /O que tem de novo/)
  assert.match(await fala('nada não'), /deixei tudo como estava/)
})

await caso('/CONFIGURAR de quem fez o cadastro pelo SITE (sem config_whats): cai no "o que tem de novo", não na profissão', async () => {
  semearNova({ via: 'site' })
  Object.assign(perfil(), { whats_verificado: true, onboarding_feito: true, ramo: 'beleza' })
  E.tabelas.verificacoes = []
  const r = await fala('configurar')
  assert.match(r, /O que tem de novo pra configurar/, r)
  const b = await fala('conta de banco')
  assert.match(b, /Qual banco\?/, b)
  assert.match(await fala('inter 300'), /Anotei R\$ 300,00 no Inter/)
  assert.match(await fala('não'), /^Feito!/)
  assert.equal(carteira('Inter')?.saldo_inicial, 300)
})

await caso('RODADA IA: "pix" no banco pergunta qual app; "sim" em "tem outro cartão?" pede o cartão; a pergunta que volta é "Tem outro cartão?"', async () => {
  semearNova()
  await confirmar()
  await fala('beleza')
  assert.match(await fala('pix'), /O pix cai em algum banco ou app/)
  semear()
  semearNova()
  await confirmar()
  await pularAte('cartao')
  await fala('nubank dia 8')
  assert.match(await fala('sim'), /^Boa! De qual banco é o cartão/)
  ia.regras = [[/uber/, acoes(acao({ valor: 30, descricao: 'Uber', carteira_id: 'banco' }))]]
  const r = await fala('gastei 30 de uber')
  assert.match(r, /Tem outro cartão\? Se tem/, r)
  assert.doesNotMatch(r, /Usa cartão de crédito/, r)
})

await caso('RODADA IA: "pra que você quer saber isso?" no meio do cadastro: resposta curta e a pergunta volta', async () => {
  semearNova()
  await confirmar()
  await fala('beleza')
  const r = await fala('pra que você quer saber isso?')
  assert.match(r, /^É pra eu separar o dinheiro.*\n\nE o dinheiro do trabalho cai em qual banco\?$/s, r)
  assert.equal(estado()?.etapa, 'banco')
})

await caso('RODADA IA: "o que é caixinha?" explica e não cria conta; "luz 120 dia 15" no saldo e "nubank vence dia 8" na caixinha não viram saldo', async () => {
  semearNova()
  await confirmar()
  await pularAte('reserva')
  const r = await fala('o que é caixinha?')
  assert.match(r, /É o dinheiro que fica guardado separado/, r)
  assert.equal(carteiras().filter((c) => c.tipo === 'investimento').length, 0)
  const k = await fala('só o do nubank, vence dia 8')
  assert.match(k, /^Anotei o Cartão Nubank, com a fatura vencendo todo dia 8\.\n\nE dinheiro guardado/, k)
  assert.equal(carteiras().filter((c) => c.tipo === 'investimento').length, 0)
  assert.match(await fala('isso é seguro?'), /^É pra eu separar o dinheiro/)
  await fala('nubank 500')
  assert.equal(carteira('Reserva Nubank')?.saldo_inicial, 500)
  semear()
  semearNova()
  await confirmar()
  await fala('beleza')
  await fala('nubank')
  assert.equal(estado()?.etapa, 'saldo')
  await fala('luz uns 120 dia 15')
  assert.equal(carteira('Nubank')?.saldo_inicial, 0, 'a conta de luz virou saldo')
})

/* ===================== caça a erros com a IA real (2026-12-09, rodada F) ===================== */

await caso('CAÇA: "não tenho mais conta nem caixinha" pula as duas, sem criar caixinha; "não tenho cartão e não quero o DAS" pula as duas', async () => {
  assert.equal(C.negacoes('não tenho caixinha, mas tenho poupança'), null)
  semearNova()
  await confirmar()
  await pularAte('mais_banco')
  const r = await fala('não tenho mais conta nem caixinha')
  assert.match(r, /^E dinheiro vivo/, r)
  assert.equal(carteiras().filter((c) => c.tipo === 'investimento').length, 0)
  await fala('não')
  assert.equal(estado()?.etapa, 'cartao')
  assert.match(await fala('não tenho cartão e não quero o DAS'), /^Última coisa/)
})

await caso('CAÇA: "cancelar" e "quero parar" no meio param o cadastro; "tô zerado" no dinheiro é não, no saldo é zero', async () => {
  for (const f of ['cancelar', 'quero parar', 'chega']) assert.equal(C.ehAdiar(f), true, f)
  semearNova()
  await confirmar()
  await fala('beleza')
  assert.match(await fala('cancelar'), /paro por aqui.*Assinatura/s)
  semear()
  semearNova()
  await confirmar()
  await pularAte('especie')
  assert.match(await fala('tô zerado'), /^Usa cartão/)
  semear()
  semearNova()
  await confirmar()
  await fala('beleza')
  await fala('nubank')
  assert.match(await fala('tô zerado'), /^Anotei R\$ 0,00 no Nubank/)
})

await caso('CAÇA: "nubank" na pergunta do saldo da "Conta do banco" vira o nome do banco', async () => {
  semearNova()
  await confirmar()
  await fala('beleza')
  await fala('não')
  assert.equal(estado()?.etapa, 'saldo')
  assert.match(await fala('nubank'), /^Quanto tem no Nubank hoje/)
  assert.ok(carteira('Nubank') && !carteira('Conta do banco'))
})

await caso('CAÇA: duas caixinhas numa frase vão para a IA (as duas entram)', async () => {
  semearNova()
  await confirmar()
  await pularAte('reserva')
  ia.regrasConfig = [[/poupan/, { eh_resposta: true, contas: [{ tipo: 'reserva', banco: 'Nubank', nome_dito: 'caixinha no nubank', saldo: 500 }, { tipo: 'reserva', banco: 'Caixa', nome_dito: 'poupança na caixa', saldo: 1000 }] }]]
  await fala('tenho uma caixinha no nubank com uns 500 e também uma poupança na caixa com mil')
  await fala('512,30')
  assert.equal(carteiras().filter((c) => c.tipo === 'investimento').length, 2)
})

await caso('CAÇA: fixas "água varia" explica; "netflix 55" pede o dia em vez de virar gasto de hoje', async () => {
  semearNova()
  await confirmar()
  await pularAte('fixas')
  assert.match(await fala('água varia'), /Conta que muda de valor fica de fora/)
  assert.match(await fala('netflix 55'), /^Netflix de R\$ 55,00 todo mês\? Me diz o dia que vence/)
  assert.equal(lancs().length, 0)
  assert.equal(estado()?.etapa, 'fixas')
})

await caso('CAÇA: /configurar "apagar uma conta" aponta o painel e não abre "Qual banco?"', async () => {
  semearNova()
  await confirmar()
  await pularAte('fim')
  await fala('/configurar')
  const r = await fala('apagar uma conta')
  assert.match(r, /^Apagar ou renomear conta ainda é pelo painel/, r)
  assert.equal(estado()?.etapa, 'fim')
  assert.deepEqual(carteiras().map((c) => c.nome), ['Conta do banco'])
})

/** Cadastro com Nubank 800 e Inter 200, terminado. */
const comDoisBancos = async () => {
  semearNova()
  await confirmar()
  await pularAte('banco')
  await fala('nubank')
  await fala('800')
  await fala('inter')
  await fala('200')
  await pularAte('fim')
  assert.deepEqual(carteiras().map((c) => [c.nome, !!c.padrao]), [['Nubank', true], ['Inter', false]])
}
const idDe = (nome: string) => carteira(nome)!.id as string

await caso('/CONFIGURAR troca a conta principal, e o gasto sem conta dita cai na nova', async () => {
  await comDoisBancos()
  await fala('/configurar')
  assert.match(await fala('quero mudar meu banco principal'), /^Qual conta vira a principal\? Você tem: Nubank e Inter\.$/)
  assert.equal(estado()?.etapa, 'novo')
  assert.match(await fala('o inter'), /^Pronto, o Inter agora é a sua conta principal\. Pix, débito ou comprovante sem dizer o banco eu anoto no Inter\.$/)
  assert.deepEqual(carteiras().filter((c) => c.padrao).map((c) => c.nome), ['Inter'])
  assert.equal(estado()?.etapa, 'fim')
  assert.equal(estado()?.ajuste, undefined)
  ia.regras = [[/marmita/, acoes(acao({ valor: 18, descricao: 'Marmita', meio: null, carteira_id: null, categoria_id: null }))]]
  await fala('gastei 18 de marmita')
  assert.equal(lancs().at(-1)?.carteira_id, idDe('Inter'), 'o gasto sem conta dita não caiu na principal nova')
  // Tudo numa frase, e a que já é principal.
  await fala('/configurar')
  assert.match(await fala('o nubank é a principal'), /^Pronto, o Nubank agora é a sua conta principal/)
  await fala('/configurar')
  assert.match(await fala('principal nubank'), /^O Nubank já é a sua conta principal\.$/)
  assert.deepEqual(carteiras().filter((c) => c.padrao).map((c) => c.nome), ['Nubank'])
})

await caso('/CONFIGURAR acerta o saldo de hoje (com lançamento passado e futuro) e diz o de antes', async () => {
  await comDoisBancos()
  const nu = idDe('Nubank')
  E.tabelas.lancamentos.push({ id: 'l1', user_id: NOVA, tipo: 'entrada', valor: 100, carteira_id: nu, carteira_destino_id: null, data: '2026-01-10', descricao: 'Venda' })
  E.tabelas.lancamentos.push({ id: 'l2', user_id: NOVA, tipo: 'saida', valor: 30, carteira_id: nu, carteira_destino_id: null, data: '2099-01-10', descricao: 'Boleto' })
  await fala('/configurar')
  const r = await fala('corrigir o saldo do nubank pra 500')
  assert.match(r, /^Pronto, o Nubank agora está com R\$ 500,00\. Antes eu tinha R\$ 870,00 no Nubank\.$/, r)
  assert.equal(saldoDe(nu), 500)
  assert.equal(saldoDe(idDe('Inter')), 200, 'mexeu em outra conta')
  assert.equal(estado()?.etapa, 'fim')
  // O mesmo número que o "quanto tenho" usa.
  const { carregarBase } = await import('../src/base.ts')
  const { saldosDaBase } = await import('../src/consultas.ts')
  assert.equal(saldosDaBase(await carregarBase(NOVA))[nu], 500)
})

await caso('/CONFIGURAR acerta o saldo aos poucos: qual conta, quanto; conta que não existe nunca é criada', async () => {
  await comDoisBancos()
  await fala('/configurar')
  assert.match(await fala('acertar saldo'), /^De qual conta é o saldo\? Você tem: Nubank e Inter\.$/)
  assert.match(await fala('inter'), /^Quanto tem no Inter hoje\? O valor certinho do app/)
  assert.match(await fala('250'), /^Pronto, o Inter agora está com R\$ 250,00\. Antes eu tinha R\$ 200,00 no Inter\.$/)
  assert.equal(saldoDe(idDe('Inter')), 250)
  await fala('/configurar')
  assert.match(await fala('saldo do bradesco 300'), /^Não achei essa conta aqui\. De qual conta é o saldo\? Você tem: Nubank e Inter\.$/)
  assert.equal(carteiras().length, 2, 'criou conta')
  assert.match(await fala('nubank'), /^Pronto, o Nubank agora está com R\$ 300,00/)
  // Caixinha: "saldo da caixinha" acha a única caixinha; "nubank" sozinho continua sendo o banco.
  await fala('/configurar')
  await fala('caixinha do nubank 500')
  await fala('não')
  await fala('/configurar')
  assert.match(await fala('saldo da caixinha 650'), /^Pronto, a Caixinha Nubank agora está com R\$ 650,00\. Antes eu tinha R\$ 500,00 na Caixinha Nubank\.$/)
  await fala('/configurar')
  assert.match(await fala('saldo do nubank 310'), /^Pronto, o Nubank agora está com R\$ 310,00/)
  // Não quis mais: sai sem mexer.
  await fala('/configurar')
  await fala('acertar saldo')
  assert.match(await fala('não'), /^Beleza, deixei tudo como estava\.$/)
  assert.equal(estado()?.ajuste, undefined)
  await fala('/configurar')
  await fala('saldo do bradesco 300')
  assert.match(await fala('esquece'), /^Beleza, deixei tudo como estava\.$/)
})

await caso('/CONFIGURAR: pergunta do ajuste ignorada vai para o fim, nunca para o começo do cadastro; /configurar de novo não herda o ajuste', async () => {
  await comDoisBancos()
  await fala('/configurar')
  await fala('acertar saldo')
  const rs: string[] = []
  for (let i = 0; i < 4; i++) rs.push(await fala('bom dia, tudo bem com você hoje'))
  assert.equal(estado()?.etapa, 'fim', rs.join(' | '))
  assert.ok(rs.some((r) => /De qual conta é o saldo/.test(r)), 'a pergunta do ajuste nunca voltou: ' + rs.join(' | '))
  await fala('/configurar')
  await fala('acertar saldo')
  const r = await fala('/configurar')
  assert.match(r, /O que tem de novo pra configurar/, r)
  assert.equal(estado()?.ajuste, undefined)
})

await caso('CAÇA: lançamento com pergunta aberta no meio do cadastro: "nubank" e "400" respondem o cadastro e a pergunta aberta é lembrada', async () => {
  semearNova()
  await confirmar()
  await fala('beleza')
  ia.regras = [[/gasolina/, acoes(acao({ valor: 30, descricao: 'Gasolina', meio: null, carteira_id: null, categoria_id: null }))]]
  semPrincipal()
  E.tabelas.carteiras.push({ user_id: NOVA, id: 'k2', nome: 'Inter', tipo: 'banco', saldo_inicial: 0, padrao: false, fechamento: null, vencimento: null, conta_pagamento_id: null })
  for (const c of carteiras()) c.padrao = false
  const g = await fala('paguei 30 de gasolina')
  assert.match(g, /\n1\./, 'tem uma pergunta com opções aberta: ' + g)
  const r = await fala('nubank')
  assert.match(r, /^Quanto tem no Nubank hoje.*E ficou esse aqui esperando/s, r)
  assert.equal(r.split('E ficou esse aqui esperando').length, 2, 'aviso da pergunta aberta em dobro: ' + r)
  const v = await fala('400')
  assert.match(v, /^Anotei R\$ 400,00 no Nubank/, v)
})

await caso('CAÇA: "400" → "de quê? Entrou ou saiu?" → "não" larga, não vira entrada', async () => {
  semearNova()
  await confirmar()
  await pularAte('fim')
  assert.match(await fala('400'), /de quê\? Entrou ou saiu\?/)
  const r = await fala('não')
  assert.match(r, /não anotei/i, r)
  assert.equal(lancs().length, 0)
})

await caso('CAÇA 2: "não" solto depois do fim não vira "não sei te ajudar"', async () => {
  semearNova()
  await confirmar()
  await pularAte('fim')
  const r = await fala('não')
  assert.doesNotMatch(r, /não sei te ajudar/, r)
})

await caso('VALOR EXATO: saldo de cabeça pede o certinho do app; o certinho entra com o banco dito antes; frase inteira de novo vale; /configurar também', async () => {
  const PEDE = /^Me manda o valor certinho que aparece no app, com os centavos, tipo 612,40\./
  semearNova()
  await confirmar()
  await fala('beleza')
  assert.match(await fala('nubank uns 600'), PEDE)
  assert.equal(carteira('Nubank'), undefined, 'anotou antes do valor certinho')
  assert.match(await fala('612,40'), /^Anotei R\$ 612,40 no Nubank\./)
  assert.equal(saldoDe(carteira('Nubank')!.id), 612.4)
  assert.equal(estado()?.aprox, undefined)
  semear()
  semearNova()
  await confirmar()
  await fala('beleza')
  assert.match(await fala('mais ou menos 300'), PEDE)
  assert.match(await fala('inter 318,90'), /^Anotei R\$ 318,90 no Inter\./)
  await pularAte('fim')
  await fala('/configurar')
  assert.match(await fala('saldo do inter uns 400'), PEDE)
  assert.match(await fala('402,10'), /^Pronto, o Inter agora está com R\$ 402,10\. Antes eu tinha R\$ 318,90 no Inter\.$/)
  // Valor redondo sem palavra de cabeça é aceito como está.
  await fala('/configurar')
  assert.match(await fala('saldo do inter 500'), /^Pronto, o Inter agora está com R\$ 500,00/)
})

await caso('RODADA IA 2: "recebo no nubank, tem uns 800 lá" é resposta do cadastro; "não" à profissão nunca vira ocupação', async () => {
  assert.equal(C.pareceLancamento('sou manicure, recebo no nubank, tem uns 800 lá'), false)
  assert.equal(C.pareceLancamento('recebi 800 no nubank'), true)
  assert.equal(C.pareceLancamento('pago 50 de luz'), true)
  assert.equal(C.lerOcupacao('não'), null)
  semearNova()
  await confirmar()
  ia.regrasConfig = [[/manicure/, { eh_resposta: true, ramo: 'beleza', ocupacao: 'manicure' }]]
  assert.match(await fala('sou manicure, recebo no nubank, tem uns 800 lá'), /^Me manda o valor certinho/)
  assert.match(await fala('812,35'), /Anotei R\$ 812,35 no Nubank/)
  semear()
  semearNova()
  await confirmar()
  const r = await fala('não')
  assert.doesNotMatch(r, /Boa, não/, r)
  assert.notEqual(perfil().ocupacao, 'não')
  assert.equal(estado()?.etapa, 'banco', r)
})


// ---------- Lote do roteiro (defeitos que gravam dado errado sem ninguém ver), 2026-12-12 ----------
const ateSaldo = async () => { semearNova(); await confirmar(); await fala('4'); return fala('nubank') }
await caso('ROTEIRO: "ok" e "beleza" sozinhos são reação: não ligam o DAS nem criam o Dinheiro; a pergunta volta', async () => {
  await ateCartao()
  await fala('não')
  assert.equal(await fala('sou'), 'Quer que eu te lembre do DAS (R$ 86,05) todo dia 20?')
  const r = await fala('ok')
  assert.ok(!E.tabelas.fixas.some((f) => f.user_id === NOVA && f.das), '"ok" ligou o DAS')
  assert.match(r, /lembre do DAS/, 'a pergunta do DAS volta')
  assert.match(await fala('sim'), /^Combinado, te lembro do DAS/)
  // No dinheiro em casa: "beleza" não cria a conta Dinheiro.
  semearNova(); await confirmar(); await fala('4'); await fala('inter'); await fala('150'); await fala('não')
  await fala('beleza')
  assert.ok(!carteira('Dinheiro'), '"beleza" criou a conta Dinheiro')
})
await caso('ROTEIRO: "não" com nome de conta nunca cria a conta ("caixinha não", "cartão não", "dinheiro em casa não")', async () => {
  semearNova(); await confirmar(); await fala('4'); await fala('inter'); await fala('150')
  const q1 = await fala('não')
  await fala(/caixinha|guardado/i.test(q1) ? 'caixinha não' : 'dinheiro em casa não')
  const q2 = await fala(/caixinha|guardado/i.test(q1) ? 'dinheiro em casa não' : 'caixinha não')
  assert.ok(!carteiras().some((c) => /caixinha|dinheiro/i.test(String(c.nome))), `criou conta: ${carteiras().map((c) => c.nome).join(', ')}`)
  assert.match(q2, /cartão de crédito/i)
  await fala('cartão não')
  assert.ok(!carteiras().some((c) => c.tipo === 'cartao'), 'criou cartão')
})
for (const [frase, valor] of [['tô negativa 150', -150], ['menos 200', -200], ['−80,50', -80.5], ['-30', -30]] as [string, number][]) {
  await caso(`ROTEIRO: saldo negativo fica negativo: "${frase}"`, async () => {
    await ateSaldo()
    const r = await fala(frase)
    assert.equal(saldoDe('banco'), valor, `devia gravar ${valor}; resposta: ${r.slice(0, 120)}`)
  })
}
for (const frase of ['a cliente me pagou 80', 'faturei 300 hoje', 'abasteci 50', 'ganhei 100 de gorjeta', 'fiz 200 hoje']) {
  await caso(`ROTEIRO: gasto ou entrada na pergunta do saldo não vira saldo: "${frase}"`, async () => {
    await ateSaldo()
    const r = await fala(frase)
    assert.doesNotMatch(r, /Deu um problema/, 'sem erro')
    assert.equal(saldoDe('banco'), 0, `virou saldo; resposta: ${r.slice(0, 120)}`)
    assert.equal(estado()?.etapa, 'saldo', 'a pergunta do saldo continua esperando')
  })
}

fim()
