/**
 * Apagar ou mudar o valor de um lançamento que NÃO é o último, pela conversa (pedido do Arthur, 2026-12-11):
 * "apaga a luz de ontem", "exclui os 50 do mercado", "apaga os gastos de hoje", "muda o valor da luz pra 95".
 *
 * Por que existe: antes, a IA lia esses pedidos como DESFAZER e apagava o ÚLTIMO lançamento, fosse qual fosse
 * (rodada com a IA real, 2026-12-11: "exclui o mercado de ontem" apagou os R$ 200 da Juliana).
 *
 * Regras: procura só nos lançamentos da própria pessoa (90 dias); mostra o que achou e SÓ mexe depois do SIM;
 * no SIM relê do banco e não mexe se mudou; o que foi apagado ou mudado vai nos efeitos, então o DESFAZER volta.
 */
import { falhou, sb } from './banco.ts'
import { norm } from './config-whats.ts'
import { brl, somaDias } from './consultas.ts'
import { ehAssuntoDaConta } from './ajuda.ts'
import { dataDaCorrecao } from './duplicata.ts'
import { numerosDoTexto } from './numeros.ts'

export const JANELA_DIAS = 90
const MAX_LISTA = 8

const APAGAR = /\b(apag[aeo]\w*|exclu[ia]\w*|delet[ae]\w*|remov[ae]\w*|tir[ae]|tirar)\b/
const EDITAR = /\b(mud[ae]|mudar|alter[ae]|alterar|corrig[ei]|corrija|corrigir|troc[ae]|trocar|troque|edit[ae]|editar|ajust[ae]|ajustar)\b/
// Palavras que não dizem QUAL lançamento é. "errei, apaga" e "apaga o último" continuam sendo o DESFAZER de sempre.
const VAZIAS = new Set(
  ('o a os as um uma do da dos das de no na nos nas em com e que eu me pra para por pro favor pf pfv ai la aqui isso isto esse essa esses essas aquele aquela aqueles aquelas ' +
    'lancamento lancamentos registro registros gasto gastos entrada entradas saida saidas compra compras pagamento pagamentos valor valores conta ' +
    'reais real rs conto contos ultimo ultima ultimos ultimas anterior primeiro primeira penultimo outro outra errei errado errada apaga apague apagar exclui exclua excluir ' +
    'deleta delete deletar remove remova remover tira tire tirar desfaz desfazer muda mude mudar altera altere alterar corrige corrija corrigir troca troque trocar edita edite editar ' +
    'ajusta ajuste ajustar pode poderia consegue quero queria preciso fiz anotei lancei registrei agora so todos todas tudo hoje ontem anteontem dia semana mes passada passado ' +
    'nao foi era sim vc voce granninha ja tambem tb mesmo mesma certo certa pix debito credito mil').split(' '),
)

export interface Pedido {
  acao: 'apagar' | 'editar'
  valor?: number
  de?: string
  ate?: string
  palavras: string[]
  varios: boolean
  /** "a entrada de 1,2 mil", "os gastos de hoje": só um lado. */
  tipo?: 'entrada' | 'saida'
  novoValor?: number
}

/** O que a frase diz sobre QUAL lançamento é (valor, dia, palavras). null quando não diz nada concreto. */
export function referenciaDe(texto: string, hoje: string): Omit<Pedido, 'acao' | 'novoValor'> | null {
  const t = norm(texto)
  let de: string | undefined
  let ate: string | undefined
  if (/\b(essa|esta|nessa|nesta) semana\b/.test(t)) {
    const dow = new Date(`${hoje}T12:00:00Z`).getUTCDay()
    de = somaDias(hoje, -((dow + 6) % 7))
    ate = hoje
  } else if (/\b(esse|este|nesse|neste) mes\b/.test(t)) {
    de = `${hoje.slice(0, 8)}01`
    ate = hoje
  } else {
    const d = dataDaCorrecao(texto, hoje)
    if (d) de = ate = d
  }
  // O valor é o número que sobra depois de tirar a data ("dia 10", "10/12").
  const semData = texto.toLowerCase().replace(/\bdia\s+\d{1,2}(\/\d{1,2}(\/\d{2,4})?)?/g, ' ').replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, ' ')
  const valor = numerosDoTexto(semData)[0]
  const palavras = t.replace(/[^a-z ]+/g, ' ').split(' ').filter((w) => w.length >= 3 && !VAZIAS.has(w))
  if (valor === undefined && !de && !palavras.length && !/\b(entradas?|gastos?|saidas?)\b/.test(t)) return null
  // "os 89" é valor, não plural: vários só com todos/esses, "os de hoje" ou substantivo no plural.
  const varios = /\b(todos|todas|esses|essas|gastos|lancamentos|entradas|saidas|compras|pagamentos|registros)\b|\b(os|as) (de|do|da|dessa|desse)\b/.test(t)
  const tipo = /\b(entradas?|recebimentos?|vendas?)\b/.test(t) ? 'entrada' : /\b(gastos?|saidas?|despesas?)\b/.test(t) ? 'saida' : undefined
  return { ...(valor !== undefined ? { valor } : {}), ...(de ? { de, ate } : {}), ...(tipo ? { tipo } : {}), palavras, varios }
}

/** "apaga a luz de ontem" / "muda o valor da luz pra 95": pedido de mexer num lançamento citado. null quando não é. */
export function pedidoDeMexer(texto: string, hoje: string): Pedido | null {
  if (texto.length > 160) return null
  const t = norm(texto)
  // "tirei 500 do caixa" é lançamento, não pedido de apagar; "cancelei a internet" é conta fixa (outro caminho).
  if (/^(paguei|recebi|gastei|comprei|vendi|tirei|transferi|depositei|saquei)\b/.test(t)) return null
  // "exclui minha conta", "cancela meu plano": é a conta da Granninha, vai para a ajuda.
  if (ehAssuntoDaConta(texto) || /\b(minha|meu) (conta|cadastro|assinatura|plano|dados|perfil|numero)\b/.test(t)) return null
  if (EDITAR.test(t)) {
    const m = /^(.*)\b(?:pra|para|por)\s+(r\$\s*)?([\d.,]+\s*(?:mil|k)?)\s*(reais|conto)?\s*$/i.exec(texto.trim())
    const novo = m ? numerosDoTexto(m[3])[0] : undefined
    if (m && novo !== undefined) {
      const ref = referenciaDe(m[1], hoje)
      if (ref) return { acao: 'editar', ...ref, varios: false, novoValor: novo }
    }
    return null
  }
  if (!APAGAR.test(t)) return null
  const ref = referenciaDe(texto, hoje)
  return ref ? { acao: 'apagar', ...ref } : null
}

export interface Achado {
  id: string
  tipo: string
  valor: number
  descricao: string
  data: string
  carteira_id: string
  categoria_id: string | null
  pessoal: boolean
}

/** Procura nos lançamentos da pessoa os que batem com tudo o que ela disse. Mais recentes primeiro. */
export async function procurar(userId: string, p: Pedido, hoje: string): Promise<Achado[]> {
  const de = p.de ?? somaDias(hoje, -JANELA_DIAS)
  const ate = p.ate ?? somaDias(hoje, 62)
  const [l, c, k] = await Promise.all([
    sb.from('lancamentos').select('id,tipo,valor,descricao,data,carteira_id,categoria_id,pessoal,criado_em').eq('user_id', userId).gte('data', de).lte('data', ate).order('data', { ascending: false }).order('criado_em', { ascending: false }).limit(500),
    sb.from('categorias').select('id,nome').eq('user_id', userId),
    sb.from('carteiras').select('id,nome').eq('user_id', userId),
  ])
  falhou(l.error, 'mexer: lançamentos')
  const cat = new Map((c.data ?? []).map((x) => [x.id as string, x.nome as string]))
  const cart = new Map((k.data ?? []).map((x) => [x.id as string, x.nome as string]))
  return ((l.data ?? []) as (Achado & { criado_em: string })[])
    .map((x) => ({ ...x, valor: Number(x.valor) }))
    .filter((x) => p.valor === undefined || Math.abs(x.valor - p.valor) < 0.005)
    .filter((x) => !p.tipo || x.tipo === p.tipo)
    .filter((x) => {
      const onde = norm(`${x.descricao} ${cat.get(x.categoria_id ?? '') ?? ''} ${cart.get(x.carteira_id) ?? ''} ${x.pessoal ? 'retirada' : ''}`)
      // "mercado" acha "Mercado"; "juliana" acha "Recebimento · Juliana". Plural solto ("pães") também.
      return p.palavras.every((w) => onde.includes(w) || (w.length > 4 && w.endsWith('s') && onde.includes(w.slice(0, -1))))
    })
}

export const linhaDe = (x: Pick<Achado, 'data' | 'valor' | 'descricao' | 'tipo'>) =>
  `${x.data.slice(8, 10)}/${x.data.slice(5, 7)} · ${x.tipo === 'entrada' ? 'entrou' : x.tipo === 'saida' ? 'saiu' : 'transferência'} ${brl(x.valor)}${x.descricao ? ` · ${x.descricao}` : ''}`

const NAO_ACHEI = 'Não achei nenhum lançamento com isso nos últimos 90 dias. Me diz o valor ou o dia que eu procuro de novo. Se era o último que eu anotei, manda DESFAZER.'

export type PendenteMexer =
  | { tipo: 'mexer_qual'; acao: Pedido['acao']; opcoes: { id: string; nome: string }[]; pergunta: string; novoValor?: number }
  | { tipo: 'mexer_conf'; acao: Pedido['acao']; ids: string[]; valores: number[]; pergunta: string; novoValor?: number }

/** A pergunta de confirmação (sempre termina em SIM ou NÃO). */
export function perguntaConfirma(acao: Pedido['acao'], achados: Achado[], novoValor?: number): PendenteMexer {
  const lista = achados.map(linhaDe).join('\n')
  const total = achados.reduce((s, x) => s + x.valor, 0)
  const pergunta =
    acao === 'editar'
      ? `Mudo o valor deste de ${brl(achados[0].valor)} para ${brl(novoValor ?? 0)}?\n${lista}\n\n1. Sim, muda\n2. Não, deixa como está\n\nMe manda o número.`
      : achados.length === 1
        ? `Apago este?\n${lista}\n\n1. Sim, apaga\n2. Não, deixa\n\nMe manda o número.`
        : `Apago estes ${achados.length}? Somam ${brl(total)}.\n${lista}\n\n1. Sim, apaga todos\n2. Não, deixa\n\nMe manda o número.`
  return { tipo: 'mexer_conf', acao, ids: achados.map((x) => x.id), valores: achados.map((x) => x.valor), pergunta, ...(novoValor !== undefined ? { novoValor } : {}) }
}

/**
 * Do pedido à primeira resposta: não achou, achou demais, achou um (ou vários, quando pediu vários) e confirma, ou achou alguns e pergunta qual.
 * `pendente` vem preenchido quando a resposta é uma pergunta que fica esperando. Editar sem achar nada devolve null: pode ser conta a pagar
 * ("muda o valor da luz pra 95"), que o caminho de sempre resolve.
 */
export async function responderPedido(userId: string, p: Pedido, hoje: string): Promise<{ resposta: string; pendente?: PendenteMexer } | null> {
  const achados = await procurar(userId, p, hoje)
  if (!achados.length) return p.acao === 'editar' ? null : { resposta: NAO_ACHEI }
  if (achados.length > MAX_LISTA) return { resposta: `Achei ${achados.length} lançamentos com isso. Me diz o valor ou o dia pra eu achar o certo.` }
  if (achados.length === 1 || (p.acao === 'apagar' && p.varios)) {
    const pend = perguntaConfirma(p.acao, p.acao === 'editar' ? achados.slice(0, 1) : achados, p.novoValor)
    return { resposta: pend.pergunta, pendente: pend }
  }
  const opcoes = achados.map((x) => ({ id: x.id, nome: linhaDe(x) }))
  const pergunta = `Achei ${achados.length}. Qual ${p.acao === 'editar' ? 'eu mudo' : 'eu apago'}?\n${opcoes.map((o, i) => `${i + 1}. ${o.nome}`).join('\n')}\n\nMe manda o número.`
  return { resposta: pergunta, pendente: { tipo: 'mexer_qual', acao: p.acao, opcoes, pergunta, ...(p.novoValor !== undefined ? { novoValor: p.novoValor } : {}) } }
}

/** Os lançamentos ainda estão lá, com o mesmo valor? Relido do banco no SIM, só da própria pessoa. */
export async function reler(userId: string, ids: string[], valores: number[]): Promise<Record<string, unknown>[] | null> {
  const { data, error } = await sb.from('lancamentos').select('*').eq('user_id', userId).in('id', ids)
  falhou(error, 'mexer: reler')
  const linhas = (data ?? []) as Record<string, unknown>[]
  if (linhas.length !== ids.length) return null
  for (const [i, id] of ids.entries()) {
    const l = linhas.find((x) => x.id === id)
    if (!l || Math.abs(Number(l.valor) - valores[i]) >= 0.005) return null
  }
  return ids.map((id) => linhas.find((x) => x.id === id)!)
}

/** Apaga de vez. A conta que tinha sido paga por um deles volta a ficar em aberto (como no painel). Devolve o que o DESFAZER precisa. */
export async function apagar(userId: string, linhas: Record<string, unknown>[]) {
  const ids = linhas.map((l) => String(l.id))
  const c = await sb.from('contas').select('id,status,pago_em,lancamento_id').eq('user_id', userId).in('lancamento_id', ids)
  falhou(c.error, 'mexer: contas pagas')
  const desvinculadas = (c.data ?? []) as { id: string; status: string; pago_em: string | null; lancamento_id: string }[]
  if (desvinculadas.length) falhou((await sb.from('contas').update({ status: 'aberta', pago_em: null, lancamento_id: null }).eq('user_id', userId).in('id', desvinculadas.map((x) => x.id))).error, 'mexer: reabrir contas')
  falhou((await sb.from('lancamentos').delete().eq('user_id', userId).in('id', ids)).error, 'mexer: apagar')
  return { apagados: linhas, desvinculadas }
}

export async function mudarValor(userId: string, linha: Record<string, unknown>, novo: number) {
  falhou((await sb.from('lancamentos').update({ valor: novo }).eq('user_id', userId).eq('id', String(linha.id))).error, 'mexer: mudar valor')
  return { editados: [{ id: String(linha.id), valor: Number(linha.valor) }] }
}

/** A escolha na lista ("2") ainda precisa do SIM: relê o escolhido e monta a confirmação. */
export async function confirmarEscolhido(userId: string, id: string, acao: Pedido['acao'], novoValor?: number): Promise<PendenteMexer | null> {
  const { data, error } = await sb.from('lancamentos').select('id,tipo,valor,descricao,data,carteira_id,categoria_id,pessoal').eq('user_id', userId).eq('id', id).maybeSingle()
  falhou(error, 'mexer: escolhido')
  return data ? perguntaConfirma(acao, [{ ...(data as Achado), valor: Number((data as Achado).valor) }], novoValor) : null
}
