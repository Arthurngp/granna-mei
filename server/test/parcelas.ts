/**
 * Compra parcelada pelo WhatsApp, de ponta a ponta (banco e IA falsos): cada parcela com o centavo certo e a soma igual ao total.
 * Caso de origem (auditoria de 14/12/2026, A20): 349,90 em 10x saía 9x de 34,98 e a última de 35,08, porque 349,9 / 10 em ponto flutuante
 * é 34,98999... e o arredondamento para baixo comia um centavo. Os valores esperados são escritos à mão.
 *   npx tsx test/parcelas.ts
 */
import assert from 'node:assert/strict'
import { acao, acoes, caso, E, fim, ia, lancsU1, msg, semear, U1 } from './_falsos.ts'

const compra = (valor: number, parcelas: number, cartao: boolean) =>
  acoes(acao({ tipo_acao: 'parcelado', descricao: 'Cadeira', valor, parcelas, categoria_id: 'material', meio: cartao ? 'credito' : 'boleto', carteira_id: cartao ? 'cartao' : null }))
const valores = (l: Record<string, unknown>[]) => l.map((x) => Number(x.valor))
const soma = (v: number[]) => Math.round(v.reduce((s, x) => s + x * 100, 0)) / 100
const contasU1 = () => E.tabelas.contas.filter((c) => c.user_id === U1 && c.descricao === 'Cadeira')

// [total, n, parcela que a pessoa lê, valor de cada parcela na ordem]
const CASOS: [number, number, string, number[]][] = [
  [349.9, 10, '34,99', Array(10).fill(34.99)],
  [5.75, 5, '1,15', Array(5).fill(1.15)],
  [100, 3, '33,33', [33.33, 33.33, 33.34]],
  [0.29, 3, '0,09', [0.09, 0.09, 0.11]],
  [1200, 4, '300,00', Array(4).fill(300)],
]

for (const cartao of [true, false]) {
  for (const [total, n, parcela, esperado] of CASOS) {
    await caso(`${cartao ? 'cartão' : 'boleto'}: ${total} em ${n}x dá ${esperado.join(' + ')}`, async () => {
      semear()
      ia.regras = [[/comprei cadeira/, compra(total, n, cartao)]]
      const r = await msg(`comprei cadeira ${total.toFixed(2).replace('.', ',')} em ${n}x`)
      assert.match(r, new RegExp(`em ${n}x de R\\$ ${parcela}(?!\\d)`), r)
      const linhas = cartao ? lancsU1().filter((l) => l.tipo === 'compra_cartao') : contasU1()
      linhas.sort((a, b) => Number(a.parcela_n) - Number(b.parcela_n))
      assert.deepEqual(valores(linhas), esperado)
      assert.equal(soma(valores(linhas)), total, 'a soma das parcelas é o total')
    })
  }
}

fim()
