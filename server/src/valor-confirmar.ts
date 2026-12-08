/**
 * Valor que pede confirmação antes de anotar (provocação de 2026-12-07): "gastei 9999999 no mercado" virou retirada de R$ 9.999.999,00 sem
 * pergunta nenhuma, e "acho que gastei uns 30 ou 40 no almoço" virou DOIS lançamentos (30 e 40). Funções puras: o banco fica com o chamador.
 */
import type { Acao } from './interpretar.ts'

/** Piso do "valor fora do normal": abaixo disso nunca pergunta, nem para quem ainda não tem histórico. Decisão do Arthur em 2026-12-07. */
export const PISO_VALOR_ALTO = 5000
/** Quantas vezes o maior lançamento que o cliente já fez. */
export const VEZES_DO_MAIOR = 10

/** Acima disto, pergunta antes de anotar: 10 vezes o maior lançamento do cliente, nunca menos que R$ 5.000. */
export const limiteDeValor = (maiorJaAnotado: number) => Math.max(PISO_VALOR_ALTO, VEZES_DO_MAIOR * (Number(maiorJaAnotado) || 0))

/** A primeira ação com valor acima do limite, ou null. */
export function acaoComValorAlto(acoes: Acao[], maiorJaAnotado: number): Acao | null {
  const lim = limiteDeValor(maiorJaAnotado)
  return acoes.find((a) => typeof a.valor === 'number' && a.valor > lim) ?? null
}

const NUM = String.raw`(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)`
const OU = new RegExp(String.raw`(?:r\$\s*)?${NUM}\s*(?:reais|real|conto|contos|pila)?\s+ou\s+(?:uns\s+|umas\s+|talvez\s+)?(?:r\$\s*)?${NUM}`, 'i')
const paraNumero = (s: string) => Number(/,\d{1,2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/\.(?=\d{3}\b)/g, ''))

/** "uns 30 ou 40": os dois valores em dúvida, ou null. "1 ou 2 parcelas" de valores iguais não conta. */
export function doisValoresComOu(texto: string): [number, number] | null {
  const m = OU.exec(texto)
  if (!m) return null
  const a = paraNumero(m[1])
  const b = paraNumero(m[2])
  return a > 0 && b > 0 && a !== b ? [a, b] : null
}
