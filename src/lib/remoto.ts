/**
 * Ponte entre o estado do painel e o banco.
 * carregar(): lê tudo do cliente logado. enviar(): compara o estado de antes com o de depois
 * e grava só o que mudou. As telas não sabem que o banco existe.
 */
import { hoje } from './format'
import { categoriasPadrao, VERSAO } from './seed'
import { ehFalhaDeRede, ErroConflito, ErroRede, GRAVACAO, jaGravado, planoDeGravacao, type Linha, type Regra } from './diferenca'
import { supabase } from './supabase'
import type { Carteira, Categoria, Conta, Estado, Fixa, Lancamento, StatusAssinatura } from './tipos'

const deCarteira = (r: Linha): Carteira => ({
  id: r.id as string, nome: r.nome as string, tipo: r.tipo as Carteira['tipo'], saldoInicial: Number(r.saldo_inicial), padrao: !!r.padrao,
  fechamento: r.fechamento != null ? Number(r.fechamento) : undefined, vencimento: r.vencimento != null ? Number(r.vencimento) : undefined,
  contaPagamentoId: (r.conta_pagamento_id as string) ?? undefined, limite: r.limite != null ? Number(r.limite) : undefined,
})

const deCategoria = (r: Linha): Categoria => ({ id: r.id as string, nome: r.nome as string, tipo: r.tipo as Categoria['tipo'], cor: r.cor as string, natureza: (r.natureza as Categoria['natureza']) ?? undefined, pessoal: r.pessoal ? true : undefined })

const deLancamento = (r: Linha): Lancamento => ({
  id: r.id as string, tipo: r.tipo as Lancamento['tipo'], valor: Number(r.valor), descricao: r.descricao as string,
  categoriaId: (r.categoria_id as string) ?? undefined, carteiraId: r.carteira_id as string, carteiraDestinoId: (r.carteira_destino_id as string) ?? undefined,
  data: r.data as string, hora: r.hora as string, origem: r.origem as Lancamento['origem'], anexo: r.anexo_path ? true : undefined,
  anexoPath: (r.anexo_path as string) ?? undefined, pessoal: r.pessoal ? true : undefined, fatura: (r.fatura as string) ?? undefined,
  parcela: r.parcela_n && r.parcela_total ? { n: Number(r.parcela_n), total: Number(r.parcela_total) } : undefined,
})

const deFixa = (r: Linha): Fixa => ({ id: r.id as string, descricao: r.descricao as string, valor: Number(r.valor), dia: Number(r.dia), categoriaId: (r.categoria_id as string) ?? undefined, das: r.das ? true : undefined })

const deConta = (r: Linha): Conta => ({
  id: r.id as string, tipo: r.tipo as Conta['tipo'], descricao: r.descricao as string, valor: Number(r.valor), vencimento: r.vencimento as string,
  status: r.status as Conta['status'], categoriaId: (r.categoria_id as string) ?? undefined, fixaId: (r.fixa_id as string) ?? undefined,
  parcela: r.parcela_n && r.parcela_total ? { n: Number(r.parcela_n), total: Number(r.parcela_total) } : undefined,
  das: r.das ? true : undefined, pagoEm: (r.pago_em as string) ?? undefined, lancId: (r.lancamento_id as string) ?? undefined,
})

function perfilDe(s: Estado): Linha {
  return {
    nome: s.usuario.nome, negocio: s.usuario.negocio, cnpj: s.usuario.cnpj, whats: s.usuario.whats, ramo: s.usuario.ramo,
    onboarding_feito: s.sessao.onboarding, onboarding_passo: s.sessao.passo,
    resumo_dia: s.prefs.resumoDia, resumo_hora: s.prefs.resumoHora, lembrete_hora: s.prefs.lembreteHora, antecedencia: s.prefs.antecedencia, ocultar: s.prefs.ocultar,
    contador_nome: s.contador.nome, contador_email: s.contador.email, contador_whats: s.contador.whats, contador_auto: s.contador.auto,
    exclusao_em: s.exclusaoEm ?? null,
    // Sem a coluna perfis.mei no banco (migration 20261215180000 ainda não rodou), o campo nem vai: o update não pode falhar por ele.
    ...(s.usuario.mei === undefined ? {} : { mei: s.usuario.mei }),
  }
}

function erro(e: { message: string } | null) {
  if (e) throw ehFalhaDeRede(e.message) ? new ErroRede(e.message) : new Error(e.message)
}

/** Lê uma tabela inteira do cliente, de mil em mil linhas (o servidor limita cada resposta). */
async function tudo(tabela: string, ordem?: string): Promise<Linha[]> {
  const sb = supabase!
  const r: Linha[] = []
  for (let de = 0; ; de += 1000) {
    let q = sb.from(tabela).select('*').range(de, de + 999)
    q = ordem ? q.order(ordem, { ascending: false }).order('id') : q.order('id')
    const { data, error } = await q
    erro(error)
    r.push(...((data as Linha[]) ?? []))
    if (!data || data.length < 1000) return r
  }
}

function deAssinatura(a: Linha, faturas: Linha[]): Estado['assinatura'] {
  const h = hoje()
  let status = ((a.status as StatusAssinatura) ?? 'trial') as StatusAssinatura
  // Teste grátis vencido sem pagamento vale como bloqueio (o banco aplica a mesma regra).
  if (status === 'trial' && typeof a.trial_fim === 'string' && a.trial_fim < h) status = 'bloqueada'
  return {
    status, plano: ((a.plano as 'mensal' | 'anual') ?? 'mensal'), trialFim: (a.trial_fim as string) ?? h, proxCobranca: (a.prox_cobranca as string) ?? h,
    cancelaEm: (a.cancela_em as string) ?? undefined,
    faturas: faturas.map((f) => ({ id: f.id as string, data: f.data as string, valor: Number(f.valor), status: f.status as 'paga' | 'aberta' })),
  }
}

/** Só a assinatura e os pagamentos: é o que muda quando a Stripe avisa, e custa duas consultas pequenas. */
export async function carregarAssinatura(): Promise<Estado['assinatura']> {
  const sb = supabase!
  const [assin, faturas] = await Promise.all([sb.from('assinaturas').select('*').maybeSingle(), sb.from('faturas').select('*').order('data', { ascending: false })])
  erro(assin.error)
  erro(faturas.error)
  return deAssinatura((assin.data ?? {}) as Linha, (faturas.data as Linha[]) ?? [])
}

export async function carregar(email: string): Promise<Estado> {
  const sb = supabase!
  const [perfil, assin, faturas, carteiras, categorias, lancs, fixas, contas] = await Promise.all([
    sb.from('perfis').select('*').maybeSingle(),
    sb.from('assinaturas').select('*').maybeSingle(),
    sb.from('faturas').select('*').order('data', { ascending: false }),
    tudo('carteiras'),
    tudo('categorias'),
    tudo('lancamentos', 'data'),
    tudo('fixas'),
    tudo('contas'),
  ])
  erro(perfil.error)
  erro(assin.error)
  erro(faturas.error)
  const p = (perfil.data ?? {}) as Linha
  const ramo = (p.ramo as string) ?? ''
  return {
    versao: VERSAO,
    sessao: { logado: true, onboarding: !!p.onboarding_feito, demo: false, passo: Number(p.onboarding_passo ?? 0) },
    usuario: { nome: (p.nome as string) ?? '', email, negocio: (p.negocio as string) ?? '', cnpj: (p.cnpj as string) ?? '', whats: (p.whats as string) ?? '', ramo, verificado: !!p.whats_verificado, foto: (p.foto_path as string) ?? undefined, mei: 'mei' in p ? (p.mei as boolean | null) : undefined, termos: 'termos_versao' in p ? (p.termos_versao as string | null) : undefined },
    carteiras: carteiras.map(deCarteira),
    categorias: categorias.length ? categorias.map(deCategoria) : categoriasPadrao(ramo || 'outro'),
    lancamentos: lancs.map(deLancamento).sort((x, y) => (x.data + x.hora < y.data + y.hora ? 1 : -1)),
    contas: contas.map(deConta),
    fixas: fixas.map(deFixa),
    prefs: {
      resumoDia: Number(p.resumo_dia ?? 1), resumoHora: (p.resumo_hora as string) ?? '08:00', lembreteHora: (p.lembrete_hora as string) ?? '09:00',
      antecedencia: Number(p.antecedencia ?? 1), ocultar: !!p.ocultar,
    },
    contador: { nome: (p.contador_nome as string) ?? '', email: (p.contador_email as string) ?? '', whats: (p.contador_whats as string) ?? '', auto: !!p.contador_auto },
    assinatura: deAssinatura((assin.data ?? {}) as Linha, (faturas.data as Linha[]) ?? []),
    exclusaoEm: (p.exclusao_em as string) ?? undefined,
  }
}

/**
 * Linha nova: upsert. Linha que já existia: update SÓ das colunas que mudaram (diferenca.ts), e só se ela ainda estiver no banco
 * (com guarda, também com a coluna como o painel leu). Faltou linha: a Granninha mudou ou apagou pelo WhatsApp, o painel recarrega.
 */
async function gravaLista<T extends { id: string }>(tabela: string, antes: T[], depois: T[], regra: Regra<T>, userId: string) {
  if (antes === depois) return
  const sb = supabase!
  const p = planoDeGravacao(antes, depois, regra)
  for (let i = 0; i < p.novas.length; i += 400) erro((await sb.from(tabela).upsert(p.novas.slice(i, i + 400), { onConflict: 'user_id,id' })).error)
  for (const g of p.grupos) {
    for (let i = 0; i < g.ids.length; i += 200) {
      const ids = g.ids.slice(i, i + 200)
      const q = sb.from(tabela).update(g.muda).eq('user_id', userId).in('id', ids)
      const r = await (regra.guarda ? q.eq(regra.guarda, g.guarda as string) : q).select('id')
      erro(r.error)
      if ((r.data?.length ?? 0) < ids.length) {
        const voltou = new Set((r.data ?? []).map((l) => l.id as string))
        const faltou = ids.filter((id) => !voltou.has(id))
        const lidas = await sb.from(tabela).select('*').eq('user_id', userId).in('id', faltou)
        erro(lidas.error)
        if (!jaGravado((lidas.data as Linha[]) ?? [], faltou, g.muda)) throw new ErroConflito(tabela)
      }
    }
  }
  for (let i = 0; i < p.sumiu.length; i += 200) {
    const r = await sb.from(tabela).delete().in('id', p.sumiu.slice(i, i + 200))
    // Chave estrangeira (A19): a carteira ganhou lançamento pelo WhatsApp depois que o painel leu. É um conflito: recarrega e avisa.
    if (r.error?.code === '23503') throw new ErroConflito(tabela)
    erro(r.error)
  }
}

/** Grava no banco a diferença entre dois estados. Lança erro se algo for recusado. */
export async function enviar(antes: Estado, depois: Estado, userId: string) {
  const sb = supabase!
  if (antes.usuario !== depois.usuario || antes.prefs !== depois.prefs || antes.contador !== depois.contador || antes.sessao !== depois.sessao || antes.exclusaoEm !== depois.exclusaoEm) {
    const a = perfilDe(antes)
    const d = perfilDe(depois)
    const muda: Linha = {}
    for (const k of Object.keys(d)) if (a[k] !== d[k]) muda[k] = d[k]
    if (Object.keys(muda).length) erro((await sb.from('perfis').update(muda).eq('id', userId)).error)
  }
  // Carteiras e categorias antes: lançamentos e contas apontam para elas. A ordem e a regra de cada lista estão em GRAVACAO.
  await gravaLista('carteiras', antes.carteiras, depois.carteiras, GRAVACAO.carteiras, userId)
  await gravaLista('categorias', antes.categorias, depois.categorias, GRAVACAO.categorias, userId)
  await gravaLista('fixas', antes.fixas, depois.fixas, GRAVACAO.fixas, userId)
  await gravaLista('contas', antes.contas, depois.contas, GRAVACAO.contas, userId)
  await gravaLista('lancamentos', antes.lancamentos, depois.lancamentos, GRAVACAO.lancamentos, userId)
}

/** Sobe a foto de perfil para a pasta privada do cliente (avatares/<user_id>/...) e grava o caminho no perfil. */
export async function enviarFoto(foto: Blob, anterior?: string): Promise<string> {
  const sb = supabase!
  const { data, error: e1 } = await sb.auth.getUser()
  erro(e1)
  const id = data.user!.id
  const path = `${id}/foto-${Date.now()}.jpg`
  erro((await sb.storage.from('avatares').upload(path, foto, { contentType: 'image/jpeg', upsert: true })).error)
  erro((await sb.from('perfis').update({ foto_path: path }).eq('id', id)).error)
  // A foto antiga sai da pasta (falhar aqui não atrapalha: a nova já está no perfil).
  if (anterior && anterior.startsWith(id + '/')) await sb.storage.from('avatares').remove([anterior])
  return path
}

/** Tira a foto de perfil. */
export async function removerFoto(anterior?: string) {
  const sb = supabase!
  const { data, error: e1 } = await sb.auth.getUser()
  erro(e1)
  const id = data.user!.id
  erro((await sb.from('perfis').update({ foto_path: null }).eq('id', id)).error)
  if (anterior && anterior.startsWith(id + '/')) await sb.storage.from('avatares').remove([anterior])
}

/** O que a Granninha pergunta no cadastro para conhecer o público (ocupação, nascimento, cidade e faixas). Tudo opcional, menos a ocupação de quem é de "Outro ramo". */
export interface PerfilPublico {
  ocupacao?: string
  /** AAAA-MM-DD ou null para limpar */
  nascimento?: string | null
  cidade?: string
  uf?: string
  faturamento_faixa?: string
  renda_faixa?: string
  /** Quando a pessoa respondeu o passo "Quer me contar mais?" (só ao salvar; ao pular fica vazio). */
  perfil_em?: string
}

/**
 * Grava esses campos À PARTE do resto do perfil, como a foto: se a coluna ainda não existir no banco (a migration é aplicada à
 * mão) ou o grant faltar, a gravação falha sozinha e o cadastro segue. Misturar estes campos no `perfilDe` faria o PATCH do
 * perfil inteiro falhar e travaria o cadastro de todo mundo. Devolve se gravou.
 */
export async function salvarPerfilPublico(dados: PerfilPublico): Promise<boolean> {
  if (!supabase || !Object.keys(dados).length) return false
  try {
    const { data, error: e1 } = await supabase.auth.getUser()
    if (e1 || !data.user) return false
    const { error: e2 } = await supabase.from('perfis').update(dados).eq('id', data.user.id)
    if (e2) {
      console.warn('[perfil] não gravei os dados do público:', e2.message)
      return false
    }
    return true
  } catch (e) {
    console.warn('[perfil] não gravei os dados do público:', (e as Error).message)
    return false
  }
}

/**
 * Marca por onde a conta entrou ('whats' = cadastro novo, com a configuração pela conversa). Gravação à parte, como salvarPerfilPublico: sem a
 * migration configwhats a coluna não existe, a gravação falha sozinha e o cadastro segue (o servidor então confirma o número do jeito de sempre).
 */
export async function salvarOnboardingVia(via: 'whats' | 'site'): Promise<boolean> {
  if (!supabase) return false
  try {
    const { data, error: e1 } = await supabase.auth.getUser()
    if (e1 || !data.user) return false
    const { error: e2 } = await supabase.from('perfis').update({ onboarding_via: via }).eq('id', data.user.id)
    if (e2) {
      console.warn('[cadastro] não gravei por onde a conta entrou:', e2.message)
      return false
    }
    return true
  } catch (e) {
    console.warn('[cadastro] não gravei por onde a conta entrou:', (e as Error).message)
    return false
  }
}

/** Endereço temporário (1 hora) para mostrar a foto de perfil, que fica em pasta privada. */
export async function linkFoto(path: string): Promise<string | null> {
  const { data, error } = await supabase!.storage.from('avatares').createSignedUrl(path, 3600)
  return error ? null : data.signedUrl
}

/** Endereço temporário (10 minutos) para abrir um comprovante guardado. */
export async function linkComprovante(path: string): Promise<string | null> {
  const { data, error } = await supabase!.storage.from('comprovantes').createSignedUrl(path, 600)
  return error ? null : data.signedUrl
}
