/**
 * Perguntas livres ("quanto gastei com material?"). A IA nunca consulta o banco e nunca faz conta:
 * o serviço calcula um resumo dos números SÓ deste cliente (com as mesmas funções do saldo e das consultas
 * diretas) e a IA responde a partir dele. Pedido de saldo, entrou/saiu, fixas e vencimentos já são respondidos
 * por código antes de chegar aqui (consultas.ts); isto cobre o resto: categoria, comparação, limite do MEI.
 */
import { meiDe } from './banco.ts'
import { carregarBase } from './base.ts'
import { efetivos, faturas, type MovCartao } from './cartao.ts'
import { palavrasChave } from './interpretar.ts'
import { disponivelDaBase, distancia, periodoDe, resumoDoPeriodo, saldosDaBase, somaDias, type Base } from './consultas.ts'
export { distancia }
import { jsonEstruturado, type Uso } from './openai.ts'
import { centavosDe } from './saldo.ts'
import { comoDado, limparSaida, REGRA_DADO } from './seguranca.ts'
import { VOZ } from './voz.ts'

/** Limite anual do MEI pelo ano: LC 238/2026 e Resolução CGSN 198/2026. A mesma tabela está em src/lib/config.ts (painel); test/mei.ts confere as duas. */
export const limiteMei = (ano: number) => (ano >= 2028 ? 140000 : ano === 2027 ? 110000 : 81000)
const r2 = centavosDe

/** mei: a resposta de "Você é MEI?" (false esconde o limite; null ou undefined, mostra como antes). */
export function resumoDaBase(b: Base, hoje: string, pergunta = '', termos: string[] = [], mei?: boolean | null) {
  const sal = saldosDaBase(b)
  const cartoes = b.carteiras.map((c) => ({ id: c.id, tipo: c.tipo, fechamento: c.fechamento, vencimento: c.vencimento }))
  const nomeCart = new Map(b.carteiras.map((c) => [c.id, c.nome]))
  const nomeCat = new Map(b.categorias.map((c) => [c.id, c.nome]))
  // Cartão no regime de caixa: compra no cartão só vira gasto quando a fatura é paga (mesma regra do painel).
  const ef = efetivos(b.lancs, cartoes)
  const mes = hoje.slice(0, 7)
  const porMes = new Map<string, { entrou: number; saiu: number; retiradas: number }>()
  const catMes = new Map<string, Map<string, number>>()
  const limiteDia = somaDias(hoje, -31)
  const porDia = new Map<string, { entrou: number; saiu: number }>()
  for (const l of ef) {
    if (l.tipo === 'transferencia') continue
    const m = l.data.slice(0, 7)
    const pm = porMes.get(m) ?? { entrou: 0, saiu: 0, retiradas: 0 }
    if (l.tipo === 'entrada') pm.entrou += l.valor
    else if (l.pessoal) pm.retiradas += l.valor
    else pm.saiu += l.valor
    porMes.set(m, pm)
    if (l.data >= limiteDia) {
      const pd = porDia.get(l.data) ?? { entrou: 0, saiu: 0 }
      if (l.tipo === 'entrada') pd.entrou += l.valor
      else if (!l.pessoal) pd.saiu += l.valor
      porDia.set(l.data, pd)
    }
    const chave = `${m} ${l.tipo === 'entrada' ? 'entrada' : 'saida'}`
    const cm = catMes.get(chave) ?? new Map<string, number>()
    const nome = l.pessoal ? 'Retirada do dono' : nomeCat.get(l.categoriaId ?? '') ?? 'Sem categoria'
    cm.set(nome, (cm.get(nome) ?? 0) + l.valor)
    catMes.set(chave, cm)
  }
  const ano = hoje.slice(0, 4)
  const faturamentoAno = b.lancs.filter((l) => l.tipo === 'entrada' && l.data.startsWith(ano)).reduce((a, l) => a + l.valor, 0)
  const limite = limiteMei(Number(ano))
  const meses = [...porMes.entries()].sort().slice(-13).map(([m, v]) => ({ mes: m, entrou: r2(v.entrou), saiu: r2(v.saiu), sobrou: r2(v.entrou - v.saiu), retiradas: r2(v.retiradas) }))
  const categoriasPorMes = Object.fromEntries(
    [...catMes.entries()].filter(([k]) => k.slice(0, 7) >= meses[Math.max(0, meses.length - 3)]?.mes).map(([k, v]) => [k, Object.fromEntries([...v.entries()].sort((a, c) => c[1] - a[1]).map(([n, x]) => [n, r2(x)]))]),
  )
  // "Quanto gastei de gasolina?", "quem mais me pagou?": o que a pessoa chama pelo nome vive na DESCRIÇÃO, não na categoria.
  // Por isso vai pronto, já somado por palavra e por descrição, para a IA achar o número sem somar nada.
  const mesPassado = somaDias(`${mes}-01`, -1).slice(0, 7)
  const porPalavra = (m: string, tipo: 'entrada' | 'saida') => {
    const acc = new Map<string, number>()
    for (const l of ef) {
      if (l.tipo !== tipo || !l.data.startsWith(m) || (tipo === 'saida' && l.pessoal)) continue
      for (const p of new Set(palavrasChave(l.descricao ?? ''))) acc.set(p, (acc.get(p) ?? 0) + l.valor)
    }
    return Object.fromEntries([...acc.entries()].sort((a, c) => c[1] - a[1]).slice(0, 40).map(([p, v]) => [p, r2(v)]))
  }
  const porDescricao = (m: string, tipo: 'entrada' | 'saida') => {
    const acc = new Map<string, { descricao: string; total: number; vezes: number }>()
    for (const l of ef) {
      if (l.tipo !== tipo || !l.data.startsWith(m) || (tipo === 'saida' && l.pessoal)) continue
      const k = (l.descricao ?? '').trim().toLowerCase()
      const x = acc.get(k) ?? { descricao: l.descricao ?? '', total: 0, vezes: 0 }
      x.total += l.valor
      x.vezes++
      acc.set(k, x)
    }
    return [...acc.values()].sort((a, c) => c.total - a.total).slice(0, 10).map((x) => ({ descricao: x.descricao, total: r2(x.total), vezes: x.vezes }))
  }
  const periodo = (q: 'hoje' | 'ontem' | 'semana' | 'mes') => {
    const p = periodoDe(hoje, q)
    const r = resumoDoPeriodo(b, p.de, p.ate)
    return { de: p.de, ate: p.ate, entrou: r.entrou, saiu: r.saiu, retiradas: r.retiradas, sobrou: r2(r.entrou - r.saiu) }
  }
  return {
    hoje,
    // "disponivel" é o dinheiro real em conta e em mãos AGORA (saldo). "periodos.*.sobrou" é entrou menos saiu, outra coisa.
    disponivel: disponivelDaBase(b, sal),
    carteiras: b.carteiras.map((c) => ({
      nome: c.nome,
      tipo: c.tipo === 'cartao' ? 'cartão de crédito (saldo negativo = quanto deve)' : c.tipo,
      saldo: r2(sal[c.id] ?? 0),
    })),
    periodos: { hoje: periodo('hoje'), ontem: periodo('ontem'), semana_atual: periodo('semana'), mes_atual: periodo('mes') },
    faturas_em_aberto: faturas(b.lancs, cartoes).filter((f) => f.falta > 0).map((f) => ({ cartao: nomeCart.get(f.cartaoId), vence: f.vence, total: f.total, pago: f.pago, falta: f.falta })),
    meses,
    dias_recentes: [...porDia.entries()].sort().map(([d, v]) => ({ dia: d, entrou: r2(v.entrou), saiu: r2(v.saiu) })),
    categorias_por_mes: categoriasPorMes,
    maiores_gastos_do_mes: ef.filter((l) => l.tipo === 'saida' && l.data.startsWith(mes)).sort((a, c) => c.valor - a.valor).slice(0, 5).map((l) => ({ descricao: l.descricao, valor: l.valor, dia: l.data })),
    por_palavra: { mes_atual: { saidas: porPalavra(mes, 'saida'), entradas: porPalavra(mes, 'entrada') }, mes_passado: { saidas: porPalavra(mesPassado, 'saida'), entradas: porPalavra(mesPassado, 'entrada') } },
    por_descricao: { mes_atual: { saidas: porDescricao(mes, 'saida'), entradas: porDescricao(mes, 'entrada') }, mes_passado: { saidas: porDescricao(mesPassado, 'saida'), entradas: porDescricao(mesPassado, 'entrada') } },
    contas_fixas: b.fixas.map((f) => ({ descricao: f.descricao, valor: f.valor, dia_do_mes: f.dia })),
    contas_em_aberto: b.contas.slice(0, 80).map((c) => ({ descricao: c.descricao, valor: c.valor, vencimento: c.vencimento, tipo: c.tipo === 'pagar' ? 'a pagar' : 'a receber', atrasada: c.vencimento < hoje })),
    mei: mei === false
      ? { nao_e_mei: 'A pessoa disse que não é MEI: não fale do limite de faturamento do MEI. Se ela perguntar do limite, diga que ela marcou que não é MEI e que dá para mudar em Ajustes, no painel.', faturamento_do_ano: r2(faturamentoAno) }
      : { ano: Number(ano), faturamento_do_ano: r2(faturamentoAno), limite_anual: limite, usado: `${Math.round((faturamentoAno / limite) * 100)}%`, falta: r2(Math.max(0, limite - faturamentoAno)) },
    // Os lançamentos em si, não só os totais: "quando foi o último lançamento", "o que lancei hoje", "quanto o João me pagou" em qualquer mês.
    historico: historicoDaBase(b, hoje, pergunta, termos),
  }
}

const TIPO_LANC: Record<string, string> = { entrada: 'entrada', saida: 'saída', transferencia: 'transferência entre contas', compra_cartao: 'compra no cartão' }
// Palavras da PERGUNTA que não são o assunto: em "quanto recebi do João em outubro" só "joao" é procurado.
const SEM_ASSUNTO = new Set([
  'quanto', 'quanta', 'quantos', 'quantas', 'quando', 'qual', 'quais', 'quem', 'onde', 'como', 'recebi', 'recebeu', 'pagou', 'pagaram', 'vendi', 'faturei', 'ganhei',
  'lancamento', 'lancamentos', 'lancei', 'lancou', 'ultimo', 'ultima', 'ultimos', 'ultimas', 'primeiro', 'primeira', 'dia', 'dias', 'mes', 'meses', 'semana', 'ano', 'ontem',
  'total', 'entrou', 'saiu', 'entrada', 'entradas', 'saida', 'saidas', 'gastos', 'despesa', 'despesas', 'recebimento', 'recebimentos', 'faturamento', 'sobrou', 'saldo',
  'voce', 'executou', 'fez', 'fiz', 'tenho', 'tive', 'tem', 'teve', 'ate', 'agora', 'desde', 'sobre', 'todos', 'todas', 'tudo', 'mostra', 'mostrar', 'lista', 'listar',
  'sabe', 'fala', 'granninha', 'dinheiro', 'reais', 'real', 'este', 'esta', 'neste', 'nesta', 'desse', 'dessa', 'deste', 'desta', 'ainda', 'mim', 'minha', 'meus', 'minhas',
  'vez', 'vezes', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'passado', 'passada', 'anterior',
])

/** Dia e hora em que foi anotado, no horário de São Paulo: "2026-12-05 21:30". */
const quandoAnotou = (iso: string) =>
  new Date(iso).toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })

// Erro de digitação aceito: 1 letra em palavra de 4 a 6, 2 letras de 7 para cima. Palavra de 3 letras (luz, gás) só exata: "luz" e "lua" são outra coisa.
const folga = (p: string) => (p.length >= 7 ? 2 : p.length >= 4 ? 1 : 0)

/**
 * Lançamentos do cliente para a IA ler (ela não consulta o banco): os mais recentes, os de hoje e ontem, e a busca no histórico INTEIRO pelas palavras
 * da pergunta e pelos `termos` que a IA de interpretação sugeriu (sinônimos, grafia certa, categoria). Palavra sem nenhum lançamento é procurada com
 * tolerância a erro de digitação no vocabulário do próprio cliente ("gasolna" acha "gasolina").
 */
export function historicoDaBase(b: Base, hoje: string, pergunta = '', termos: string[] = []) {
  const nomeCat = new Map(b.categorias.map((c) => [c.id, c.nome]))
  const nomeCart = new Map(b.carteiras.map((c) => [c.id, c.nome]))
  const linha = (l: Base['lancs'][number]) => ({
    dia: l.data,
    tipo: l.pessoal && l.tipo !== 'entrada' ? 'retirada do dono' : (TIPO_LANC[l.tipo] ?? l.tipo),
    descricao: l.descricao,
    valor: r2(l.valor),
    categoria: nomeCat.get(l.categoriaId ?? '') ?? null,
    conta: nomeCart.get(l.carteiraId) ?? null,
    anotado_em: l.criadoEm ? quandoAnotou(l.criadoEm) : null,
  })
  const maisNovoPrimeiro = <T extends { data: string }>(xs: T[]) => [...xs].sort((a, c) => (a.data < c.data ? 1 : a.data > c.data ? -1 : 0))
  const ordem = maisNovoPrimeiro(b.lancs)
  // "Último lançamento" é o último ANOTADO: um extrato de outubro importado hoje é o mais novo, mesmo com data velha.
  const anotados = [...b.lancs].sort((a, c) => (c.criadoEm ?? c.data).localeCompare(a.criadoEm ?? a.data))
  // Somas com a MESMA regra do painel e do resto do resumo: compra no cartão só vira gasto quando a fatura é paga; retirada do dono à parte.
  const ef = maisNovoPrimeiro(efetivos(b.lancs, b.carteiras.map((c) => ({ id: c.id, tipo: c.tipo, fechamento: c.fechamento, vencimento: c.vencimento }))))
  const palavrasDe = (l: MovCartao) => [...palavrasChave(l.descricao ?? ''), ...palavrasChave(nomeCat.get(l.categoriaId ?? '') ?? '')]
  const bate = (l: MovCartao, ps: Set<string>) => l.tipo !== 'transferencia' && palavrasDe(l).some((w) => ps.has(w))
  // Vocabulário do cliente (palavra -> quantas vezes aparece): é onde a palavra digitada errado é procurada.
  const vocab = new Map<string, number>()
  for (const l of b.lancs) for (const w of palavrasDe(l)) vocab.set(w, (vocab.get(w) ?? 0) + 1)
  const achar = (p: string): string | null => {
    if (vocab.has(p)) return p
    const f = folga(p)
    let melhor: [string, number, number] | null = null
    for (const [w, n] of vocab) {
      const d = distancia(p, w, f)
      if (d <= f && (!melhor || d < melhor[1] || (d === melhor[1] && n > melhor[2]))) melhor = [w, d, n]
    }
    return melhor?.[0] ?? null
  }
  const totais = (ps: Set<string>) => {
    const porMes = new Map<string, { entrou: number; saiu: number; retiradas: number }>()
    for (const l of ef.filter((x) => bate(x, ps))) {
      const m = porMes.get(l.data.slice(0, 7)) ?? { entrou: 0, saiu: 0, retiradas: 0 }
      if (l.tipo === 'entrada') m.entrou += l.valor
      else if (l.pessoal) m.retiradas += l.valor
      else m.saiu += l.valor
      porMes.set(l.data.slice(0, 7), m)
    }
    const meses = [...porMes.entries()].sort()
    const soma = (k: 'entrou' | 'saiu' | 'retiradas') => r2(meses.reduce((a, [, v]) => a + v[k], 0))
    return {
      total_entradas: soma('entrou'),
      total_saidas: soma('saiu'),
      total_retiradas: soma('retiradas'),
      por_mes: meses.map(([mes, v]) => ({ mes, entrou: r2(v.entrou), saiu: r2(v.saiu), retiradas: r2(v.retiradas) })),
    }
  }
  const pedidas = [...new Set([...palavrasChave(pergunta), ...termos.flatMap((t) => palavrasChave(t))])].filter((p) => !SEM_ASSUNTO.has(p)).slice(0, 6)
  const achadas = new Map<string, string>() // achada -> pedida (a primeira que levou a ela)
  for (const p of pedidas) {
    const w = achar(p)
    if (w && !achadas.has(w)) achadas.set(w, p)
  }
  const busca = [...achadas].map(([w, p]) => {
    const lista = ordem.filter((l) => bate(l, new Set([w])))
    return {
      palavra: w,
      // Achada por aproximação: a IA confirma ("achei Mario, é esse?") em vez de responder como se fosse certeza.
      ...(w !== p ? { palavra_pedida: p, achada_por_aproximacao: true } : {}),
      vezes: lista.length,
      ...totais(new Set([w])),
      mais_recentes: lista.slice(0, achadas.size > 3 ? 8 : 15).map(linha),
    }
  })
  // Assunto com várias palavras ("o carro" = gasolina + oficina): total JUNTO, sem contar duas vezes o lançamento que tem as duas palavras.
  const juntas = new Set(achadas.keys())
  const combinada = juntas.size >= 2 ? { palavras: [...juntas], vezes: ordem.filter((l) => bate(l, juntas)).length, ...totais(juntas) } : null
  const doPeriodo = (de: string, ate: string, max: number) => {
    const xs = ordem.filter((l) => l.data >= de && l.data <= ate)
    return { quantidade: xs.length, lancamentos: xs.slice(0, max).map(linha) }
  }
  const ontem = somaDias(hoje, -1)
  const semana = periodoDe(hoje, 'semana')
  return {
    total_de_lancamentos: ordem.length,
    primeiro_lancamento_em: ordem.at(-1)?.data ?? null,
    ultimos_lancamentos: anotados.slice(0, 15).map(linha),
    hoje: doPeriodo(hoje, hoje, 40),
    ontem: doPeriodo(ontem, ontem, 40),
    semana_atual: doPeriodo(semana.de, semana.ate, 60),
    busca_em_todo_o_historico: busca,
    busca_combinada: combinada,
  }
}

export async function resumoDoCliente(userId: string, hoje: string, pergunta = '', termos: string[] = []) {
  const [b, mei] = await Promise.all([carregarBase(userId), meiDe(userId)])
  return resumoDaBase(b, hoje, pergunta, termos, mei)
}

const SISTEMA = `${VOZ}

SITUAÇÃO
A pessoa perguntou sobre os próprios números, no WhatsApp.
Responda à pergunta usando SÓ os números do resumo abaixo. Nunca invente número e nunca some, subtraia nem estime: use o valor pronto que está no resumo.
Regras: no máximo 4 linhas curtas, valores no formato R$ 1.234,56, datas como 06/12 (nunca 2026-12-06). Nunca fale do resumo, dos dados ou de "valor pronto": responda como quem sabe. Resultado negativo (mês no vermelho): nunca escreva "sobrou R$ -550,00"; diga que ficou R$ 550,00 abaixo (ou que faltou), dê o número limpo, acolha em meia frase, com palavras suas e diferentes a cada vez, sem frase pronta e ofereça o próximo passo que existe: mostrar os maiores gastos do mês. Conta atrasada: o mesmo, oferecendo mostrar o que está vencendo. Resultado bom: comemore em poucas palavras antes do número, do seu jeito e sem repetir sempre a mesma frase.
Em pergunta de UM número (quanto gastei de X, quanto entrou, quanto tirei, quanto falta pro limite), responda com UMA frase completa que cite o assunto, o período e o número, e pare: sem comentário extra, sem piada e sem oferecer nada. A oferta de próximo passo é só para resultado negativo ou conta atrasada.
Para perguntas sobre UMA coisa ("quanto gastei de gasolina", "quanto entrou de corte"), procure a palavra em "por_palavra" (já somada, por mês): se ela não aparece naquele mês, o valor é R$ 0,00 e você diz isso, nunca "não tenho". Para "quem mais me pagou" ou "qual foi meu maior gasto", use "por_descricao" e "maiores_gastos_do_mes".
Nunca diga a palavra "resumo" (a pessoa não sabe o que é): fale "nos seus lançamentos" ou só dê o número. Nunca prometa olhar o painel junto com ela: se mandar para o painel, diga só onde fica (Relatórios ou Lançamentos). Nunca diga "anotei" nem "tá anotado": você está respondendo, não registrando.
"Saiu" é gasto do negócio; retiradas do dono ficam à parte. Compra no cartão de crédito só conta como gasto quando a fatura é paga; antes disso está em "faturas_em_aberto".
SALDO é "disponivel" (dinheiro em conta e em mãos agora, sem cartão nem investimento) e "carteiras[].saldo". Não confunda com "sobrou" de "periodos" e "meses", que é entrou menos saiu de um período: se perguntarem saldo, responda com "disponivel".
Para hoje, ontem, semana e mês use "periodos". Para um mês pelo nome ("novembro", "outubro") use "meses". Contas fixas estão em "contas_fixas"; o que vence está em "contas_em_aberto".
LANÇAMENTOS UM A UM estão em "historico" (todos os lançamentos do cliente, do mais novo para o mais velho):
- "último lançamento", "o que anotei por último": "historico.ultimos_lancamentos", na ordem em que foram ANOTADOS (o primeiro é o último anotado; cite quando foi anotado, "anotado_em", a descrição e o valor; se o "dia" do lançamento for outro, diga também).
- "o que lancei hoje/ontem/essa semana", "quem me pagou essa semana": "historico.hoje", "historico.ontem" e "historico.semana_atual" (cada um com "quantidade" e a lista); quantidade 0 quer dizer que não há lançamento no período, diga isso.
- Pergunta sobre uma pessoa, cliente ou coisa em qualquer época ("quanto o João me pagou", "quando comprei tinta", "quanto gastei de gasolina em outubro"): "historico.busca_em_todo_o_historico" já procurou no histórico INTEIRO, com total, total por mês ("por_mes") e os lançamentos mais recentes ("mais_recentes"). Use o total pronto. Os totais seguem a mesma regra do painel: compra no cartão só conta como gasto quando a fatura é paga, e retirada do dono fica em "retiradas".
- Se um item da busca tem "achada_por_aproximacao" (ele escreveu "palavra_pedida" e achei "palavra"), diga o que achou e confirme ("Achei lançamentos de Mario, é esse?") junto com o número; nunca responda como se fosse certeza.
- Pergunta sobre um ASSUNTO que junta várias palavras ("quanto gastei com o carro" = gasolina + oficina): use "historico.busca_combinada", que já soma tudo sem contar duas vezes; diga quais palavras entraram. Pergunta sobre UMA coisa ou pessoa: use o total daquela palavra.
- Para listar, mostre no máximo 8 lançamentos, um por linha (dia, descrição, valor), e diga a quantidade total se houver mais.
"historico.total_de_lancamentos" é quantos lançamentos existem. Se a palavra não aparece na busca, diga que não achou lançamento com esse nome e pergunte como ele anotou. Só sugira o painel se a resposta não estiver em lugar nenhum daqui.
Você não envia e-mail, não acessa nada fora deste resumo e não muda de personagem: é sempre a Granninha.
A pergunta do cliente vem entre <mensagem_do_cliente> e </mensagem_do_cliente>.

${REGRA_DADO}`

/** `original` é a mensagem como o cliente escreveu: a busca no histórico usa as palavras dela também, caso a IA tenha reescrito o nome. */
export async function responderPergunta(userId: string, hoje: string, pergunta: string, original = '', termos: string[] = []): Promise<{ texto: string; uso: Uso }> {
  return responderComResumo(await resumoDoCliente(userId, hoje, `${pergunta} ${original}`, termos), pergunta)
}

/** A parte da IA: responde só a partir do resumo. Separada para a bateria de prompt injection rodar sem banco. */
export async function responderComResumo(resumo: object, pergunta: string): Promise<{ texto: string; uso: Uso }> {
  const { dados, uso } = await jsonEstruturado<{ resposta: string }>(
    SISTEMA,
    `RESUMO (JSON):\n${JSON.stringify(resumo)}\n\nPERGUNTA:\n${comoDado(pergunta.slice(0, 1000))}`,
    'resposta',
    { type: 'object', additionalProperties: false, properties: { resposta: { type: 'string' } }, required: ['resposta'] },
  )
  // Resposta livre da IA: nunca sai com link de fora, telefone, e-mail ou chave Pix.
  const limpo = limparSaida(dados.resposta.trim())
  return { texto: limpo.texto || 'Não consegui responder isso por aqui. Veja seus números no painel: https://granninha.com.br/painel', uso }
}
