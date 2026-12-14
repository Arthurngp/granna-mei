/**
 * Prazo de guarda do que chega de número sem conta (limpeza.ts). Cliente Supabase falso, sem banco.
 *   npx tsx test/limpeza.ts
 */
import assert from 'node:assert/strict'
import type { SupabaseClient } from '@supabase/supabase-js'
import { DIAS_PADRAO, diasDeGuarda, limparSemConta } from '../src/limpeza.ts'

type Linha = { user_id: string | null; criado_em?: string; atualizado_em?: string }

function fake(dados: Record<string, Linha[]>) {
  const tabelas: Record<string, Linha[]> = JSON.parse(JSON.stringify(dados))
  const from = (tabela: string) => {
    let apagar = false
    let semDono = false
    let col = ''
    let antes = ''
    const filtra = () => (tabelas[tabela] ?? []).filter((l) => (!semDono || l.user_id === null) && String(l[col as keyof Linha]) < antes)
    const resolve = () => {
      const alvo = filtra()
      if (apagar) tabelas[tabela] = tabelas[tabela].filter((l) => !alvo.includes(l))
      return { data: null, error: null, count: alvo.length }
    }
    const chain: Record<string, unknown> = {
      delete: () => ((apagar = true), chain),
      select: () => chain,
      is: (c: string, v: unknown) => (assert.equal(c, 'user_id'), assert.equal(v, null), (semDono = true), chain),
      lt: (c: string, v: string) => ((col = c), (antes = v), chain),
      then: (ok: (v: unknown) => unknown) => Promise.resolve(resolve()).then(ok),
    }
    return chain
  }
  return { sb: { from } as unknown as SupabaseClient, tabelas }
}

const agora = new Date('2026-12-14T12:00:00Z')
const base = {
  mensagens: [
    { user_id: null, criado_em: '2026-10-01T00:00:00Z' }, // sem conta, velha: sai
    { user_id: null, criado_em: '2026-12-10T00:00:00Z' }, // sem conta, recente: fica
    { user_id: 'u-1', criado_em: '2026-09-01T00:00:00Z' }, // cliente, velha: fica (some só com a conta)
  ],
  conversas: [
    { user_id: null, atualizado_em: '2026-11-01T00:00:00Z' }, // sem conta, parada há 43 dias: sai
    { user_id: null, atualizado_em: '2026-12-13T00:00:00Z' }, // cadastro em andamento: fica
    { user_id: 'u-2', atualizado_em: '2026-08-01T00:00:00Z' }, // cliente: fica
  ],
}

// Só listando (LIMPEZA_SEM_CONTA desligada): conta, não apaga nada.
{
  const { sb, tabelas } = fake(base)
  const r = await limparSemConta(sb, agora, false, 30)
  assert.deepEqual([r.mensagens, r.conversas, r.apagou], [1, 1, false])
  assert.equal(r.corte, '2026-11-14T12:00:00.000Z')
  assert.equal(tabelas.mensagens.length, 3)
  assert.equal(tabelas.conversas.length, 3)
}

// Apagando: sai só o que é sem conta e passou do prazo.
{
  const { sb, tabelas } = fake(base)
  const r = await limparSemConta(sb, agora, true, 30)
  assert.deepEqual([r.mensagens, r.conversas, r.apagou], [1, 1, true])
  assert.deepEqual(tabelas.mensagens.map((l) => l.user_id ?? l.criado_em), ['2026-12-10T00:00:00Z', 'u-1'])
  assert.deepEqual(tabelas.conversas.map((l) => l.user_id ?? l.atualizado_em), ['2026-12-13T00:00:00Z', 'u-2'])
  // Rodar de novo no mesmo dia não apaga mais nada.
  const r2 = await limparSemConta(sb, agora, true, 30)
  assert.deepEqual([r2.mensagens, r2.conversas], [0, 0])
}

// Erro do banco sobe (o laço diário tenta de novo), não vira "0 apagadas".
{
  const sb = { from: () => ({ select: () => ({ is: () => ({ lt: () => Promise.resolve({ error: { message: 'fora' }, count: null }) }) }) }) } as unknown as SupabaseClient
  await assert.rejects(limparSemConta(sb, agora, false, 30), /contar mensagens: fora/)
}

// Prazo: padrão 30; menos de 7 ou lixo volta ao padrão (não apaga cadastro em andamento).
assert.equal(diasDeGuarda(undefined), DIAS_PADRAO)
assert.equal(diasDeGuarda('90'), 90)
assert.equal(diasDeGuarda('3'), DIAS_PADRAO)
assert.equal(diasDeGuarda('abc'), DIAS_PADRAO)

console.log('limpeza: ok')
