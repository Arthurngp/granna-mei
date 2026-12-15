/**
 * O que o painel grava no banco quando muda uma lista (carteiras, categorias, fixas, contas, lançamentos). Arquivo puro, sem banco
 * nem import.meta.env, para o teste do servidor rodar a lógica de verdade (server/test/painel-diferenca.ts).
 *
 * Linha que já existia vai SÓ com as colunas que o painel mudou. Antes ia a linha inteira, e a cópia velha da tela desfazia o que
 * a Granninha gravou pelo WhatsApp na mesma linha enquanto o painel estava aberto (conta paga voltava a aberta; auditoria A4).
 */
import type { Carteira, Categoria, Conta, Fixa, Lancamento } from './tipos'

export type Linha = Record<string, unknown>

export const paraCarteira = (c: Carteira): Linha => ({
  id: c.id, nome: c.nome, tipo: c.tipo, saldo_inicial: c.saldoInicial, padrao: c.padrao,
  fechamento: c.tipo === 'cartao' ? c.fechamento ?? null : null, vencimento: c.tipo === 'cartao' ? c.vencimento ?? null : null,
  conta_pagamento_id: c.tipo === 'cartao' ? c.contaPagamentoId ?? null : null, limite: c.tipo === 'cartao' ? c.limite ?? null : null,
})

export const paraCategoria = (c: Categoria): Linha => ({ id: c.id, nome: c.nome, tipo: c.tipo, cor: c.cor, natureza: c.natureza ?? null, pessoal: !!c.pessoal })

// anexo_path fica de fora de propósito: quem anexa comprovante é o servidor, e o painel não pode apagar o caminho.
export const paraLancamento = (l: Lancamento): Linha => ({
  id: l.id, tipo: l.tipo, valor: l.valor, descricao: l.descricao, categoria_id: l.categoriaId ?? null, carteira_id: l.carteiraId,
  carteira_destino_id: l.carteiraDestinoId ?? null, data: l.data, hora: l.hora, origem: l.origem, pessoal: !!l.pessoal,
  fatura: l.fatura ?? null, parcela_n: l.parcela?.n ?? null, parcela_total: l.parcela?.total ?? null,
})

export const paraFixa = (f: Fixa): Linha => ({ id: f.id, descricao: f.descricao, valor: f.valor, dia: f.dia, categoria_id: f.categoriaId ?? null, das: !!f.das })

export const paraConta = (c: Conta): Linha => ({
  id: c.id, tipo: c.tipo, descricao: c.descricao, valor: c.valor, vencimento: c.vencimento, status: c.status, categoria_id: c.categoriaId ?? null,
  fixa_id: c.fixaId ?? null, parcela_n: c.parcela?.n ?? null, parcela_total: c.parcela?.total ?? null, das: !!c.das, pago_em: c.pagoEm ?? null, lancamento_id: c.lancId ?? null,
})

/** Linhas que receberam a MESMA mudança vão numa chamada só (ex.: trocar a carteira de vários lançamentos). */
export interface Grupo {
  muda: Linha
  ids: string[]
  /** Valor que a coluna de guarda tinha quando o painel leu a linha: a gravação só vale se ainda estiver assim. */
  guarda?: unknown
}
export interface Plano {
  novas: Linha[]
  grupos: Grupo[]
  sumiu: string[]
}
export interface Regra<T> {
  para: (x: T) => Linha
  /** Coluna que o WhatsApp também muda e que decide o resto (status da conta): se mudou no banco, nada é gravado. */
  guarda?: string
  /** Grava a linha toda sempre que o item muda na tela, como era antes. */
  inteira?: boolean
}

/** Como cada lista vai para o banco, na ordem de gravação. Contas antes dos lançamentos: pagar uma conta que o WhatsApp já pagou
 * para na guarda, antes de criar o lançamento em dobro (lancamento_id é texto, sem chave estrangeira). */
export const GRAVACAO = {
  carteiras: { para: paraCarteira } as Regra<Carteira>,
  // Inteiras: com a tabela vazia, o carregar mostra as categorias padrão, que só passam a existir no banco quando o painel grava.
  categorias: { para: paraCategoria, inteira: true } as Regra<Categoria>,
  fixas: { para: paraFixa } as Regra<Fixa>,
  contas: { para: paraConta, guarda: 'status' } as Regra<Conta>,
  lancamentos: { para: paraLancamento } as Regra<Lancamento>,
}

/** A linha mudou ou sumiu no banco (pelo WhatsApp) depois que o painel leu: o painel recarrega e avisa. */
export class ErroConflito extends Error {
  constructor(public tabela: string) {
    super(`${tabela}: mudou no banco enquanto o painel estava aberto`)
  }
}

/**
 * As linhas que não bateram a guarda já têm no banco exatamente o que o painel ia gravar: foi este painel que gravou e a rede caiu antes
 * do resto (a conta paga foi, o lançamento não). Mandar de novo a mesma diferença não é conflito com o WhatsApp.
 */
export const jaGravado = (noBanco: Linha[], ids: string[], muda: Linha) =>
  ids.every((id) => {
    const l = noBanco.find((x) => x.id === id)
    return !!l && Object.entries(muda).every(([k, v]) => String(l[k] ?? '') === String(v ?? ''))
  })

/** A gravação nem chegou ao banco (sem internet, rede caiu, tempo esgotado): o painel guarda a mudança e manda de novo depois. */
export class ErroRede extends Error {}

/** O supabase-js devolve a falha de transporte como "<nome do erro do fetch>: ..."; erro do próprio banco nunca começa assim. */
export const ehFalhaDeRede = (mensagem: string) => /^(TypeError|FetchError|AbortError|TimeoutError|AuthRetryableFetchError)\b/.test(mensagem)

export function planoDeGravacao<T extends { id: string }>(antes: T[], depois: T[], regra: Regra<T>): Plano {
  const { para, guarda, inteira } = regra
  const mapaAntes = new Map(antes.map((x) => [x.id, x]))
  const idsDepois = new Set(depois.map((x) => x.id))
  const novas: Linha[] = []
  const grupos = new Map<string, Grupo>()
  for (const x of depois) {
    const velho = mapaAntes.get(x.id)
    if (velho === x) continue
    if (!velho || inteira) {
      novas.push(para(x))
      continue
    }
    const a = para(velho)
    const d = para(x)
    const muda: Linha = {}
    for (const k of Object.keys(d)) if (k !== 'id' && a[k] !== d[k]) muda[k] = d[k]
    if (!Object.keys(muda).length) continue
    const g = guarda ? a[guarda] : undefined
    const chave = JSON.stringify([muda, g ?? null])
    const ja = grupos.get(chave)
    if (ja) ja.ids.push(x.id)
    else grupos.set(chave, guarda ? { muda, ids: [x.id], guarda: g } : { muda, ids: [x.id] })
  }
  return { novas, grupos: [...grupos.values()], sumiu: antes.filter((x) => !idsDepois.has(x.id)).map((x) => x.id) }
}
