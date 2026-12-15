/**
 * O que a configuração pela conversa (config-whats.ts) lê e grava no banco, e como ela entra no fluxo das mensagens (granninha.ts).
 *
 * ATENÇÃO: usa a service_role, que ignora as regras de acesso. Toda consulta filtra pelo id do cliente.
 *
 * Compatível nos dois sentidos com a migration `configwhats`: sem as colunas `onboarding_via` e `config_whats`, nada disto roda (a conta segue o
 * caminho de sempre) e o servidor não para. A chave ONBOARDING_WHATS (off por padrão) desliga tudo de uma vez.
 */
import { centavosDe, saldosDas } from './saldo.ts'
import { randomUUID } from 'node:crypto'
import { falhou, marcarMei, sb, todas } from './banco.ts'
import {
  abandonou, bancoConhecido, boasVindas, ehRegime, categoriasPadrao, comValorExato, DAS, ehAdiar, ehAproximado, ehEspecie, ehZerado, negacoes, ehNao, ehPronto, ehPular, ehReacao,
  ehSim, fechamentoDe, lerBanco, lerCartao, lerOcupacao, lerRamo, lerReserva, lerValor,
  MATERIAL_POR_RAMO, MAX_BANCOS, RAMOS, MAX_CARTOES, MAX_VOLTAS, MAIS_FIXA, naConta, nomeDoBanco, norm, pareceDuvida, pareceLancamento, pergunta, sugerirBanco, TEXTO_FIM, valorNaFrase,
  type Bloco, type Etapa, type EstadoConfig,
} from './config-whats.ts'
import { entenderResposta, type Entendido } from './config-entender.ts'
import { quantosBancos } from './cruzar.ts'
import type { Uso } from './openai.ts'
import { somaMeses, vencimentoNoMes } from './datas.ts'
import { despedidaDe } from './despedida.ts'

export const ligado = () => (process.env.ONBOARDING_WHATS ?? 'off').trim().toLowerCase() === 'on'

const id = (p: string) => `${p}-w${randomUUID().replace(/-/g, '').slice(0, 14)}`
const agoraIso = () => new Date().toISOString()

/* ---------------- coluna ainda não existe (migration não rodou) ---------------- */

let semColunaDesde = 0
const semColuna = () => semColunaDesde > 0 && Date.now() - semColunaDesde < 10 * 60_000
/** Para os testes: esquece que a coluna faltou (em produção a lembrança dura 10 minutos, para não consultar a cada mensagem sem a migration). */
export const esquecerColunaFaltando = () => {
  semColunaDesde = 0
}
const colunaFaltando = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42703' || e.code === 'PGRST204' || /config_whats|onboarding_via/.test(e.message ?? ''))

/** A conta veio pelo cadastro novo? (`perfis.onboarding_via = 'whats'`). Sem a coluna ou com a chave desligada: não. */
export async function veioPeloWhats(userId: string): Promise<boolean> {
  if (!ligado() || semColuna()) return false
  const { data, error } = await sb.from('perfis').select('onboarding_via, onboarding_feito, config_whats').eq('id', userId).maybeSingle()
  if (colunaFaltando(error)) {
    semColunaDesde = Date.now()
    return false
  }
  if (error) {
    console.error('[config] não li onboarding_via:', error.message)
    return false
  }
  // Conta já configurada (ou com a configuração começada) que confirma o número de novo, ex.: trocou o número no painel: não recomeça o
  // questionário do zero. Quem parou no meio retoma com /configurar.
  const p = data as { onboarding_via?: string | null; onboarding_feito?: boolean | null; config_whats?: unknown } | null
  return p?.onboarding_via === 'whats' && !p.onboarding_feito && !p.config_whats
}

/** A configuração em andamento desta conta, ou null (não começou, terminou, chave desligada, sem coluna). Abandonada há 7 dias: encerra. */
export async function configAtiva(userId: string): Promise<EstadoConfig | null> {
  if (!ligado() || semColuna()) return null
  const { data, error } = await sb.from('perfis').select('config_whats').eq('id', userId).maybeSingle()
  if (colunaFaltando(error)) {
    semColunaDesde = Date.now()
    return null
  }
  if (error) {
    console.error('[config] não li config_whats:', error.message)
    return null
  }
  const e = (data as { config_whats?: EstadoConfig | null } | null)?.config_whats
  if (!e || typeof e !== 'object' || !e.etapa || e.etapa === 'fim') return null
  if (abandonou(e, Date.now())) {
    await gravar(userId, { ...e, etapa: 'fim', em: agoraIso() })
    return null
  }
  return e
}

async function gravar(userId: string, e: EstadoConfig) {
  const r = await sb.from('perfis').update({ config_whats: e }).eq('id', userId)
  falhou(r.error, 'gravar configuração')
}

/* ---------------- começo: depois de confirmar o número ---------------- */

/**
 * As linhas das categorias padrão, iguais às que o painel grava (`paraCategoria` em src/lib/remoto.ts): TODA linha com `natureza` e `pessoal`.
 * Num insert em lote o PostgREST usa a união das colunas e põe NULL onde a linha não tem a chave; sem isto, `pessoal` (not null) ia nulo em todas
 * menos "Retirada do dono" e a configuração pela conversa não começava (achado pelo simulador em 2026-11-28).
 */
export const linhasCategoriasPadrao = (userId: string, ramo = 'outro') =>
  categoriasPadrao(ramo).map((c) => ({ user_id: userId, id: c.id, nome: c.nome, tipo: c.tipo, cor: c.cor, natureza: (c as { natureza?: string }).natureza ?? null, pessoal: !!(c as { pessoal?: boolean }).pessoal }))

/** A conta de banco principal que o painel cria no cadastro (`salvarMinimo` em src/pages/Onboarding.tsx). */
export const linhaContaPadrao = (userId: string) => ({ user_id: userId, id: 'banco', nome: 'Conta do banco', tipo: 'banco', saldo_inicial: 0, padrao: true })

/**
 * Garante o mínimo para a conta funcionar (uma conta de banco principal e as categorias), caso o site não tenha gravado, e começa a conversa.
 * Devolve a mensagem de boas-vindas com a primeira pergunta.
 */
export async function iniciar(userId: string, nome: string): Promise<string> {
  const cs = await sb.from('carteiras').select('id').eq('user_id', userId).limit(1)
  falhou(cs.error, 'config: carteiras')
  if (!cs.data?.length) {
    const r = await sb.from('carteiras').insert(linhaContaPadrao(userId))
    falhou(r.error, 'config: conta padrão')
  }
  const cat = await sb.from('categorias').select('id').eq('user_id', userId).limit(1)
  falhou(cat.error, 'config: categorias')
  if (!cat.data?.length) {
    const r = await sb.from('categorias').insert(linhasCategoriasPadrao(userId))
    falhou(r.error, 'config: categorias padrão')
  }
  const agora = agoraIso()
  await gravar(userId, { etapa: 'ramo', em: agora, inicio: agora, voltas: 0, bancos: 0, cartoes: 0, saldoFixado: {} })
  return boasVindas(nome)
}

/* ---------------- respostas ---------------- */

export interface RespostaConfig {
  /** A mensagem foi resposta da configuração (nada mais a fazer com ela). */
  tratou: boolean
  resposta: string
  /** Consumo da IA da configuração, quando ela foi chamada (entra no custo da mensagem, tratada ou não). */
  uso?: Uso | null
  /** Não tratou, mas juntou pedaços ("aluguel" // "1000" // "dia 18"): o fluxo normal lê este texto no lugar da mensagem. */
  textoJunto?: string
}
const NAO_TRATOU: RespostaConfig = { tratou: false, resposta: '' }
const naoTratou = (uso: Uso | null | undefined): RespostaConfig => ({ tratou: false, resposta: '', uso: uso ?? null })

async function bancosDe(userId: string) {
  const r = await sb.from('carteiras').select('id,nome,tipo,padrao').eq('user_id', userId)
  falhou(r.error, 'config: contas')
  return (r.data ?? []) as { id: string; nome: string; tipo: string; padrao: boolean }[]
}

type TipoCarteira = 'banco' | 'dinheiro' | 'investimento'

/** Põe o nome do banco: renomeia a "Conta do banco" que nasceu no cadastro; se ela já tem nome, cria outra conta. Devolve id e nome. */
async function porBanco(userId: string, nome: string, tipo: TipoCarteira): Promise<{ id: string; nome: string }> {
  const cs = await bancosDe(userId)
  const iguais = cs.find((c) => c.tipo === tipo && c.nome.trim().toLowerCase() === nome.trim().toLowerCase())
  if (iguais) return iguais
  const generica = tipo === 'banco' ? cs.find((c) => c.tipo === 'banco' && c.nome === 'Conta do banco') : undefined
  if (generica) {
    falhou((await sb.from('carteiras').update({ nome }).eq('user_id', userId).eq('id', generica.id)).error, 'config: nome do banco')
    return { id: generica.id, nome }
  }
  // Dinheiro guardado (caixinha, poupança) nunca é a conta principal: o dia a dia sai do banco ou da espécie.
  const novo = { user_id: userId, id: id(tipo === 'banco' ? 'b' : tipo === 'dinheiro' ? 'd' : 'r'), nome, tipo, saldo_inicial: 0, padrao: tipo !== 'investimento' && !cs.some((c) => c.padrao) }
  falhou((await sb.from('carteiras').insert(novo)).error, 'config: conta nova')
  return { id: novo.id, nome }
}

/** Põe o saldo de hoje numa conta, se ela ainda não tem lançamento. Devolve se pôs. */
/** "Tenho 1000" é o saldo de HOJE: o inicial desconta o que já foi lançado na conta. Antes, com um lançamento feito no meio da configuração,
 * o saldo dito era descartado ("já tem lançamento, não mexi") e a conta ficava negativa (provocação do cadastro, 2026-12-09). */
/** Põe o saldo de HOJE da conta (o mesmo cálculo do "quanto tenho": saldo inicial + todos os lançamentos). Devolve o saldo de antes. */
async function porSaldo(userId: string, carteira: string, valor: number): Promise<number> {
  const [efeito, c] = await Promise.all([efeitoNaConta(userId, carteira), sb.from('carteiras').select('saldo_inicial').eq('user_id', userId).eq('id', carteira).maybeSingle()])
  falhou(c.error, 'config: lançamentos da conta')
  falhou((await sb.from('carteiras').update({ saldo_inicial: centavosDe(valor - efeito) }).eq('user_id', userId).eq('id', carteira)).error, 'config: saldo')
  return centavosDe(Number((c.data as { saldo_inicial?: number } | null)?.saldo_inicial ?? 0) + efeito)
}

const real = (n: number) => (n < 0 ? '-' : '') + 'R$ ' + Math.abs(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const maiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Avança para a etapa seguinte, grava, e devolve a pergunta dela (ou a mensagem final). */
async function irPara(userId: string, e: EstadoConfig, etapa: Etapa, extra: Partial<EstadoConfig> = {}, nomeConta?: string): Promise<string> {
  const novo: EstadoConfig = { ...e, ...extra, etapa, em: agoraIso(), voltas: 0 }
  // Saindo do bloco de bancos com 2 contas ou mais: pergunta qual é a principal (pedido do Arthur, 2026-12-09: é onde cai o pix, o débito e o
  // comprovante sem banco). Com uma só, ela já é a principal.
  const doBlocoDeBancos = e.etapa === 'banco' || e.etapa === 'mais_banco' || e.etapa === 'banco_confirma' || (e.etapa === 'saldo' && (e.grupo ?? 'banco') === 'banco')
  // Saiu do bloco de bancos no cadastro: avisa uma vez do /editar, que só vale até o cadastro acabar (pedido do Arthur, 2026-12-10).
  const dica = etapa === 'reserva' && doBlocoDeBancos && !e.editando && !e.avulso ? DICA_EDITAR : ''
  if (etapa === 'reserva' && doBlocoDeBancos && (await bancosDe(userId)).filter(ehBanco).length >= 2) return juntar(dica, await irPara(userId, novo, 'principal'))
  // Já tem dinheiro em casa (dito antes, junto com o banco): a pergunta dele não vem. Caixinhas: no máximo 3.
  if (etapa === 'especie' || etapa === 'reserva') {
    const cs = await bancosDe(userId)
    if (etapa === 'especie' && cs.some((c) => c.tipo === 'dinheiro')) return irPara(userId, novo, 'cartao')
    // Várias caixinhas do Nubank são comuns (pedido do Arthur, 2026-12-10): antes o teto era 3.
    if (etapa === 'reserva' && cs.filter((c) => c.tipo === 'investimento').length >= 8) return irPara(userId, novo, 'especie')
  }
  // CONFIGURAR avulso: terminou o bloco escolhido, encerra sem passar pelo resto.
  if (novo.avulso && (etapa === 'fim' || blocoDe(novo) !== novo.avulso)) {
    await gravar(userId, { ...novo, etapa: novo.editando ?? 'fim', editando: undefined, avulso: undefined })
    return novo.editando ? 'Feito!' : 'Feito! Se aparecer mais alguma coisa nova, é só mandar /configurar.'
  }
  if (etapa === 'fim') {
    await gravar(userId, novo)
    falhou((await sb.from('perfis').update({ onboarding_feito: true, onboarding_passo: 7 }).eq('id', userId)).error, 'config: concluir')
    // A genérica "Conta do banco" (pulou o banco) não ganha a frase: não diz nada a quem não disse o banco.
    const principal = (await bancosDe(userId)).find((c) => c.padrao && ehDoDiaADia(c) && c.nome !== 'Conta do banco')
    return principal ? juntar(TEXTO_FIM, `${SOBRE_PRINCIPAL(principal.nome)} ${maiuscula(artigo(principal.nome))} é a sua conta principal; pra trocar, manda /configurar.`) : TEXTO_FIM
  }
  await gravar(userId, novo)
  return juntar(dica, await perguntaViva(userId, novo, nomeConta))
}

/** A pergunta da etapa, olhando o que já existe: quem já disse uma caixinha ouve "Além da Caixinha Nubank, tem outra?", não a pergunta crua de novo. */
export async function perguntaViva(userId: string, e: EstadoConfig, nomeConta?: string): Promise<string> {
  if (e.etapa === 'principal') return `Qual delas é a sua conta principal: ${emLista((await bancosDe(userId)).filter(ehBanco)).replace(/ e ([^,]+)$/, ' ou $1')}? É nela que eu anoto pix, débito e comprovante quando você não disser o banco.`
  if (e.etapa === 'novo' && e.ajuste) {
    const cs = (await bancosDe(userId)).filter((c) => c.tipo !== 'cartao')
    if (e.ajuste === 'principal') return `Qual conta vira a principal? Você tem: ${emLista(cs.filter((c) => c.tipo === 'banco' || c.tipo === 'dinheiro'))}.`
    const c = cs.find((x) => x.id === e.carteira)
    return c ? `Quanto tem ${naConta(c.nome)} hoje? O valor certinho do app, tipo 1.234,56.` : `De qual conta é o saldo? Você tem: ${emLista(cs)}.`
  }
  // Já anotou um cartão: repetir "Usa cartão de crédito?" soa como se tivesse esquecido (provocação, 2026-12-09).
  if (e.etapa === 'cartao' && e.cartoes) return 'Tem outro cartão? Se tem, me diz o banco e o dia que vence a fatura.'
  if (e.etapa === 'reserva') {
    const rs = (await bancosDe(userId)).filter((c) => c.tipo === 'investimento')
    if (rs.length) return `Além ${rs.length === 1 ? naConta(rs[0].nome).replace(/^na /, 'da ').replace(/^no /, 'do ') : 'dessas'}, tem outra caixinha, poupança ou investimento?`
  }
  return pergunta(e, nomeConta)
}

type ContaSimples = { id: string; nome: string; tipo: string; padrao: boolean }
/** Conta que pode ser a principal: banco ou dinheiro (cartão e caixinha nunca recebem o lançamento sem conta dita). */
const ehDoDiaADia = (c: ContaSimples) => c.tipo === 'banco' || c.tipo === 'dinheiro'
/** No cadastro a pergunta é só entre bancos: pix e débito nunca saem do dinheiro vivo. */
const ehBanco = (c: ContaSimples) => c.tipo === 'banco'
async function porPrincipal(userId: string, id: string): Promise<void> {
  falhou((await sb.from('carteiras').update({ padrao: false }).eq('user_id', userId).neq('id', id)).error, 'config: tirar principal')
  falhou((await sb.from('carteiras').update({ padrao: true }).eq('user_id', userId).eq('id', id)).error, 'config: pôr principal')
}
const SOBRE_PRINCIPAL = (nome: string) => `Pix, débito ou comprovante sem dizer o banco eu anoto ${naConta(nome)}.`
const emLista = (cs: ContaSimples[]) => cs.map((c) => c.nome).join(', ').replace(/, ([^,]*)$/, ' e $1')
/** "o Nubank", "a Caixinha Nubank", "o dinheiro". */
const artigo = (nome: string) => (/^dinheiro$/i.test(nome.trim()) ? 'o dinheiro' : naConta(nome).slice(1))
const SEM_AJUSTE: Partial<EstadoConfig> = { ajuste: undefined, carteira: undefined, saldoDito: undefined, aprox: undefined }
const encerrar = (userId: string, e: EstadoConfig) => gravar(userId, { ...e, ...SEM_AJUSTE, etapa: e.editando ?? 'fim', editando: undefined, em: agoraIso(), avulso: undefined })

/** A conta que a pessoa citou, entre as que já existem ("o inter", "a caixinha", "dinheiro"). Nunca cria conta; ambígua ou desconhecida é null. */
function contaCitada(cs: ContaSimples[], texto: string): ContaSimples | null {
  const n = norm(texto)
  if (/\b(dinheiro|especie|em casa|dinheiro vivo)\b/.test(n)) {
    const d = cs.find((c) => c.tipo === 'dinheiro')
    if (d) return d
  }
  // "nubank" com Nubank e Caixinha Nubank: é o banco, a não ser que diga caixinha.
  const reserva = /\b(caixinha|poupanca|investimento|reserva|cofrinho|cdb|tesouro)\b/.test(n)
  const pool = cs.filter((c) => (reserva ? c.tipo === 'investimento' : c.tipo === 'banco' || c.tipo === 'dinheiro'))
  const banco = nomeDoBanco(texto)
  const achadas = banco ? pool.filter((c) => norm(c.nome).includes(norm(banco))) : pool.filter((c) => n.includes(norm(c.nome)))
  if (achadas.length === 1) return achadas[0]
  return !banco && reserva && pool.length === 1 ? pool[0] : null
}

/**
 * CONFIGURAR "acertar o saldo" e "trocar a conta principal" pelo WhatsApp (pedido do Arthur, 2026-12-09). Fica na etapa novo, com `ajuste`,
 * até ter a conta (e o valor). Apagar e renomear continuam no painel.
 */
async function ajustar(userId: string, e: EstadoConfig, t: string, seguindo = false): Promise<RespostaConfig> {
  if (pareceLancamento(t)) return NAO_TRATOU
  const todas = (await bancosDe(userId)).filter((c) => c.tipo !== 'cartao')
  const naoAchou = nomeDoBanco(t) ? 'Não achei essa conta aqui. ' : ''
  // Já perguntou e veio outra coisa ("bom dia"): vai para a conversa normal, e a pergunta volta no fim (no máximo 2 vezes, depois encerra).
  if (seguindo && !naoAchou && !contaCitada(todas, t) && (e.ajuste === 'principal' || (valorNaFrase(t) === null && !ehZerado(t)))) return NAO_TRATOU
  if (e.ajuste === 'principal') {
    // Cartão e caixinha não servem de principal: o lançamento sem conta dita nunca cai neles (granninha.ts e interpretar.ts filtram o tipo).
    const pool = todas.filter(ehDoDiaADia)
    const c = contaCitada(pool, t) ?? (pool.length === 1 ? pool[0] : null)
    if (!c) {
      const novo = { ...e, em: agoraIso() }
      await gravar(userId, novo)
      return { tratou: true, resposta: naoAchou + (await perguntaViva(userId, novo)) }
    }
    await encerrar(userId, e)
    if (c.padrao) return { tratou: true, resposta: `${maiuscula(artigo(c.nome))} já é a sua conta principal.${pool.length === 1 ? ' Se abriu outra conta, manda /configurar e me fala o banco.' : ''}` }
    await porPrincipal(userId, c.id)
    return { tratou: true, resposta: `Pronto, ${artigo(c.nome)} agora é a sua conta principal. ${SOBRE_PRINCIPAL(c.nome)}` }
  }
  // "c6" é banco, não valor: "saldo do c6 500" achava dois números.
  const v = ehZerado(t) ? 0 : valorNaFrase(t.replace(/\bc6\b/gi, ' ')) ?? e.saldoDito ?? null
  const c = contaCitada(todas, t) ?? todas.find((x) => x.id === e.carteira) ?? (todas.length === 1 ? todas[0] : null)
  if (!c || v === null) {
    const novo: EstadoConfig = { ...e, em: agoraIso(), carteira: c?.id, saldoDito: v ?? undefined }
    await gravar(userId, novo)
    return { tratou: true, resposta: (c ? '' : naoAchou) + (await perguntaViva(userId, novo)) }
  }
  const antes = await porSaldo(userId, c.id, v)
  await encerrar(userId, e)
  // O valor de antes vai junto: é o único caminho de volta (o DESFAZER não mexe no saldo da conta).
  return { tratou: true, resposta: `Pronto, ${artigo(c.nome)} agora está com ${real(v)}. Antes eu tinha ${real(antes)} ${naConta(c.nome)}.` }
}

/** "meu saldo na verdade é 3,80": correção de saldo dita fora do cadastro e do /configurar (conversa real, 2026-12-10: caía em "não sei te ajudar"). */
const SALDO_CERTO = /\bsaldo\b.*\b(na verdade|o certo|correto|certinho|errad\w*|corrig\w*|acert\w*)\b|\b(na verdade|o certo|correto|errad\w*|corrig\w*|acert\w*)\b.*\bsaldo\b/
export async function corrigirSaldoDito(userId: string, texto: string): Promise<string | null> {
  if (!ligado() || semColuna() || !SALDO_CERTO.test(norm(texto)) || (valorNaFrase(texto) === null && !ehZerado(texto))) return null
  const r = await ajustar(userId, { etapa: 'novo', ajuste: 'saldo', em: agoraIso(), voltas: 0 }, texto)
  return r.tratou ? r.resposta : null
}

const blocoDe = (e: EstadoConfig): Bloco | null =>
  e.etapa === 'saldo' ? (e.grupo ?? 'banco')
  : e.etapa === 'banco' || e.etapa === 'mais_banco' || e.etapa === 'banco_confirma' || e.etapa === 'principal' ? 'banco'
  : e.etapa === 'cartao_dia' ? 'cartao'
  : e.etapa === 'reserva' || e.etapa === 'especie' || e.etapa === 'cartao' || e.etapa === 'das' || e.etapa === 'fixas' ? e.etapa
  : null

/** Depois de anotar uma conta (e o saldo dela), a pergunta seguinte: mais banco, outra caixinha, ou o cartão depois do dinheiro em casa. */
const depoisDasContas = (grupo: EstadoConfig['grupo'], bancos: number): Etapa =>
  grupo === 'reserva' ? 'reserva' : grupo === 'especie' ? 'cartao' : bancos >= MAX_BANCOS ? 'reserva' : 'mais_banco'
const grupoDe = (e: EstadoConfig): 'banco' | 'reserva' | 'especie' =>
  e.etapa === 'reserva' || e.etapa === 'especie' ? e.etapa : e.etapa === 'saldo' ? (e.grupo ?? 'banco') : 'banco'

/** "dia 15", "vence", "fatura": é conta a pagar ou cartão, não saldo nem caixinha. */
const DIA_DE_CONTA = /\b(dia \d{1,2}|todo dia|venc\w*|fatura)\b/
const PAINEL = () => (process.env.PAINEL_URL ?? 'https://granninha.com.br/painel').replace(/\/+$/, '')
const juntar = (...p: string[]) => p.filter(Boolean).join('\n\n')
const LIMPO: Partial<EstadoConfig> = { bancoNome: undefined, voltaPara: undefined, sugestao: undefined, saldoDito: undefined }

/** "Sou videomaker", "trabalho com fotografia": a ocupação sem o "sou". */
const semSou = (t: string) => t.trim().replace(/^(eu\s+)?(sou|trabalho com|trabalho de|trabalho como|faço|mexo com|atuo como)\s+(um|uma)?\s*/i, '')

/** As contas que a configuração conhece, para a IA não perguntar de novo o que já foi dito. */
async function nomesDasContas(userId: string) {
  return (await bancosDe(userId)).filter((c) => c.tipo !== 'cartao' && c.nome !== 'Conta do banco').map((c) => c.nome)
}

/** A IA entende a resposta que o código não leu. Só para o que pode ser resposta: lançamento e dúvida vão para a conversa normal sem gastar IA. */
async function entender(userId: string, e: EstadoConfig, t: string): Promise<{ d: Entendido | null; uso: Uso | null; tentou: boolean }> {
  if (pareceLancamento(t) || pareceDuvida(t) || t.length > 300) return { d: null, uso: null, tentou: false }
  const r = await entenderResposta(e.etapa, t, await nomesDasContas(userId))
  return { d: r.dados, uso: r.uso, tentou: true }
}

/** Grava o ramo (e a ocupação) e troca o nome da categoria de material pelo do ramo. */
async function porRamo(userId: string, ramo: string | null, ocupacao: string | null) {
  const muda: Record<string, string> = {}
  if (ramo) muda.ramo = ramo
  if (ocupacao) muda.ocupacao = ocupacao
  if (Object.keys(muda).length) falhou((await sb.from('perfis').update(muda).eq('id', userId)).error, 'config: ramo')
  if (ramo) falhou((await sb.from('categorias').update({ nome: MATERIAL_POR_RAMO[ramo] ?? 'Material' }).eq('user_id', userId).eq('id', 'material')).error, 'config: categoria do ramo')
}

/** Depois do ramo: "Boa, Bia! Você é videomaker, anotado." e a pergunta do banco (pedido do Arthur, 2026-12-10: com o nome e a profissão). */
async function depoisDoRamo(userId: string, e: EstadoConfig, ocupacao: string | null, texto = ''): Promise<string> {
  const p = await sb.from('perfis').select('nome,ramo').eq('id', userId).maybeSingle()
  const { nome, ramo } = (p.data ?? {}) as { nome?: string | null; ramo?: string | null }
  const boa = nome?.trim() ? `Boa, ${nome.trim().split(/\s+/)[0]}!` : 'Boa!'
  // Dito com verbo ("faço bolo de pote", ou a IA devolvendo "faz bolo de pote"): "Anotei que você faz bolo de pote", nunca "você é bolo de pote".
  const ELE: Record<string, string> = { faco: 'faz', faz: 'faz', trabalho: 'trabalha', trabalha: 'trabalha', vendo: 'vende', vende: 'vende', revendo: 'revende', revende: 'revende', mexo: 'mexe', mexe: 'mexe', atendo: 'atende', atende: 'atende', dou: 'dá', da: 'dá', presto: 'presta', presta: 'presta', cuido: 'cuida', cuida: 'cuida', corto: 'corta', corta: 'corta', conserto: 'conserta', conserta: 'conserta', crio: 'cria', cria: 'cria', produzo: 'produz', produz: 'produz', tenho: 'tem', tem: 'tem' }
  const verboDe = (frase: string) => ELE[norm(frase).replace(/^eu /, '').split(' ')[0]] ?? null
  // A frase da pessoa vem primeiro: a IA às vezes inventa o substantivo ("fazedora de bolo de pote").
  // Só até a primeira vírgula: "faço unha, uso o nubank" é "faz unha".
  const resto = texto.trim().replace(/^eu\s+/i, '').split(/[,.;!?]|\s+e\s+(?:uso|tenho|recebo)\b/)[0].split(/\s+/).slice(1)
  const vt = verboDe(texto)
  const daFrase = vt && resto.length && resto.length <= 6 && !nomeDoBanco(resto.join(' ')) ? `${vt} ${resto.join(' ')}` : null
  const vo = ocupacao ? verboDe(ocupacao) : null
  const daOcupacao = vo ? `${vo} ${ocupacao!.trim().split(/\s+/).slice(1).join(' ')}`.trim() : null
  const ramoNome = ramo && ramo !== 'outro' ? RAMOS.find((r) => r.id === ramo)?.nome.toLowerCase() : null
  const comVerbo = daFrase ?? daOcupacao
  const ok = comVerbo ? `${boa} Anotei que você ${comVerbo}.`
    : ocupacao ? `${boa} Você é ${ocupacao}, anotado.`
    : ramoNome ? `${boa} Anotei que você trabalha com ${ramoNome}.`
    : `${boa} Anotado.`
  // "sou cabeleireira, uso o nubank, tenho uns 2 mil lá": banco, saldo e dinheiro em casa ditos junto não são perguntados de novo (provocação, 2026-12-09).
  const ditas = contasNaFrase(texto)
  if (ditas.length) return juntar(ok, await registrarContas(userId, e, ditas))
  return juntar(ok, await irPara(userId, e, 'banco'))
}

/** Contas citadas no meio de uma frase: banco depois de "no/na/uso/pelo/banco" (não pega "caixa de som"), e dinheiro recebido em espécie.
 * O valor só vale se há uma conta só (com duas, não dá para saber de qual é). */
export function contasNaFrase(texto: string): ContaDita[] {
  const bancos = new Set<string>()
  for (const m of norm(texto).matchAll(/\b(?:no|na|uso o|uso a|uso|pelo|pela|banco|conta do|conta da|conta no|conta na)\s+([a-z]+(?: [a-z]+)?)/g)) {
    const nome = nomeDoBanco(m[1]) ?? nomeDoBanco(m[1].split(' ')[0])
    if (nome) bancos.add(nome)
  }
  // "uso inter e nubank": o segundo banco vem depois do "e", só quando já apareceu um.
  if (bancos.size) for (const m of norm(texto).matchAll(/\be\s+(?:o |a |no |na )?([a-z]+)/g)) {
    const nome = nomeDoBanco(m[1])
    if (nome) bancos.add(nome)
  }
  const ditas: ContaDita[] = [...bancos].map((nome) => ({ tipo: 'banco' as TipoCarteira, nome, saldo: null }))
  if (/\b(em|no) dinheiro\b|\bdinheiro (vivo|em casa|em maos|em especie)\b|\bem especie\b/.test(norm(texto))) ditas.push({ tipo: 'dinheiro', nome: 'Dinheiro', saldo: null })
  const v = valorNaFrase(texto)
  if (ditas.length === 1 && v !== null) ditas[0].saldo = v
  return ditas
}

interface ContaDita {
  tipo: TipoCarteira
  nome: string
  saldo: number | null
}

/** "Caixinha" sem o banco, e a pessoa tem um banco só com nome: é a caixinha dele ("Caixinha Nubank"). */
function nomeDaReserva(base: string, cs: { nome: string; tipo: string }[], outra = false): string {
  const bancos = cs.filter((c) => c.tipo === 'banco' && c.nome !== 'Conta do banco')
  const nome = base.includes(' ') || base === 'Cripto' || bancos.length !== 1 ? base : `${base} ${bancos[0].nome}`
  // "tenho outra caixinha no nubank": já existe uma com esse nome, então é a 2 (antes virava "já tá anotado" e a segunda sumia).
  if (!outra || !cs.some((c) => c.tipo === 'investimento' && c.nome === nome)) return nome
  for (let i = 2; ; i++) if (!cs.some((c) => c.nome === `${nome} ${i}`)) return `${nome} ${i}`
}

/**
 * Cria as contas ditas (banco, dinheiro, caixinha), põe o saldo de quem veio com valor e pergunta o saldo de quem veio sem, uma de cada vez.
 * Conta que já existe com saldo posto aqui não é perguntada de novo ("eu já disse que no Nubank tinha 450").
 */
async function registrarContas(userId: string, e: EstadoConfig, ditas: ContaDita[]): Promise<string> {
  const notas: string[] = []
  const pendentes = [...(e.pendentes ?? [])]
  const saldoFixado = { ...(e.saldoFixado ?? {}) }
  let bancos = e.bancos ?? 0
  const nomes = new Map<string, string>()
  for (const d of ditas) {
    // XP é corretora: o dinheiro de lá é investimento, fora do caixa (conversa real, 2026-12-10: virava banco e candidata a principal).
    const c = await porBanco(userId, d.nome, d.tipo === 'banco' && d.nome === 'XP' ? 'investimento' : d.tipo)
    nomes.set(c.id, c.nome)
    // O limite de "tem mais alguma conta de banco?" conta só banco: caixinha e dinheiro vivo têm pergunta própria.
    if (d.tipo === 'banco' && d.nome !== 'XP') bancos++
    const ja = saldoFixado[c.id]
    if (typeof ja === 'number') {
      notas.push(`${maiuscula(naConta(c.nome))} já tá anotado: ${real(ja)}.`)
    } else if (d.saldo !== null) {
      await porSaldo(userId, c.id, d.saldo)
      saldoFixado[c.id] = d.saldo
      notas.push(`Anotei ${real(d.saldo)} ${naConta(c.nome)}.`)
    } else if (!pendentes.includes(c.id)) pendentes.push(c.id)
  }
  const base: Partial<EstadoConfig> = { ...LIMPO, saldoFixado, bancos }
  if (pendentes.length) {
    const [prox, ...resto] = pendentes
    const nome = nomes.get(prox) ?? (await bancosDe(userId)).find((c) => c.id === prox)?.nome
    return juntar(...notas, await irPara(userId, e, 'saldo', { ...base, carteira: prox, pendentes: resto, grupo: grupoDe(e) }, nome))
  }
  return juntar(...notas, await irPara(userId, e, depoisDasContas(grupoDe(e), bancos), { ...base, carteira: undefined, pendentes: undefined, grupo: undefined }))
}

/** Confirma um nome antes de virar conta: o banco escrito errado ("Você quis dizer Nubank?") ou o nome que não é de banco conhecido. */
async function confirmarBanco(userId: string, e: EstadoConfig, nome: string, sugestao: boolean, saldo: number | null): Promise<string> {
  const volta = e.etapa === 'banco_confirma' ? (e.voltaPara ?? 'banco') : (e.etapa as 'banco' | 'mais_banco')
  return irPara(userId, e, 'banco_confirma', { bancoNome: nome, voltaPara: volta, sugestao: sugestao || undefined, saldoDito: saldo ?? undefined })
}

/** O que a IA entendeu como contas, já no formato de gravar. Banco com nome corrigido pela IA ("nubak") passa pela confirmação. */
async function contasDaIA(userId: string, e: EstadoConfig, d: Entendido): Promise<{ resposta: string } | null> {
  const cs = await bancosDe(userId)
  const ditas: ContaDita[] = []
  for (const c of d.contas) {
    if (c.tipo === 'dinheiro') ditas.push({ tipo: 'dinheiro', nome: 'Dinheiro', saldo: c.saldo })
    else if (c.tipo === 'reserva') ditas.push({ tipo: 'investimento', nome: nomeDaReserva(lerReserva(c.nome_dito) ?? (c.banco ? `Caixinha ${c.banco}` : 'Caixinha'), cs), saldo: c.saldo })
    else if (c.banco) {
      // A pessoa escreveu diferente do nome certo: confirma antes ("Você quis dizer Nubank?"). Só quando é a única conta da mensagem.
      if (!nomeDoBanco(c.nome_dito) && d.contas.length === 1) return { resposta: await confirmarBanco(userId, e, c.banco, true, c.saldo) }
      ditas.push({ tipo: 'banco', nome: c.banco, saldo: c.saldo })
    } else if (d.contas.length === 1) {
      const nome = lerBanco(c.nome_dito)
      if (!nome) return null
      return { resposta: await confirmarBanco(userId, e, nome, false, c.saldo) }
    }
  }
  if (!ditas.length) return null
  return { resposta: await registrarContas(userId, e, ditas) }
}

/**
 * A mensagem de texto (ou áudio já transcrito) é resposta da pergunta da configuração? Se for, faz o que ela pede e devolve a próxima pergunta.
 * Primeiro o código (número, nome de banco, valor, sim/não); o que ele não lê e pode ser resposta vai para a IA (config-entender.ts). Lançamento e
 * dúvida nunca são resposta: vão para a conversa normal, e a pergunta da configuração volta depois. Na etapa das contas de todo mês, só o "é só
 * isso" é tratado aqui: o resto passa pelo leitor normal ("aluguel 900 dia 10").
 */
const ETAPAS_DE_SALDO = new Set<Etapa>(['ramo', 'ocupacao', 'banco', 'mais_banco', 'banco_confirma', 'saldo', 'reserva', 'especie', 'novo'])
const LEMBRETE_EXATO = 'Fica esse por enquanto. Quando puder, confere no app e manda /configurar que eu acerto o valor certinho.'

/**
 * Saldo de cabeça ("nubank uns 600"): pede UMA vez o valor certinho do app e guarda a mensagem. O valor que vier depois entra no lugar e a
 * mensagem é lida de novo, com tudo o que ela dizia (banco, caixinha). Insistiu no de cabeça ou não sabe: fica ele, com o lembrete do /configurar.
 */
async function valorDeCabeca(userId: string, e: EstadoConfig, t: string): Promise<RespostaConfig | null> {
  if (e.aprox) {
    const original = e.aprox
    const limpo: EstadoConfig = { ...e, aprox: undefined }
    await gravar(userId, limpo)
    const ficaComCabeca = async (texto: string) => {
      const r = await responder(userId, limpo, texto)
      return r.tratou ? { ...r, resposta: juntar(LEMBRETE_EXATO, r.resposta) } : r
    }
    const v = valorNaFrase(t.replace(/\bc6\b/gi, ' '))
    // Mandou a frase inteira de novo ("nubank 612,40"): é ela que vale.
    if (nomeDoBanco(t) || lerReserva(t) || ehEspecie(t)) return ehAproximado(t) ? ficaComCabeca(comValorExato(t, null)) : responder(userId, limpo, t)
    if (v !== null) return ehAproximado(t) ? ficaComCabeca(comValorExato(original, v)) : responder(userId, limpo, comValorExato(original, v))
    if (ehNao(t) || /\b(nao sei|nao lembro|nao tenho como|nao consigo|nao da|depois|agora nao|sei la)\b/.test(norm(t))) return ficaComCabeca(comValorExato(original, null))
    return null
  }
  const vale = ETAPAS_DE_SALDO.has(e.etapa) && !pareceLancamento(t) && !DIA_DE_CONTA.test(norm(t)) && ((e.etapa !== 'ramo' && e.etapa !== 'ocupacao') || !!nomeDoBanco(t) || ehEspecie(t))
  if (!vale || !ehAproximado(t) || valorNaFrase(t.replace(/\bc6\b/gi, ' ')) === null) return null
  await gravar(userId, { ...e, em: agoraIso(), aprox: t })
  return {
    tratou: true,
    resposta: e.etapa === 'especie' || ehEspecie(t)
      ? 'Conta certinho quanto tem, tipo 150 ou 87,50. Com o valor exato, o saldo que eu te mostro bate com o que você tem na mão.'
      : 'Me manda o valor certinho que aparece no app, com os centavos, tipo 612,40. Com o valor exato, o saldo que eu te mostro bate com o do banco.',
  }
}

export async function responder(userId: string, e: EstadoConfig, texto: string): Promise<RespostaConfig> {
  const r = await responderEtapa(userId, e, texto)
  // Acabou a correção do /editar: volta para a pergunta do cadastro onde parou.
  if (e.editando && r.tratou) {
    const depois = await configAtiva(userId)
    if (depois && depois.etapa === e.editando && !depois.editando) return { ...r, resposta: juntar(r.resposta, `Voltando pro cadastro: ${await perguntaViva(userId, depois)}`) }
  }
  return r
}

const EDITAR = /^\/?(editar|edita|corrigir|corrige|quero (editar|corrigir|mudar|arrumar) (algo|uma coisa|o que eu (disse|falei)))$/
/** Dica do /editar, dita uma vez no cadastro (na primeira conta anotada) e no fim. */
export const DICA_EDITAR = 'Se eu anotar algo errado, manda /editar.'

/** O que o cadastro já anotou, para o /editar. */
async function resumoDoCadastro(userId: string): Promise<string> {
  const r = await sb.from('carteiras').select('id,nome,tipo,padrao,vencimento').eq('user_id', userId)
  falhou(r.error, 'config: resumo')
  const cs = (r.data ?? []) as { id: string; nome: string; tipo: string; padrao: boolean; vencimento: number | null }[]
  const linhas: string[] = []
  for (const c of cs) {
    if (c.tipo === 'cartao') { linhas.push(`${c.nome}: fatura vence dia ${c.vencimento}`); continue }
    if (c.nome === 'Conta do banco') continue
    const saldo = await saldoDe(userId, c.id)
    linhas.push(`${c.nome}: ${real(saldo)}${c.padrao && c.tipo !== 'investimento' ? ' (principal)' : ''}`)
  }
  const fx = await sb.from('fixas').select('descricao,valor,dia,das').eq('user_id', userId)
  falhou(fx.error, 'config: resumo das fixas')
  for (const f of (fx.data ?? []) as { descricao: string; valor: number; dia: number; das: boolean }[])
    linhas.push(f.das ? `Lembrete do DAS: ${real(Number(f.valor))} todo dia ${f.dia}` : `Conta de todo mês: ${f.descricao}, ${real(Number(f.valor))} todo dia ${f.dia}`)
  return linhas.length ? `Até agora eu anotei:\n${linhas.map((l) => `• ${l}`).join('\n')}` : 'Ainda não anotei nenhuma conta.'
}

/** Quanto os lançamentos já mexeram na conta. Todos, de mil em mil: uma conta com mais de 1000 errava o saldo (auditoria A11). */
async function efeitoNaConta(userId: string, carteira: string): Promise<number> {
  const [a, b] = await Promise.all([
    todas((de, ate) => sb.from('lancamentos').select('id,tipo,valor,carteira_id,carteira_destino_id').eq('user_id', userId).eq('carteira_id', carteira).order('id').range(de, ate), 'config: lançamentos da conta'),
    todas((de, ate) => sb.from('lancamentos').select('id,tipo,valor,carteira_id,carteira_destino_id').eq('user_id', userId).eq('carteira_destino_id', carteira).order('id').range(de, ate), 'config: lançamentos da conta'),
  ])
  const movs = [...a, ...b].map((l) => ({ tipo: l.tipo as string, valor: Number(l.valor), carteiraId: l.carteira_id as string, carteiraDestinoId: (l.carteira_destino_id as string | null) ?? undefined }))
  return saldosDas([{ id: carteira, saldoInicial: 0 }], movs)[carteira] ?? 0
}

/** Saldo de hoje da conta (inicial + lançamentos), sem mexer em nada. */
async function saldoDe(userId: string, carteira: string): Promise<number> {
  const [efeito, c] = await Promise.all([efeitoNaConta(userId, carteira), sb.from('carteiras').select('saldo_inicial').eq('user_id', userId).eq('id', carteira).maybeSingle()])
  falhou(c.error, 'config: saldo da conta')
  return centavosDe(Number((c.data as { saldo_inicial?: number } | null)?.saldo_inicial ?? 0) + efeito)
}

/** Conta criada no cadastro e ainda sem uso (sem lançamento, sem cartão pago por ela): pode sair sem perder nada. */
async function apagarSeVazia(userId: string, c: { id: string; nome: string }): Promise<boolean> {
  const [l1, l2, k] = await Promise.all([
    sb.from('lancamentos').select('id').eq('user_id', userId).eq('carteira_id', c.id).limit(1),
    sb.from('lancamentos').select('id').eq('user_id', userId).eq('carteira_destino_id', c.id).limit(1),
    sb.from('carteiras').select('id').eq('user_id', userId).eq('conta_pagamento_id', c.id).limit(1),
  ])
  if (l1.error || l2.error || k.error) return false
  if (l1.data?.length || l2.data?.length || k.data?.length) return false
  const r = await sb.from('carteiras').delete().eq('user_id', userId).eq('id', c.id)
  // Chave estrangeira (A19): lançamento entrou nessa conta entre a conferência e o apagar. Fica, como conta em uso.
  if (r.error?.code === '23503') return false
  falhou(r.error, 'config: apagar conta')
  return true
}

async function responderEtapa(userId: string, e: EstadoConfig, texto: string): Promise<RespostaConfig> {
  const t = texto.trim()
  if (!t) return NAO_TRATOU
  // /editar no meio do cadastro (pedido do Arthur, 2026-12-10): mostra o que foi anotado e abre a correção; depois volta para onde parou.
  if (EDITAR.test(norm(t)) && e.etapa !== 'fim' && e.etapa !== 'novo') {
    const novo: EstadoConfig = { ...e, ...SEM_AJUSTE, etapa: 'novo', editando: e.etapa === 'cartao_dia' ? 'cartao' : e.etapa, em: agoraIso(), voltas: 0, avulso: undefined }
    await gravar(userId, novo)
    return { tratou: true, resposta: `${await resumoDoCadastro(userId)}\n\nO que você quer mudar? Tipo "o Nubank é 200", "o Inter é a principal", "tira a caixinha" ou "o cartão do Nubank vence dia 15". Se tá tudo certo, manda pronto.` }
  }
  // "não" à pergunta da profissão: segue sem ela (antes virava a ocupação "não").
  const pulou = ehPular(t) || ((e.etapa === 'ramo' || e.etapa === 'ocupacao') && ehNao(t))
  // Quer parar tudo, não só pular a pergunta: para, e o CONFIGURAR retoma daqui (provocação, 2026-12-09: antes ia para a pergunta seguinte).
  if (ehAdiar(t)) {
    await gravar(userId, { ...e, etapa: 'fim', em: agoraIso(), voltas: 0, pausadaEm: e.etapa })
    const assinatura = /cancel/.test(norm(t)) ? ' Se era para cancelar a assinatura, é no painel, em Ajustes, na tela Assinatura.' : ''
    return { tratou: true, resposta: `Tranquilo, paro por aqui. Quando quiser terminar, me manda CONFIGURAR. Enquanto isso, pode me mandar o que entrou ou saiu que eu anoto.${assinatura}` }
  }
  // "ok", "beleza" numa pergunta de sim ou não é reação: pergunta de novo, nunca grava (roteiro do cadastro, 2026-12-12).
  if (ehReacao(t) && (['mais_banco', 'reserva', 'especie', 'cartao', 'das'] as Etapa[]).includes(e.etapa))
    return { tratou: true, resposta: juntar('Só pra eu não anotar errado: é sim ou não?', await perguntaViva(userId, e)) }
  const negadas = negacoes(t)
  if (negadas?.has(e.etapa)) {
    const ordem: Etapa[] = ['mais_banco', 'reserva', 'especie', 'cartao', 'das', 'fixas']
    let i = ordem.indexOf(e.etapa) + 1
    while (i < ordem.length - 1 && negadas.has(ordem[i])) i++
    return { tratou: true, resposta: await irPara(userId, e, ordem[i], { cartao: undefined }) }
  }
  // "pra que você quer saber isso?": a IA da ajuda respondia um parágrafo e sugeria lançamento (provocação, 2026-12-09). Curto e a pergunta volta.
  if (e.etapa !== 'fixas' && e.etapa !== 'novo' && /\b(pra que|para que|por que|pq|porque) (voce |vc )?(quer|precisa|ta perguntando|pergunta)\w* (saber|isso)|\b(e )?seguro (isso|passar)\b|\b(isso )?e seguro\b/.test(norm(t)))
    return { tratou: true, resposta: juntar('É pra eu separar o dinheiro de cada lugar e te mostrar quanto você tem de verdade. Não acesso sua conta, só anoto o que você me contar. Se preferir não dizer, manda PULAR.', await perguntaViva(userId, e)) }
  const cabeca = await valorDeCabeca(userId, e, t)
  if (cabeca) return cabeca
  switch (e.etapa) {
    case 'ramo': {
      if (pulou) return { tratou: true, resposta: await irPara(userId, e, 'banco') }
      // "CLT", "autônomo", "sou empresário": ainda não é a profissão. Pergunta o que faz (conversas reais, 2026-12-10: "CLT" virava a ocupação).
      // "sou MEI" já responde a pergunta do MEI lá no DAS: lá vem direto a do lembrete.
      if (ehRegime(t)) {
        const sou = /\b(mei|microempreendedor\w*)\b/.test(norm(t))
        if (sou) await marcarMei(userId, true)
        return { tratou: true, resposta: await irPara(userId, e, 'ocupacao', { regime: true, ...(sou ? { mei: true } : {}) }) }
      }
      const ramo = lerRamo(t)
      if (ramo === 'outro') {
        await porRamo(userId, 'outro', null)
        return { tratou: true, resposta: await irPara(userId, e, 'ocupacao') }
      }
      if (ramo) {
        await porRamo(userId, ramo, null)
        return { tratou: true, resposta: await depoisDoRamo(userId, e, null, t) }
      }
      if (/^\s*\d{1,2}\s*$/.test(t)) return { tratou: true, resposta: `Não entendi esse número. ${pergunta(e)}` }
      if (despedidaDe(t)) return NAO_TRATOU
      const { d, uso, tentou } = await entender(userId, e, t)
      if (!d) {
        // IA fora: a resposta livre que parece uma profissão ("sou videomaker") é aceita como está. Lançamento e dúvida não.
        const oc = tentou ? lerOcupacao(semSou(t)) : null
        if (!oc) return naoTratou(uso)
        await porRamo(userId, 'outro', oc.toLowerCase())
        return { tratou: true, resposta: await depoisDoRamo(userId, e, oc.toLowerCase(), t), uso }
      }
      if (!d.eh_resposta) return naoTratou(uso)
      if (d.pular) return { tratou: true, resposta: await irPara(userId, e, 'banco'), uso }
      const oc = d.ocupacao ?? (d.ramo ? null : lerOcupacao(semSou(t))?.toLowerCase() ?? null)
      const r = d.ramo ?? (oc ? 'outro' : null)
      if (!r) return naoTratou(uso)
      await porRamo(userId, r, oc)
      if (r === 'outro' && !oc) return { tratou: true, resposta: await irPara(userId, e, 'ocupacao'), uso }
      return { tratou: true, resposta: await depoisDoRamo(userId, e, oc, t), uso }
    }
    case 'ocupacao': {
      // A profissão dita aqui passa pela mesma leitura do ramo ("faço unha" vira Beleza). Regime de novo ("sou CLT mesmo") fica como está.
      const ramoDito = pulou || ehRegime(t) ? null : lerRamo(t)
      if (!pulou && !ehRegime(t) && (e.regime || (ramoDito && ramoDito !== 'outro'))) return responder(userId, { ...e, etapa: 'ramo', regime: undefined }, t)
      const oc = pulou ? null : lerOcupacao(semSou(t))
      if (!pulou && (!oc || pareceLancamento(t) || pareceDuvida(t))) return NAO_TRATOU
      if (oc) await porRamo(userId, null, oc.toLowerCase())
      return { tratou: true, resposta: await depoisDoRamo(userId, e, oc ? oc.toLowerCase() : null, t) }
    }
    case 'novo': {
      // CONFIGURAR de quem já terminou: escolhe o que configurar; a resposta pode já trazer o dado ("caixinha do nubank 500").
      // "esquece", "deixa pra lá" (rodada com a IA real, 2026-12-09: caía em "não sei te ajudar").
      if (pulou || ehNao(t) || ehPronto(t) || /^(esquece|esqueca|esquece isso|deixa|deixa pra la|deixa quieto|deixa isso|nao precisa( mais)?)$/.test(norm(t))) {
        await encerrar(userId, e)
        return { tratou: true, resposta: e.editando ? 'Beleza.' : 'Beleza, deixei tudo como estava.' }
      }
      if (despedidaDe(t)) return NAO_TRATOU
      if (e.ajuste) return ajustar(userId, e, t, true)
      const n = norm(t)
      if (e.editando) {
        const todas = await bancosDe(userId)
        // "tira a caixinha", "apaga o inter": no /editar do cadastro, conta ainda sem uso sai (pedido do Arthur, 2026-12-10).
        if (/\b(tira|tirar|apaga|apagar|exclui|excluir|remove|remover|deleta|deletar|nao tenho|errei)\b/.test(n)) {
          const c = /\bcart(ao|oes)\b/.test(n) ? todas.filter((x) => x.tipo === 'cartao').find((x) => nomeDoBanco(t) && x.nome.includes(nomeDoBanco(t)!)) ?? null : contaCitada(todas.filter((x) => x.tipo !== 'cartao'), t)
          if (!c) return { tratou: true, resposta: 'Qual conta eu tiro? Me diz o nome, tipo "tira o Inter".' }
          // Sem conta de banco ou dinheiro, todo gasto iria para conta nenhuma (e o banco recusa, A19): a última não sai.
          const doDia = (x: ContaSimples) => x.tipo !== 'cartao' && x.tipo !== 'investimento'
          if (doDia(c) && !todas.some((x) => x.id !== c.id && doDia(x))) {
            return { tratou: true, resposta: `${maiuscula(artigo(c.nome))} é a sua única conta, e eu preciso de pelo menos uma para anotar o que entra e sai. Mais alguma correção? Se não, manda pronto.` }
          }
          if (!(await apagarSeVazia(userId, c))) return { tratou: true, resposta: `${maiuscula(artigo(c.nome))} já tem coisa anotada, então não tiro por aqui. Dá pra tirar no painel: ${PAINEL()}/ajustes. Mais alguma correção? Se não, manda pronto.` }
          // Tirou a principal: a próxima conta de banco assume, para o pix sem banco não ficar sem destino.
          const outra = c.padrao ? todas.find((x) => x.id !== c.id && ehBanco(x)) : null
          if (outra) await porPrincipal(userId, outra.id)
          await gravar(userId, { ...e, em: agoraIso() })
          return { tratou: true, resposta: `Tirei ${artigo(c.nome)}.${outra ? ` ${maiuscula(artigo(outra.nome))} ficou como principal.` : ''} Mais alguma correção? Se não, manda pronto.` }
        }
        // "o inter é 95", "nubank 200": conta que já existe com valor é correção de saldo, não conta nova.
        if (!/\bcart(ao|oes)\b|\bfatura\b/.test(n) && contaCitada(todas.filter((x) => x.tipo !== 'cartao'), t) && (valorNaFrase(t.replace(/\bc6\b/gi, ' ')) !== null || ehZerado(t)))
          return ajustar(userId, { ...e, ajuste: 'saldo' }, t)
        // "o cartão do nubank vence dia 15": troca o dia do cartão já anotado.
        const k = /\bcart(ao|oes)\b|\bfatura\b/.test(n) ? lerCartao(t) : null
        const cartao = k?.banco && k.dia ? todas.find((x) => x.tipo === 'cartao' && x.nome.toLowerCase() === `cartão ${k.banco!.toLowerCase()}`) : null
        if (cartao && k?.dia) {
          falhou((await sb.from('carteiras').update({ vencimento: k.dia, fechamento: fechamentoDe(k.dia) }).eq('user_id', userId).eq('id', cartao.id)).error, 'config: dia do cartão')
          await gravar(userId, { ...e, em: agoraIso() })
          return { tratou: true, resposta: `Pronto, a fatura do ${cartao.nome} agora vence dia ${k.dia}. Mais alguma correção? Se não, manda pronto.` }
        }
      }
      // "apagar uma conta": por aqui não; antes caía em "Qual banco?" (caça a erros, 2026-12-09).
      if (/\b(apagar|apaga|excluir|exclui|remover|remove|deletar|renomear)\b/.test(n)) {
        await encerrar(userId, e)
        return { tratou: true, resposta: `Apagar ou renomear conta ainda é pelo painel: ${PAINEL()}/ajustes, em Contas. Por aqui eu anoto coisa nova, acerto o saldo de uma conta e troco a conta principal. É só mandar /configurar de novo.` }
      }
      if (/\b(principal|padrao)\b/.test(n)) return ajustar(userId, { ...e, ajuste: 'principal' }, t)
      const editar = /\b(mudar|muda|trocar|troca|corrigir|corrige|acertar|acerta|ajustar|ajusta|alterar|altera|atualizar|atualiza|editar|errado|errada)\b/.test(n)
      if ((/\bsaldo\b/.test(n) && !/\b(nova|novo|abri|abrir)\b/.test(n)) || (editar && valorNaFrase(t.replace(/\bc6\b/gi, ' ')) !== null)) return ajustar(userId, { ...e, ajuste: 'saldo' }, t)
      if (editar) {
        await gravar(userId, { ...e, em: agoraIso() })
        return { tratou: true, resposta: `Por aqui eu acerto o saldo de uma conta ou troco a conta principal, tipo "saldo do Nubank 500" ou "o Inter é a principal". Apagar, renomear ou mudar o cartão é pelo painel: ${PAINEL()}/ajustes. O que vai ser?` }
      }
      const escolha: [Bloco, Etapa, string] | null =
        lerReserva(t) || /\b(caixinha|poupanca|investimento|investimentos|reserva|cofrinho|cdb|tesouro|guardado)\b/.test(n) ? ['reserva', 'reserva', 'Onde fica e quanto tem? Tipo "caixinha do Nubank 500" ou "poupança 300".']
        : /\bcart(ao|oes)\b|\bcredito\b|\bfatura\b/.test(n) ? ['cartao', 'cartao', 'De qual banco é o cartão, e que dia vence a fatura?']
        : ehEspecie(t) || /\b(dinheiro vivo|especie|em casa|gaveta)\b/.test(n) ? ['especie', 'especie', '']
        : /\b(fixa|fixas|todo mes|do mes|aluguel|luz|agua|internet|boleto|mensalidade)\b/.test(n) ? ['fixas', 'fixas', 'Manda uma por vez, tipo "internet 90 dia 25". Quando acabar, me fala que é só isso.']
        : /\bdas\b/.test(n) ? ['das', 'das', '']
        : nomeDoBanco(t) || /\b(banco|conta|carteira digital)\b/.test(n) ? ['banco', 'mais_banco', 'Qual banco? Se souber, já manda quanto tem, tipo "Inter 300".']
        : null
      if (!escolha) return { tratou: true, resposta: `Não peguei. ${pergunta(e)}` }
      const [bloco, etapa, texto] = escolha
      const novo: EstadoConfig = { ...e, etapa, em: agoraIso(), voltas: 0, avulso: bloco }
      await gravar(userId, novo)
      // Só a escolha ("cartão", "caixinha"): pergunta o detalhe. Com o dado junto ("nubank 500", "caixinha do inter 300"), já responde por ele.
      const soEscolha = /^(uma |um |a |o )?(nova |novo )?(conta( de banco| nova| do banco)?|banco|caixinha|poupanca|investimento|reserva|cofrinho|cartao( de credito)?|credito|dinheiro( vivo| em casa)?|conta (fixa|de todo mes)|fixa|fixas|das)( nova| novo)?$/.test(n)
      if (soEscolha || !(nomeDoBanco(t) || valorNaFrase(t) !== null)) {
        if (etapa === 'especie') return { tratou: true, resposta: await registrarContas(userId, novo, [{ tipo: 'dinheiro', nome: 'Dinheiro', saldo: null }]) }
        return { tratou: true, resposta: texto || pergunta(novo) }
      }
      return responder(userId, novo, t)
    }
    case 'principal': {
      const pool = (await bancosDe(userId)).filter(ehBanco)
      const seguir = async (msg: string) => juntar(msg, await irPara(userId, e, 'reserva'))
      if (pulou || ehNao(t) || ehPronto(t)) {
        const atual = pool.find((c) => c.padrao)
        return { tratou: true, resposta: await seguir(atual ? `Beleza, fica ${artigo(atual.nome)}. ${SOBRE_PRINCIPAL(atual.nome)}` : '') }
      }
      const c = contaCitada(pool, t)
      // Respondeu já a próxima coisa ("tenho 50 em espécie", "caixinha do nubank 300"): fica a principal de agora e a mensagem segue
      // para a pergunta seguinte (conversa real, 2026-12-10: virava lançamento "caiu em qual conta?").
      if (!c && (ehEspecie(t) || lerReserva(t))) {
        const atual = pool.find((x) => x.padrao)
        const prox: EstadoConfig = { ...e, etapa: 'reserva', em: agoraIso(), voltas: 0 }
        await gravar(userId, prox)
        const r = await responder(userId, prox, t)
        return r.tratou && atual ? { ...r, resposta: juntar(`Deixei ${artigo(atual.nome)} como principal. ${SOBRE_PRINCIPAL(atual.nome)}`, r.resposta) } : r
      }
      if (pareceLancamento(t) || pareceDuvida(t) || (despedidaDe(t) && !ehSim(t))) return NAO_TRATOU
      if (!c) return nomeDoBanco(t) ? { tratou: true, resposta: `Não achei essa conta aqui. ${await perguntaViva(userId, e)}` } : NAO_TRATOU
      await porPrincipal(userId, c.id)
      return { tratou: true, resposta: await seguir(`Fechado, ${artigo(c.nome)} é a sua principal. ${SOBRE_PRINCIPAL(c.nome)}`) }
    }
    case 'banco':
    case 'mais_banco':
    case 'reserva':
    case 'especie': {
      // Cada pergunta (banco, caixinha, dinheiro em casa) só passa quando a pessoa diz que não tem (pedido do Arthur, 2026-12-09).
      const proxima: Etapa = e.etapa === 'mais_banco' ? 'reserva' : e.etapa === 'reserva' ? 'especie' : 'cartao'
      if (pulou || ehNao(t) || ((e.etapa === 'reserva' || e.etapa === 'especie') && ehZerado(t))) {
        if (e.etapa === 'banco') return { tratou: true, resposta: juntar('Tudo bem, deixo como "Conta do banco" por enquanto.', await irPara(userId, e, 'saldo', { carteira: undefined, grupo: 'banco' }, 'Conta do banco')) }
        return { tratou: true, resposta: await irPara(userId, e, proxima) }
      }
      // "ok", "certo", "valeu", "kkk": não é resposta, é reação. Vai para o fluxo normal e a pergunta volta depois. O "sim" é resposta.
      if (despedidaDe(t) && !ehSim(t)) return NAO_TRATOU
      // "o que é caixinha?" criava a conta "Caixinha Nubank" (rodada com a IA real, 2026-12-09): pergunta nunca vira conta.
      if (pareceDuvida(t)) {
        if (e.etapa === 'reserva' && /caixinha|poupanca|investimento|reserva/.test(norm(t))) return { tratou: true, resposta: 'É o dinheiro que fica guardado separado da conta do dia a dia: a caixinha do Nubank, uma poupança, um CDB. Você tem algum? Se não tem, é só dizer não.' }
        return NAO_TRATOU
      }
      // Cartão dito fora de hora ("só o do nubank, vence dia 8" na pergunta da caixinha): anota já, e a pergunta do cartão depois vira "tem outro?".
      const fora = /venc|fatura|cart(ao|oes)/.test(norm(t)) && !pareceLancamento(t) ? lerCartao(t) : null
      if (fora?.banco && fora.dia && (e.cartoes ?? 0) < MAX_CARTOES) {
        const nome = await porCartao(userId, fora.banco, fora.dia)
        const novo = { ...e, em: agoraIso(), voltas: 0, cartoes: (e.cartoes ?? 0) + 1 }
        await gravar(userId, novo)
        return { tratou: true, resposta: juntar(`Anotei o ${nome}, com a fatura vencendo todo dia ${fora.dia}.`, await perguntaViva(userId, novo)) }
      }
      // Conta com dia ("luz 120 dia 15") não é saldo nem caixinha: vai para a conversa normal.
      if (DIA_DE_CONTA.test(norm(t)) && e.etapa !== 'banco' && e.etapa !== 'mais_banco') return NAO_TRATOU
      if (ehSim(t)) {
        if (e.etapa === 'especie') return { tratou: true, resposta: await registrarContas(userId, e, [{ tipo: 'dinheiro', nome: 'Dinheiro', saldo: null }]) }
        return { tratou: true, resposta: e.etapa === 'reserva' ? 'Onde fica e quanto tem? Tipo "caixinha do Nubank 500" ou "poupança 300".' : 'Qual? Me diz o nome do banco.' }
      }
      // "caixinha no nubank com 500 e uma poupança na caixa com mil": o código pegava só a primeira; a IA lê as duas (caça a erros, 2026-12-09).
      // "caixinha do nubank 300 e a do inter 150": uma palavra só, dois bancos. Também é para a IA (personas, 2026-12-10).
      const varias = (norm(t).match(/\b(caixinha|poupanca|investimento|cdb|tesouro|cofrinho)\b/g) ?? []).length >= 2 || (!!lerReserva(t) && quantosBancos(t) >= 2)
      if (!pareceLancamento(t) && !varias && (e.etapa === 'especie' || e.etapa === 'reserva')) {
        const v = valorNaFrase(t)
        const banco = nomeDoBanco(t)
        // "uns 200", "tenho 150 em casa": na pergunta do dinheiro vivo, o valor é dele.
        if (e.etapa === 'especie' && v !== null && !banco && !lerReserva(t)) return { tratou: true, resposta: await registrarContas(userId, e, [{ tipo: 'dinheiro', nome: 'Dinheiro', saldo: v }]) }
        // "nubank 500", "500 no inter", "uns 300": na pergunta da caixinha, é dinheiro guardado, não uma conta de banco nova.
        if (e.etapa === 'reserva' && !lerReserva(t) && !ehEspecie(t) && (banco || v !== null) && (!banco || quantosBancos(t) === 1))
          return { tratou: true, resposta: await registrarContas(userId, e, [{ tipo: 'investimento', nome: banco ? `Reserva ${banco}` : 'Reserva', saldo: v }]) }
      }
      // "2" virava "Anotei R$ 2,00 em dinheiro": número sozinho, sem dizer de qual conta, não é resposta.
      if (/^\s*\d{1,2}\s*$/.test(t)) return { tratou: true, resposta: `Não entendi esse número. ${pergunta(e)}` }
      // "pix" na pergunta do banco caía em "Isso aí eu não sei te ajudar" (provocação, 2026-12-09).
      if (/^(no |pelo |por |via )?(pix|transferencia|ted|doc)$/.test(norm(t)) && (e.etapa === 'banco' || e.etapa === 'mais_banco'))
        return { tratou: true, resposta: 'O pix cai em algum banco ou app. Qual é o seu? Tipo Nubank, Inter, Mercado Pago ou PicPay.' }
      if (!pareceLancamento(t) && !varias) {
        const valor = valorNaFrase(t) ?? e.saldoDito ?? null
        // "uns 600" na pergunta do banco: é o saldo, falta o banco. Antes ia para a IA, que respondia "não tenho lançamento de R$ 600" (provocação, 2026-12-09).
        if (valorNaFrase(t) !== null && /^\s*(uns|umas|tenho|tem|mais ou menos|r\$|\d)/i.test(t) && !nomeDoBanco(t) && !lerReserva(t) && !ehEspecie(t) && !sugerirBanco(t.replace(/[\d.,]+|r\$|reais|uns|umas|tenho|tem|mais ou menos/gi, ' ').trim())) {
          await gravar(userId, { ...e, em: agoraIso(), voltas: 0, saldoDito: valorNaFrase(t)! })
          return { tratou: true, resposta: `Beleza, ${real(valorNaFrase(t)!)}. E esse dinheiro tá em qual banco?` }
        }
        const semValor = t.replace(/(?:r\$\s*)?\d[\d.,]*(?:\s*(?:reais|real|conto|contos))?/gi, ' ').replace(/\b(tenho|tem|uns|umas|mais ou menos|la|lá|com|e)\b/gi, ' ').replace(/\s+/g, ' ').trim()
        // A caixinha vem antes do banco: "caixinha do nubank" é dinheiro guardado, não um segundo Nubank.
        const reserva = lerReserva(t)
        // "0,05 bitcoin" é quantidade de moeda, não reais: o saldo em reais é perguntado.
        const emMoeda = /\d\s*(bitcoin|btc|eth|ethereum)\b/.test(norm(t))
        if (reserva) return { tratou: true, resposta: await registrarContas(userId, e, [{ tipo: 'investimento', nome: nomeDaReserva(reserva, await bancosDe(userId), /\boutra\b/.test(norm(t))), saldo: emMoeda ? null : valor }]) }
        if (ehEspecie(t)) return { tratou: true, resposta: await registrarContas(userId, e, [{ tipo: 'dinheiro', nome: 'Dinheiro', saldo: valor }]) }
        const conhecido = nomeDoBanco(semValor)
        // Um banco só: "nubank e inter" vai para a IA, senão o Inter sumiria sem aviso.
        if (conhecido && semValor.split(' ').length <= 4 && quantosBancos(semValor) === 1) return { tratou: true, resposta: await registrarContas(userId, e, [{ tipo: 'banco', nome: conhecido, saldo: valor }]) }
        const sug = sugerirBanco(semValor)
        if (sug) return { tratou: true, resposta: await confirmarBanco(userId, e, sug, true, valor) }
      }
      const { d, uso } = await entender(userId, e, t)
      if (!d) {
        // IA fora (ou mensagem que não é para ela): o caminho de sempre, nome curto confirma antes de virar conta.
        const nome = pareceLancamento(t) ? null : lerBanco(t)
        if (!nome) return naoTratou(uso)
        if (bancoConhecido(t)) return { tratou: true, resposta: await registrarContas(userId, e, [{ tipo: 'banco', nome, saldo: null }]), uso }
        return { tratou: true, resposta: await confirmarBanco(userId, e, nome, false, null), uso }
      }
      if (!d.eh_resposta) return naoTratou(uso)
      if (d.pular || (e.etapa !== 'banco' && d.sim_nao === 'nao' && !d.contas.length)) {
        if (e.etapa === 'banco') return { tratou: true, resposta: juntar('Tudo bem, deixo como "Conta do banco" por enquanto.', await irPara(userId, e, 'saldo', { carteira: undefined, grupo: 'banco' }, 'Conta do banco')), uso }
        return { tratou: true, resposta: await irPara(userId, e, proxima), uso }
      }
      if (d.sim_nao === 'sim' && !d.contas.length) {
        if (e.etapa === 'especie') return { tratou: true, resposta: await registrarContas(userId, e, [{ tipo: 'dinheiro', nome: 'Dinheiro', saldo: null }]), uso }
        return { tratou: true, resposta: e.etapa === 'reserva' ? 'Onde fica e quanto tem? Tipo "caixinha do Nubank 500" ou "poupança 300".' : 'Qual? Me diz o nome do banco.', uso }
      }
      const r = await contasDaIA(userId, e, d)
      return r ? { tratou: true, resposta: r.resposta, uso } : naoTratou(uso)
    }
    case 'banco_confirma': {
      const volta = e.voltaPara ?? 'banco'
      const voltar = { ...e, etapa: volta, ...LIMPO } as EstadoConfig
      if (pulou) return { tratou: true, resposta: await irPara(userId, e, volta, LIMPO) }
      if ((ehSim(t) || ehReacao(t)) && e.bancoNome) return { tratou: true, resposta: await registrarContas(userId, voltar, [{ tipo: 'banco', nome: e.bancoNome, saldo: e.saldoDito ?? null }]) }
      if (despedidaDe(t) || ehNao(t)) {
        if (e.sugestao) {
          await gravar(userId, { ...voltar, em: agoraIso(), voltas: 0 })
          return { tratou: true, resposta: 'Ah, tá. Então me escreve o nome do banco do jeito que aparece no app.' }
        }
        return { tratou: true, resposta: await irPara(userId, e, volta, LIMPO) }
      }
      // Disse outro nome: banco conhecido entra direto; escrito errado ou desconhecido, confirma de novo.
      const valor = valorNaFrase(t) ?? e.saldoDito ?? null
      const conhecido = nomeDoBanco(t)
      if (conhecido) return { tratou: true, resposta: await registrarContas(userId, voltar, [{ tipo: 'banco', nome: conhecido, saldo: valor }]) }
      const sug = sugerirBanco(t)
      if (sug) return { tratou: true, resposta: await confirmarBanco(userId, e, sug, true, valor) }
      const outro = lerBanco(t)
      if (!outro) return NAO_TRATOU
      return { tratou: true, resposta: await confirmarBanco(userId, e, outro, false, valor) }
    }
    case 'saldo': {
      const cs = await bancosDe(userId)
      const conta = cs.find((c) => c.id === e.carteira) ?? cs.find((c) => c.tipo === 'banco' && c.padrao) ?? cs.find((c) => c.tipo === 'banco')
      const seguinte = async (extra: Partial<EstadoConfig>): Promise<string> => {
        const [prox, ...resto] = e.pendentes ?? []
        if (prox) return irPara(userId, e, 'saldo', { ...extra, carteira: prox, pendentes: resto }, cs.find((c) => c.id === prox)?.nome)
        return irPara(userId, e, depoisDasContas(e.grupo, e.bancos ?? 0), { ...extra, carteira: undefined, pendentes: undefined, grupo: undefined })
      }
      // "não", "não sei", "é só isso" na pergunta do saldo caíam em "Isso aí eu não sei te ajudar" e a pergunta voltava (provocação, 2026-12-09).
      if (pulou || ehNao(t) || ehPronto(t)) return { tratou: true, resposta: juntar('Sem problema, deixo em zero por enquanto. Quando tiver o valor certinho, manda /configurar que eu acerto.', await seguinte({})) }
      // "a cliente me pagou 80", "faturei 300": é lançamento, não saldo; a conversa anota e a pergunta do saldo volta depois.
      if (DIA_DE_CONTA.test(norm(t)) || pareceDuvida(t) || pareceLancamento(t)) return NAO_TRATOU
      // "nubank" na pergunta do saldo da "Conta do banco": é o nome do banco que faltou (antes, "não sei te ajudar").
      const nb = pareceLancamento(t) ? null : nomeDoBanco(t)
      if (nb && conta?.nome === 'Conta do banco') return { tratou: true, resposta: await registrarContas(userId, { ...e, etapa: 'banco' }, [{ tipo: 'banco', nome: nb, saldo: valorNaFrase(t) }]) }
      let v = ehZerado(t) ? 0 : lerValor(t) ?? (pareceLancamento(t) ? null : valorNaFrase(t))
      let uso: Uso | null = null
      if (v === null) {
        const r = await entender(userId, e, t)
        uso = r.uso
        if (r.d && r.d.eh_resposta && r.d.pular) return { tratou: true, resposta: await seguinte({}), uso }
        v = r.d?.eh_resposta ? (r.d.valor ?? r.d.contas[0]?.saldo ?? null) : null
      }
      if (v === null || !conta) return naoTratou(uso)
      // O saldo já foi posto pelo extrato (saldo final dele): não muda, e diz qual ficou.
      const jaFixado = e.saldoFixado?.[conta.id]
      if (typeof jaFixado === 'number') {
        const nota = Math.abs(jaFixado - v) < 0.01 ? `Bateu com o extrato: ${real(v)} ${naConta(conta.nome)}.` : `Pelo extrato, ficou ${real(jaFixado)} ${naConta(conta.nome)}, então mantive esse. Se não for isso, dá pra ajustar no painel.`
        return { tratou: true, resposta: juntar(nota, await seguinte({})), uso }
      }
      await porSaldo(userId, conta.id, v)
      return { tratou: true, resposta: juntar(`Anotei ${real(v)} ${naConta(conta.nome)}.`, await seguinte({ saldoFixado: { ...(e.saldoFixado ?? {}), [conta.id]: v } })), uso }
    }
    case 'cartao':
    case 'cartao_dia': {
      if (pulou || (e.etapa === 'cartao' && ehNao(t))) return { tratou: true, resposta: await irPara(userId, e, 'das', { cartao: undefined }) }
      if (despedidaDe(t) && !ehSim(t)) return NAO_TRATOU
      // Mensagem picotada ("cartão" // "nubank" // "10", pedido do Arthur, 2026-12-10): o primeiro pedaço é o sim.
      if (e.etapa === 'cartao' && (ehSim(t) || /^(tenho|uso|tenho sim|uso sim|sim uso|sim tenho|cartao|cartoes|cartao de credito|tenho cartao|uso cartao|tenho um|tenho dois|uso dois)$/.test(norm(t)))) return { tratou: true, resposta: 'Boa! De qual banco é o cartão, e que dia vence a fatura?' }
      let banco: string | null = null
      let dia: number | null = null
      let uso: Uso | null = null
      if (e.etapa === 'cartao_dia') {
        banco = e.cartao ?? null
        const m = /^\s*(?:(?:todo\s+)?dia\s+)?([1-9]|[12]\d|3[01])\s*$/i.exec(t) ?? /\bdia\s+([1-9]|[12]\d|3[01])\b/i.exec(t)
        dia = m ? Number(m[1]) : null
        if (dia === null) return NAO_TRATOU
      } else {
        // "nubank dia 10 e itaú dia 5": o Itaú sumia sem aviso (provocação, 2026-12-09). Cada parte com banco e dia vira um cartão.
        const partes = pareceLancamento(t) ? [] : t.split(/\s*(?:,|;|\be\b)\s*/i).map((p) => lerCartao(p.replace(/^(sim|tenho|uso)\b\s*/i, ''))).filter((p) => p?.banco && p.dia)
        if (partes.length >= 2) {
          const nomes: string[] = []
          for (const p of partes.slice(0, MAX_CARTOES - (e.cartoes ?? 0))) nomes.push(`${await porCartao(userId, p!.banco!, p!.dia!)} (dia ${p!.dia})`)
          const cartoes = (e.cartoes ?? 0) + nomes.length
          const nota = `Anotei ${nomes.join(' e ')}.`
          if (cartoes >= MAX_CARTOES) return { tratou: true, resposta: juntar(nota, await irPara(userId, e, 'das', { cartoes, cartao: undefined })) }
          await gravar(userId, { ...e, etapa: 'cartao', em: agoraIso(), voltas: 0, cartoes, cartao: undefined })
          return { tratou: true, resposta: juntar(nota, 'Tem outro cartão?') }
        }
        const l = pareceLancamento(t) ? null : lerCartao(t)
        if (l?.banco) {
          banco = l.banco
          dia = l.dia
        } else {
          const r = await entender(userId, e, t)
          uso = r.uso
          if (!r.d || !r.d.eh_resposta) return naoTratou(uso)
          if (r.d.pular || (r.d.sim_nao === 'nao' && !r.d.cartao_banco)) return { tratou: true, resposta: await irPara(userId, e, 'das', { cartao: undefined }), uso }
          banco = r.d.cartao_banco ? nomeDoBanco(r.d.cartao_banco) ?? lerBanco(r.d.cartao_banco) : null
          dia = r.d.cartao_dia
          if (!banco) return r.d.sim_nao === 'sim' ? { tratou: true, resposta: 'Boa! De qual banco é o cartão, e que dia vence a fatura?', uso } : naoTratou(uso)
        }
        // "nubank e inter" sem o dia: pergunta o dia de um, depois o do outro (o Inter sumia).
        const fila = dia === null && !uso ? t.split(/\s*(?:,|;|\be\b)\s*/i).map((p) => nomeDoBanco(p)).filter((b): b is string => !!b && b !== banco) : []
        if (dia === null) return { tratou: true, resposta: await irPara(userId, e, 'cartao_dia', { cartao: banco, cartaoFila: fila.length ? fila : undefined }), uso }
      }
      const nome = await porCartao(userId, banco!, dia!)
      const cartoes = (e.cartoes ?? 0) + 1
      const nota = `Anotei o ${nome}, com a fatura vencendo todo dia ${dia}.`
      const [prox, ...resto] = e.cartaoFila ?? []
      if (prox && cartoes < MAX_CARTOES) return { tratou: true, resposta: juntar(nota, await irPara(userId, e, 'cartao_dia', { cartoes, cartao: prox, cartaoFila: resto.length ? resto : undefined })), uso }
      if (cartoes >= MAX_CARTOES) return { tratou: true, resposta: juntar(nota, await irPara(userId, e, 'das', { cartoes, cartao: undefined })), uso }
      await gravar(userId, { ...e, etapa: 'cartao', em: agoraIso(), voltas: 0, cartoes, cartao: undefined })
      return { tratou: true, resposta: juntar(nota, 'Tem outro cartão?'), uso }
    }
    case 'das': {
      const n = norm(t)
      // "Você é MEI?" vem antes do lembrete (pedido do Arthur, 2026-12-10): quem não é MEI não ouve falar de DAS.
      const souMei = /^(sim )?(sou|tenho)\b/.test(n) && !/\bnao\b/.test(n)
      const naoSou = /^(nao|n)( sou| tenho)( mei)?( nao)?$|^(nao sou|ainda nao|nao ainda|sou clt|so clt)$/.test(n)
      if (!e.mei && !pulou) {
        // A resposta fica no perfil: o painel e o WhatsApp escondem o limite e o DAS de quem não é MEI (pedido do Arthur, 2026-12-15).
        if (naoSou || ehNao(t)) { await marcarMei(userId, false); return { tratou: true, resposta: await irPara(userId, e, 'fixas') } }
        if (souMei || ehSim(t)) {
          await marcarMei(userId, true)
          const novo = { ...e, mei: true, em: agoraIso(), voltas: 0 }
          // "sou MEI, pode lembrar": já responde as duas.
          if (/\b(lembr\w*|pode|quero)\b/.test(n) && !/\b(nao|precisa)\b/.test(n)) { await porDas(userId); return { tratou: true, resposta: juntar(`Combinado, te lembro do DAS todo dia ${DAS.dia}.`, await irPara(userId, novo, 'fixas')) } }
          await gravar(userId, novo)
          return { tratou: true, resposta: pergunta(novo) }
        }
      }
      let sim = ehSim(t) || (e.mei === true && /^(quero|pode|pode lembrar|lembra|sim lembra)$/.test(n))
      let nao = pulou || ehNao(t)
      let uso: Uso | null = null
      // Só o "não" dito é "não sou MEI": pular ("depois eu vejo") deixa sem resposta, e o painel pergunta depois.
      let disseNao = false
      if (!sim && !nao) {
        const r = await entender(userId, e, t)
        uso = r.uso
        if (!r.d || !r.d.eh_resposta) return naoTratou(uso)
        sim = r.d.sim_nao === 'sim'
        disseNao = r.d.sim_nao === 'nao' && !r.d.pular
        nao = r.d.pular || r.d.sim_nao === 'nao'
        if (!sim && !nao) return naoTratou(uso)
      }
      if (disseNao && !e.mei) await marcarMei(userId, false)
      if (nao) return { tratou: true, resposta: await irPara(userId, e, 'fixas'), uso }
      // A IA leu "sim" para "Você é MEI?": é o sim do MEI, o lembrete ainda vai ser perguntado.
      if (!e.mei) { await marcarMei(userId, true); const novo = { ...e, mei: true, em: agoraIso(), voltas: 0 }; await gravar(userId, novo); return { tratou: true, resposta: pergunta(novo), uso } }
      await porDas(userId)
      return { tratou: true, resposta: juntar(`Combinado, te lembro do DAS todo dia ${DAS.dia}.`, await irPara(userId, e, 'fixas')), uso }
    }
    case 'fixas': {
      if (pulou || ehPronto(t) || ehNao(t)) return { tratou: true, resposta: await irPara(userId, e, 'fim') }
      if (ehSim(t)) return { tratou: true, resposta: 'Manda, uma por vez, tipo "internet 90 dia 25".' }
      // "água varia" caía em "não sei te ajudar"; "netflix 55" virava gasto de hoje e encerrava (caça a erros, 2026-12-09).
      if (/\b(varia|variavel|muda|depende)\b/.test(norm(t)) && !/\d/.test(t)) return { tratou: true, resposta: `Conta que muda de valor fica de fora das fixas: quando ela chegar, me manda tipo "água 80 vence dia 10" que eu anoto e te aviso. ${MAIS_FIXA}` }
      // Conta fixa aos pedaços (pedido do Arthur, 2026-12-10): "aluguel" // "1000" // "dia 18" mandados devagar. Guarda o que veio e,
      // quando tem nome, valor e dia, entrega a frase inteira para o fluxo normal anotar.
      const n = norm(t)
      // "Sim já paguei" (conversa real) não é nome de conta: palavra de resposta ou verbo fica de fora.
      const soNome = /^[a-zà-ú][a-zà-ú ]{2,30}$/i.test(t) && t.split(/\s+/).length <= 3 && !ehSim(t) && !despedidaDe(t) && !pareceDuvida(t) && !pareceLancamento(t)
        && !/\b(sim|nao|ja|ok|tudo|isso|so|mais|nenhuma?|pag\w*|receb\w*|tenho|tem|acho|sei|depois|agora|quero|pronto|acabou)\b/.test(n)
      const soValor = valorNaFrase(t) !== null && /^(r\$\s*)?[\d.,]+(\s*(reais|real|conto|contos))?$/.test(n)
      const soDia = /^(todo )?dia \d{1,2}$|^(vence|vence dia|vencimento|venc) \d{1,2}$/.test(n) || (/^\d{1,2}$/.test(n) && !!e.fixaParcial && valorNaFrase(e.fixaParcial) !== null)
      if (e.fixaParcial && (soValor || soDia || soNome)) {
        const junto = `${e.fixaParcial} ${soDia && /^\d+$/.test(n) ? `dia ${n}` : t}`
        const temValor = valorNaFrase(junto.replace(/\bdia \d{1,2}\b/gi, ' ')) !== null
        if (temValor && /\bdia \d{1,2}\b|\bvenc\w* \d{1,2}\b/i.test(junto)) {
          await gravar(userId, { ...e, fixaParcial: undefined, em: agoraIso() })
          return { tratou: false, resposta: '', textoJunto: junto }
        }
        await gravar(userId, { ...e, fixaParcial: junto, em: agoraIso() })
        return { tratou: true, resposta: temValor ? 'E vence que dia?' : 'E quanto é todo mês?' }
      }
      if (soNome && !ehNao(t) && !ehPronto(t)) {
        await gravar(userId, { ...e, fixaParcial: t, em: agoraIso() })
        return { tratou: true, resposta: `${maiuscula(t)}: quanto é e que dia vence?` }
      }
      const semDia = /^([a-zà-ú][a-zà-ú ]{1,30}?)\s+(?:r\$\s*)?(\d[\d.,]*)(?:\s*reais)?$/i.exec(t.trim())
      if (semDia && !pareceLancamento(t) && valorNaFrase(t) !== null) {
        await gravar(userId, { ...e, fixaParcial: t, em: agoraIso() })
        return { tratou: true, resposta: `${maiuscula(semDia[1].trim())} de ${real(valorNaFrase(t)!)} todo mês? Me diz o dia que vence, tipo "${semDia[1].trim().toLowerCase()} ${semDia[2]} dia 10".` }
      }
      return NAO_TRATOU
    }
    default:
      return NAO_TRATOU
  }
}

/** CONFIGURAR (ou /ajustes): reabre a configuração onde parou; quem já terminou ou nunca fez começa do ramo. null = recurso desligado ou sem coluna. */
export async function retomar(userId: string): Promise<string | null> {
  if (!ligado() || semColuna()) return null
  const r = await sb.from('perfis').select('config_whats').eq('id', userId).maybeSingle()
  if (r.error) return null
  const antes = (r.data as { config_whats?: EstadoConfig | null } | null)?.config_whats ?? null
  const agora = agoraIso()
  // Parou no meio (ou pediu para parar): volta de onde estava.
  const meio = antes?.etapa && antes.etapa !== 'fim' ? antes.etapa : antes?.pausadaEm
  if (meio) {
    const e: EstadoConfig = { bancos: 0, cartoes: 0, saldoFixado: {}, ...antes!, ...(meio === 'novo' ? SEM_AJUSTE : {}), etapa: meio, em: agora, inicio: agora, voltas: 0, pausadaEm: undefined }
    await gravar(userId, e)
    return juntar('Bora!', await perguntaViva(userId, e))
  }
  // Já configurou (pela conversa ou pelo site): pergunta o que tem de novo, sem refazer tudo. Sem nada ainda: começa do zero.
  const p = await sb.from('perfis').select('onboarding_feito').eq('id', userId).maybeSingle()
  const feito = antes?.etapa === 'fim' || (p.data as { onboarding_feito?: boolean } | null)?.onboarding_feito === true
  const e: EstadoConfig = { saldoFixado: {}, ...(antes ?? {}), bancos: 0, cartoes: 0, etapa: feito ? 'novo' : 'ramo', em: agora, inicio: agora, voltas: 0, pausadaEm: undefined, avulso: undefined, fixasFeitas: undefined, ...SEM_AJUSTE }
  await gravar(userId, e)
  return juntar('Bora!', pergunta(e))
}

/** Cria o cartão (se ainda não existe com esse nome), pago pela conta principal. Devolve o nome. */
async function porCartao(userId: string, banco: string, dia: number): Promise<string> {
  const cs = await bancosDe(userId)
  const paga = cs.find((c) => c.tipo === 'banco' && c.padrao) ?? cs.find((c) => c.tipo === 'banco')
  const nome = banco.toLowerCase().startsWith('cartão') ? banco : `Cartão ${banco}`
  if (!cs.some((c) => c.tipo === 'cartao' && c.nome.toLowerCase() === nome.toLowerCase())) {
    const novo = { user_id: userId, id: id('k'), nome, tipo: 'cartao', saldo_inicial: 0, padrao: false, fechamento: fechamentoDe(dia), vencimento: dia, conta_pagamento_id: paga?.id ?? null }
    falhou((await sb.from('carteiras').insert(novo)).error, 'config: cartão')
  }
  return nome
}

/** O DAS como conta fixa, com as contas dos próximos vencimentos (como o cadastro do site fazia). Não duplica. */
async function porDas(userId: string) {
  const ja = await sb.from('fixas').select('id').eq('user_id', userId).eq('das', true).limit(1)
  falhou(ja.error, 'config: DAS existente')
  if (ja.data?.length) return
  const fid = id('fx')
  falhou((await sb.from('fixas').insert({ user_id: userId, id: fid, descricao: DAS.descricao, valor: DAS.valor, dia: DAS.dia, categoria_id: 'impostos', das: true })).error, 'config: DAS')
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
  const contas = []
  for (let k = 0; k < 4 && contas.length < 3; k++) {
    const venc = vencimentoNoMes(somaMeses(hoje.slice(0, 7), k), DAS.dia)
    if (venc < hoje) continue
    contas.push({ user_id: userId, id: id('c'), tipo: 'pagar', descricao: DAS.descricao, valor: DAS.valor, vencimento: venc, status: 'aberta', categoria_id: 'impostos', fixa_id: fid, das: true })
  }
  falhou((await sb.from('contas').insert(contas)).error, 'config: contas do DAS')
}

/**
 * Print da tela de saldo durante a configuração (etapas banco, saldo e mais um banco): põe o banco e o saldo de uma vez.
 * Devolve null se a etapa não é de banco (o fluxo normal responde).
 */
export async function responderPrintSaldo(userId: string, e: EstadoConfig, banco: string | null | undefined, saldo: number | null | undefined): Promise<RespostaConfig | null> {
  if (e.etapa !== 'banco' && e.etapa !== 'saldo' && e.etapa !== 'mais_banco') return null
  if (typeof saldo !== 'number') return { tratou: true, resposta: `Vi a tela do banco, mas não deu pra ler o saldo. ${pergunta(e)}` }
  let conta: { id: string; nome: string } | null = null
  const nome = banco ? lerBanco(banco) : null
  if (e.etapa === 'saldo' && e.carteira) {
    const cs = await bancosDe(userId)
    conta = cs.find((c) => c.id === e.carteira) ?? null
  }
  if (!conta) {
    if (!nome) return { tratou: true, resposta: `Vi o saldo de ${real(saldo)}, mas não consegui ler de qual banco é. Me diz o nome do banco, tipo Nubank.` }
    conta = await porBanco(userId, nome, 'banco')
  }
  await porSaldo(userId, conta.id, saldo)
  const fixado = { ...(e.saldoFixado ?? {}), [conta.id]: saldo }
  const bancos = e.etapa === 'saldo' ? (e.bancos ?? 1) : (e.bancos ?? 0) + 1
  const seguinte = depoisDasContas('banco', bancos)
  const nota = `Li o print: ${conta.nome}, com ${real(saldo)} de saldo. Anotado.`
  return { tratou: true, resposta: juntar(nota, await irPara(userId, e, seguinte, { saldoFixado: fixado, bancos, carteira: undefined })) }
}

/**
 * Depois de uma mensagem que NÃO era resposta da configuração: o que dizer a mais.
 * - Nas contas de todo mês, conta fixa nova recebe "mais alguma?" (não conta como pergunta ignorada).
 * - Fora isso, a pergunta da etapa volta no fim, no máximo 2 vezes; depois a etapa é pulada.
 * - Se a mensagem deixou pergunta própria em aberto, ou a fila de perguntas falou, a configuração espera a vez.
 */
export async function depoisDaMensagem(userId: string, lido: EstadoConfig, criouFixa: boolean): Promise<string> {
  // Relê: a mensagem pode ter mudado o estado no meio (extrato importado na configuração põe o saldo e avança a etapa).
  const e = (await configAtiva(userId)) ?? null
  if (!e) return ''
  void lido
  if (e.etapa === 'fixas' && criouFixa) {
    await gravar(userId, { ...e, em: agoraIso(), voltas: 0, fixasFeitas: (e.fixasFeitas ?? 0) + 1 })
    return MAIS_FIXA
  }
  // Já mandou contas de todo mês e falou de outra coisa: encerra. Repetir "Última coisa: quais contas chegam todo mês?" a quem já mandou
  // aluguel e internet irritou cliente real (Rodrigo, 2026-12-09: "Já falei cacete por que pergunta de novo?").
  if (e.etapa === 'fixas' && e.fixasFeitas) return irPara(userId, e, 'fim')
  const voltas = (e.voltas ?? 0) + 1
  if (voltas > MAX_VOLTAS) {
    const ordem: Etapa[] = ['ramo', 'banco', 'saldo', 'mais_banco', 'principal', 'reserva', 'especie', 'cartao', 'das', 'fixas', 'fim']
    const atual = e.etapa === 'ocupacao' ? 'ramo' : e.etapa === 'cartao_dia' ? 'cartao' : e.etapa === 'banco_confirma' ? (e.voltaPara ?? 'banco') : e.etapa
    const prox = atual === 'novo' ? 'fim' : atual === 'saldo' ? depoisDasContas(e.grupo, e.bancos ?? 0) : ordem[Math.min(ordem.indexOf(atual) + 1, ordem.length - 1)]
    return irPara(userId, e, prox, { ...SEM_AJUSTE, cartao: undefined })
  }
  await gravar(userId, { ...e, voltas })
  const cs = e.etapa === 'saldo' && e.carteira ? (await bancosDe(userId)).find((c) => c.id === e.carteira) : undefined
  return perguntaViva(userId, e, cs?.nome)
}

/**
 * O saldo de hoje vindo do extrato: só para conta cujo saldo ainda não foi posto e que não tinha lançamento antes deste extrato. Se a conta é a
 * genérica ("Conta do banco") e o extrato diz o banco, ela ganha o nome dele, e a configuração avança da etapa do banco para "mais algum banco?".
 */
async function saldoPeloExtrato(userId: string, e: EstadoConfig, lancamentos: string[], saldoFinal: number, banco: string | null): Promise<string | null> {
  const r = await sb.from('lancamentos').select('id,tipo,valor,carteira_id').eq('user_id', userId).in('id', lancamentos)
  falhou(r.error, 'config: lançamentos do extrato')
  const linhas = (r.data ?? []) as { id: string; tipo: string; valor: number; carteira_id: string }[]
  const carteira = linhas[0]?.carteira_id
  if (!carteira || linhas.some((l) => l.carteira_id !== carteira) || typeof e.saldoFixado?.[carteira] === 'number') return null
  const outros = await sb.from('lancamentos').select('id').eq('user_id', userId).eq('carteira_id', carteira).not('id', 'in', `(${lancamentos.map((x) => `"${x}"`).join(',')})`).limit(1)
  falhou(outros.error, 'config: lançamentos anteriores')
  if (outros.data?.length) return null
  const liquido = linhas.reduce((s, l) => s + Number(l.valor) * (l.tipo === 'entrada' ? 1 : l.tipo === 'saida' ? -1 : 0), 0)
  const inicial = Math.round((saldoFinal - liquido) * 100) / 100
  falhou((await sb.from('carteiras').update({ saldo_inicial: inicial }).eq('user_id', userId).eq('id', carteira)).error, 'config: saldo pelo extrato')
  const saldoFixado = { ...(e.saldoFixado ?? {}), [carteira]: saldoFinal }
  let extra: Partial<EstadoConfig> = { saldoFixado }
  const nome = banco ? lerBanco(banco) : null
  if (nome && bancoConhecido(banco!)) {
    const cs = await bancosDe(userId)
    const c = cs.find((x) => x.id === carteira)
    if (c && c.nome === 'Conta do banco') falhou((await sb.from('carteiras').update({ nome }).eq('user_id', userId).eq('id', carteira)).error, 'config: nome pelo extrato')
  }
  // Estava esperando o banco ou o saldo desta conta: os dois vieram do extrato, então a configuração segue para "mais algum banco?".
  if (e.etapa === 'banco' || (e.etapa === 'saldo' && (!e.carteira || e.carteira === carteira))) {
    extra = { ...extra, etapa: (e.bancos ?? 0) + 1 >= MAX_BANCOS ? 'cartao' : 'mais_banco', bancos: (e.bancos ?? 0) + (e.etapa === 'banco' ? 1 : 0), carteira: undefined, voltas: 0 }
  }
  await gravar(userId, { ...e, ...extra, em: new Date().toISOString() })
  return carteira
}

/**
 * Extrato importado DURANTE a configuração numa conta cujo saldo foi posto aqui: o saldo já contém o que o extrato trouxe. Sem isto, o histórico
 * somaria em dobro (saldo de hoje + o que entrou e saiu até hoje). O saldo inicial é corrigido pelo líquido importado, e o saldo de hoje fica o lido.
 */
export async function corrigirSaldoImportado(userId: string, e: EstadoConfig | null, lancamentos: string[], extrato: { saldo?: number | null; banco?: string | null } = {}): Promise<void> {
  if (!e || !lancamentos.length) return
  // Extrato ANTES do saldo (a pessoa manda o extrato na etapa do banco): o saldo final do extrato é o saldo de hoje. Sem isto a conta ficava só com
  // o líquido do extrato (muitas vezes negativo), e o saldo dito depois era recusado porque a conta "já tem lançamento".
  const acertada = typeof extrato.saldo === 'number' ? await saldoPeloExtrato(userId, e, lancamentos, extrato.saldo, extrato.banco ?? null) : null
  const atual = (await configAtiva(userId)) ?? e
  const fixado = { ...(atual.saldoFixado ?? {}) }
  for (const k of Object.keys(e.saldoFixado ?? {})) if (!(k in fixado)) fixado[k] = e.saldoFixado![k]
  // A conta cujo saldo acabou de ser posto pelo próprio extrato já está certa: não corrige de novo.
  if (acertada) delete fixado[acertada]
  if (!Object.keys(fixado).length) return
  const r = await sb.from('lancamentos').select('id,tipo,valor,carteira_id').eq('user_id', userId).in('id', lancamentos)
  falhou(r.error, 'config: lançamentos importados')
  const liquido = new Map<string, number>()
  for (const l of (r.data ?? []) as { tipo: string; valor: number; carteira_id: string }[]) {
    if (!(l.carteira_id in fixado)) continue
    const v = Number(l.valor) * (l.tipo === 'entrada' ? 1 : l.tipo === 'saida' ? -1 : 0)
    liquido.set(l.carteira_id, (liquido.get(l.carteira_id) ?? 0) + v)
  }
  for (const [carteira, v] of liquido) {
    if (!v) continue
    // Cumulativo: cada extrato importado tira o que trouxe, para dois extratos da mesma conta não se anularem.
    const atual = await sb.from('carteiras').select('saldo_inicial').eq('user_id', userId).eq('id', carteira).maybeSingle()
    falhou(atual.error, 'config: saldo da conta')
    const novo = Math.round((Number((atual.data as { saldo_inicial?: number } | null)?.saldo_inicial ?? fixado[carteira]) - v) * 100) / 100
    falhou((await sb.from('carteiras').update({ saldo_inicial: novo }).eq('user_id', userId).eq('id', carteira)).error, 'config: saldo depois do extrato')
  }
}
