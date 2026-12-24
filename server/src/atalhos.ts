/**
 * Atalhos de código para mensagens que não precisam de IA e que a IA costuma errar. Decididos por regex, antes da
 * interpretação: custam zero e têm resposta certa.
 *
 *  - "apaga tudo": pedido destrutivo. A Granninha só desfaz o ÚLTIMO registro, então diz isso e aponta o painel,
 *    em vez de responder "não tem nada para desfazer" ou, pior, desfazer o último sem a pessoa ter pedido só isso.
 *  - número sozinho ("150", "R$ 1.250,50"): é o valor de alguma coisa. Vai perguntar "de quê? entrou ou saiu?", e
 *    não responder "isso eu não sei te ajudar".
 */
/** "desfaz o primeiro", "apaga o anterior", "o outro": não é o último, então tem que perguntar qual (provocação de 2026-12-07 desfez o último). */
export const desfazerOutro = (texto: string) => /\b(primeir[oa]|anterior|penultim[oa]|outr[oa]|de antes|do meio|segund[oa]|terceir[oa])\b/.test(norm(texto))

/** "gastei", "paguei" ou "recebi" sozinho (rajada picada ou mensagem cortada): devolve o verbo, para perguntar quanto e de quê. */
export function verboSozinho(texto: string): string | null {
  const m = /^(gastei|paguei|recebi|comprei|vendi|ganhei|entrou|saiu|caiu)( um| uma| uns| umas)?( dinheiro| grana| valor| um pix| pix)?$/.exec(norm(texto))
  return m ? m[1] : null
}

/** Reclamação curta sem dizer o quê ("tá errado isso", "isso não funciona"): antes virava saudação ("Tô por aqui"). */
export function reclamacao(texto: string): 'errado' | 'nao_funciona' | 'repetiu' | null {
  // "Já cadastrei, por que está perguntando novamente?" (Rodrigo, 2026-12-09) caía em "Isso aí eu não sei te ajudar".
  // Sem número: "já mandei 50 pro fornecedor" é lançamento, não queixa.
  if (!/\d/.test(texto) && /\b(perguntando|pergunta|perguntou|repetindo|repete) (de novo|novamente|outra vez|toda hora)|\bja (falei|cadastrei|mandei|respondi|disse|coloquei|passei)\b/.test(norm(texto))) return 'repetiu'
  const t = norm(texto).replace(/\b(isso|isto|ai|aqui|ae|tudo|ne|mano|cara|pô|po)\b/g, ' ').replace(/\s+/g, ' ').trim()
  if (/^(ta|esta|tá|ficou|saiu|veio)? ?(errad[oa]|erro)$|^(voce|vc|tu) (errou|anotou errado)$|^errou$|^anotou errado$/.test(t)) return 'errado'
  if (/^(nao|n) (ta |esta )?(funciona|funcionando|deu certo|presta)$|^(bugou|travou|ta bugado|deu erro|nada funciona)$/.test(t)) return 'nao_funciona'
  return null
}

/** Data que não existe no calendário ("dia 31/02", "dia 32"): devolve como a pessoa escreveu, para pedir a certa. null se não há ou se existe. */
export function dataImpossivel(texto: string): string | null {
  // Só junta dia e mês quando a pessoa escreveu "/" ou "-" entre eles: "paguei dia 20, 50 de luz" não é a data "20/50".
  const m = /\bdia (\d{1,2})(?:[/-](\d{1,2}))?\b/.exec(texto.toLowerCase())
  if (!m) return null
  const dia = Number(m[1])
  const mes = m[2] ? Number(m[2]) : null
  // Ano bissexto para o 29/02 não virar falso alarme.
  const ok = dia >= 1 && (mes === null ? dia <= 31 : mes >= 1 && mes <= 12 && dia <= new Date(Date.UTC(2024, mes, 0)).getUTCDate())
  return ok ? null : m[2] ? `${m[1]}/${m[2]}` : `dia ${m[1]}`
}

/** Com um registro esperando resposta: "desfaz", "apaga", "esquece", "cancela", "deixa pra lá", "não anota" largam o registro. */
export const largarPergunta = (texto: string) => /^(desfa[zc]\w*|apag\w*|esquec\w*|cancel\w*|deixa pra la|nao anota|tira (isso|esse|essa))\b/.test(norm(texto))

/** O texto guardado da mensagem, para mostrar: só a primeira linha (a resposta a uma pergunta vem colada embaixo, "(resposta para ...)"). */
export const textoParaMostrar = (t: string) => t.split('\n')[0].slice(0, 120)

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()

const VERBO_APAGAR = '(apaga|apague|apagar|limpa|limpe|limpar|zera|zere|zerar|deleta|delete|deletar|exclui|exclua|excluir|remove|remova|remover)'

/** "apaga tudo", "limpa todos os lançamentos", "zera tudo": pedido de apagar mais do que o último registro. */
export function ehApagarTudo(texto: string): boolean {
  if (texto.length > 70) return false
  const t = norm(texto)
  const re = new RegExp(`^${VERBO_APAGAR} (tudo|tudo isso|geral|todos|todas|todos os (meus )?(lancamentos|registros)|(meus|os) (lancamentos|registros)|tudo que (eu )?(lancei|anotei|registrei))( por favor| pf)?$`)
  return re.test(t)
}

/** Resposta à pergunta "dar baixa na conta ou anotar como outro gasto?": 1 dá baixa, 2 anota à parte. */
export function respostaBaixa(texto: string): 'baixa' | 'novo' | null {
  const t = norm(texto)
  if (/^(1|sim|s|dar baixa|baixa|pode|a conta|e a conta)$/.test(t)) return 'baixa'
  if (/^(2|nao|n|outro|outro gasto|outro recebimento|novo|deixa aberta|deixa a conta aberta)$/.test(t)) return 'novo'
  return null
}

/** Mensagem que é só um valor ("150", "R$ 1.250,50", "20 reais", "50 conto"): devolve o número, ou null. */
export function valorSozinho(texto: string): number | null {
  const t = texto.trim().toLowerCase().replace(/\s+/g, ' ')
  const m = /^(?:r\$\s?)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\s*(?:reais|real|conto|contos|pila|pilas)?$/.exec(t)
  if (!m) return null
  const v = Number(m[1].replace(/\./g, '') + (m[2] ? `.${m[2]}` : ''))
  // "1", "2", "3" soltos são quase sempre resposta de uma lista de opções: só viram valor com "reais" ou "R$", ou a partir de 10.
  const comMoeda = /r\$|reais|real|conto|pila/.test(t)
  if (!comMoeda && !m[2] && v < 10) return null
  return v > 0 && v < 10_000_000 ? v : null
}
