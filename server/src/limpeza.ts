/**
 * Prazo de guarda do que chega de número SEM conta (LGPD, política de privacidade, seção "Por quanto tempo").
 *
 * Quem manda mensagem para a Granninha sem ter conta fica gravado em `mensagens` (user_id nulo: texto, telefone, nome do
 * WhatsApp) e, se tentou um código, em `conversas`. Antes disto não havia prazo nenhum: só saía quando a conta dona do número
 * era apagada. Agora, uma vez por dia, o que passou de RETENCAO_SEM_CONTA_DIAS (padrão 30) é apagado.
 *
 * Mensagem de cliente (user_id preenchido) não é tocada: ela some junto com a conta (excluir.ts).
 * Sem LIMPEZA_SEM_CONTA=1 só CONTA e mostra no log, para o Arthur ver o que sairia antes de ligar (mesmo jeito do EXCLUSAO_AUTOMATICA).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export const DIAS_PADRAO = 30

export function diasDeGuarda(valor = process.env.RETENCAO_SEM_CONTA_DIAS): number {
  const n = Number(valor)
  // Abaixo de 7 dias apagaria a conversa de quem está no meio do cadastro: vale o padrão.
  return Number.isFinite(n) && n >= 7 ? Math.floor(n) : DIAS_PADRAO
}

export interface ResultadoLimpeza {
  corte: string
  apagou: boolean
  mensagens: number
  conversas: number
}

/** Apaga (ou só conta, com `apagar` falso) mensagens e conversas de número sem conta mais velhas que `dias`. */
export async function limparSemConta(sb: SupabaseClient, agora: Date, apagar: boolean, dias = diasDeGuarda()): Promise<ResultadoLimpeza> {
  const corte = new Date(agora.getTime() - dias * 86_400_000).toISOString()
  const alvos = [
    { tabela: 'mensagens', coluna: 'criado_em' },
    { tabela: 'conversas', coluna: 'atualizado_em' },
  ] as const
  const n: Record<string, number> = {}
  for (const { tabela, coluna } of alvos) {
    const r = apagar
      ? await sb.from(tabela).delete({ count: 'exact' }).is('user_id', null).lt(coluna, corte)
      : await sb.from(tabela).select('telefone', { count: 'exact', head: true }).is('user_id', null).lt(coluna, corte)
    if (r.error) throw new Error(`${apagar ? 'apagar' : 'contar'} ${tabela}: ${r.error.message}`)
    n[tabela] = r.count ?? 0
  }
  return { corte, apagou: apagar, mensagens: n.mensagens, conversas: n.conversas }
}
