/**
 * Rotas do painel admin que precisam do servidor (gateway de WhatsApp e links de acesso).
 * Só para quem tem papel admin E entrou com a segunda etapa (aal2): conferido no token a cada chamada.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { falhou, sb } from './banco.ts'
import { desvincularSessao, garantirSessao, qrDaSessao, statusSessao } from './gateway.ts'
import { criarTroca, depsReais, tratarTroca } from './trocar-whatsapp.ts'
import { ErroExclusao, excluirContaDefinitivo } from './excluir.ts'
import { numeroDeAviso } from './alerta.ts'
import { cancelarParaBloquear } from './cobranca.ts'
import { rotaSimulador, type Receber } from './simulador-rotas.ts'
import { adicionarChave, definirChaveAtiva, depsReais as depsIA, ErroConfig, listar as listarIA, removerChave, salvarModelo, salvarModeloCliente } from './ia-config-admin.ts'

// Os domínios valem sempre, além do que vier em ADMIN_ORIGENS: trocar o domínio não pode derrubar o admin.
// O admin em granninha.com.br/admin chama esta API de outra origem; sem ela aqui o navegador bloqueia por CORS.
export const ORIGENS = [
  ...new Set(
    [
      ...(process.env.ADMIN_ORIGENS ?? '').split(','),
      'https://granninha.com.br',
      'https://www.granninha.com.br',
      'https://granninha.amplasoft.me',
      'https://grannamei.amplasoft.me',
    ]
      .map((s) => s.trim())
      .filter(Boolean),
  ),
]

// Configurações da IA (aba Configurações): a lógica e as regras estão em ia-config-admin.ts.
const iaDeps = depsIA(sb, async (adminId, acao, detalhes, alvo) => {
  falhou((await sb.from('admin_auditoria').insert({ admin_id: adminId, acao, alvo_user_id: alvo ?? null, detalhes })).error, 'auditar a configuração da IA')
})

// Troca do número do WhatsApp: confirmação em duas etapas exigida aqui no servidor (ver trocar-whatsapp.ts).
const trocaWhats = criarTroca(
  depsReais({ status: statusSessao, desvincular: desvincularSessao, qr: qrDaSessao }, async (adminId, acao, detalhes) => {
    falhou((await sb.from('admin_auditoria').insert({ admin_id: adminId, acao, detalhes })).error, 'auditar a troca de número')
  }),
)

/** O caminho do webhook, ligado pelo index.ts ao subir (passado assim para o admin.ts não importar o index.ts). */
let receberSim: Receber | null = null
export function ligarSimulador(f: Receber | ((ev: never) => Promise<'nova' | 'duplicada' | 'ignorar'>)) {
  receberSim = f as Receber
}

export function cors(req: IncomingMessage, res: ServerResponse) {
  const o = req.headers.origin
  if (o && ORIGENS.includes(o)) {
    res.setHeader('Access-Control-Allow-Origin', o)
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  }
}

function aal(token: string): string | null {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).aal ?? null
  } catch {
    return null
  }
}

/** Devolve o id do admin ou null. Assinatura do token conferida pelo próprio Supabase (getUser). */
async function adminDo(req: IncomingMessage): Promise<string | null> {
  const t = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '')
  if (!t || aal(t) !== 'aal2') return null
  const { data, error } = await sb.auth.getUser(t)
  if (error || !data.user) return null
  const p = await sb.from('perfis').select('papel').eq('id', data.user.id).maybeSingle()
  return p.data?.papel === 'admin' ? data.user.id : null
}

const json = (res: ServerResponse, st: number, corpo: unknown) => res.writeHead(st, { 'Content-Type': 'application/json' }).end(JSON.stringify(corpo))

export async function rotaAdmin(req: IncomingMessage, res: ServerResponse, caminho: string, corpo: (limite?: number) => Promise<string>): Promise<boolean> {
  if (!caminho.startsWith('/admin/')) return false
  cors(req, res)
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end()
    return true
  }
  const admin = await adminDo(req)
  // 403 (e não 401): o painel admin não desloga quem recebe 403, só mostra a mensagem.
  if (!admin) {
    json(res, 403, { erro: 'Sem permissão de admin ou sem a segunda etapa.' })
    return true
  }
  // Para quem avisar quando a Granninha parar. O número fica no banco (não em variável) porque é o
  // Arthur que troca, pelo painel, sem precisar de deploy.
  if (req.method === 'GET' && caminho === '/admin/alerta') {
    const r = await sb.from('granninha_saude').select('alerta_whats,alerta_ligado,alerta_tipo,alerta_em').eq('id', 1).maybeSingle()
    falhou(r.error, 'ler config de alerta')
    json(res, 200, r.data ?? { alerta_whats: '', alerta_ligado: false, alerta_tipo: null, alerta_em: null })
    return true
  }
  if (req.method === 'POST' && caminho === '/admin/alerta') {
    const body = JSON.parse((await corpo()) || '{}') as { whats?: string; ligado?: boolean }
    const numero = numeroDeAviso(body.whats ?? '')
    const ligado = body.ligado === true
    if (ligado && !numero) {
      json(res, 400, { erro: 'Número inválido. Use DDD + número, por exemplo 81999998888.' })
      return true
    }
    // Trocar o número zera o que já foi avisado: o aviso do problema atual tem que chegar no destino novo.
    const up = await sb.from('granninha_saude').upsert({ id: 1, alerta_whats: numero, alerta_ligado: ligado, alerta_tipo: null, alerta_em: null })
    falhou(up.error, 'gravar config de alerta')
    falhou((await sb.from('admin_auditoria').insert({ admin_id: admin, acao: 'alerta', detalhes: { situacao: ligado ? `ligado para …${numero.slice(-4)}` : 'desligado' } })).error, 'auditar o alerta')
    json(res, 200, { ok: true, alerta_whats: numero, alerta_ligado: ligado })
    return true
  }
  // Simulador de conversa (aba Simulador): o mesmo caminho do WhatsApp, com os números fixos do simulador (simulador-rotas.ts).
  if (caminho === '/admin/simulador' || caminho.startsWith('/admin/simulador/')) {
    try {
      const r = await rotaSimulador(req.method ?? '', caminho, new URL(req.url ?? '/', 'http://x').searchParams, corpo, admin, receberSim)
      if (r) return json(res, r.status, r.json), true
    } catch (e) {
      json(res, 500, { erro: `Simulador: ${(e as Error).message.slice(0, 300)}` })
      return true
    }
  }
  const troca = await tratarTroca(trocaWhats, admin, req.method ?? '', caminho, corpo)
  if (troca) {
    json(res, troca.status, troca.json)
    return true
  }
  if (req.method === 'GET' && caminho === '/admin/qr') {
    await garantirSessao()
    json(res, 200, await qrDaSessao())
    return true
  }
  if (req.method === 'POST' && caminho === '/admin/link-acesso') {
    // tipo 'senha' leva o cliente para criar uma senha nova; sem isso ele entra sem saber nenhuma senha.
    const { user_id, tipo } = JSON.parse((await corpo()) || '{}') as { user_id?: string; tipo?: string }
    if (!user_id) return json(res, 400, { erro: 'user_id obrigatório' }), true
    const u = await sb.auth.admin.getUserById(user_id)
    if (u.error || !u.data.user?.email) return json(res, 404, { erro: 'Cliente não encontrado.' }), true
    // Link de entrar na conta de OUTRO admin daria acesso total sem a segunda etapa dele: só para cliente.
    const alvo = await sb.from('perfis').select('papel').eq('id', user_id).maybeSingle()
    falhou(alvo.error, 'papel do alvo')
    if (alvo.data?.papel === 'admin') return json(res, 403, { erro: 'Não dá para gerar link de acesso para uma conta de admin.' }), true
    const painel = (process.env.PAINEL_URL ?? 'https://granninha.com.br/painel').replace(/\/+$/, '')
    const senha = tipo === 'senha'
    const l = await sb.auth.admin.generateLink({
      type: senha ? 'recovery' : 'magiclink',
      email: u.data.user.email,
      options: { redirectTo: painel + (senha ? '/nova-senha' : '/') },
    })
    falhou(l.error, 'gerar link')
    // Sem registro na auditoria, o link não sai: entrar na conta de um cliente sempre deixa rastro.
    const aud = await sb.from('admin_auditoria').insert({
      admin_id: admin,
      acao: senha ? 'link_nova_senha' : 'link_acesso',
      alvo_user_id: user_id,
      detalhes: { motivo: senha ? 'link para o cliente criar senha nova' : 'link de acesso gerado pelo admin' },
    })
    falhou(aud.error, 'registrar o link na auditoria')
    json(res, 200, { link: l.data.properties?.action_link })
    return true
  }
  if (req.method === 'POST' && caminho === '/admin/excluir-conta') {
    const b = JSON.parse((await corpo()) || '{}') as { user_id?: string; email?: string; motivo?: string }
    if (!b.user_id) return json(res, 400, { erro: 'user_id obrigatório' }), true
    try {
      json(res, 200, await excluirContaDefinitivo(sb, admin, b.user_id, b.email ?? '', b.motivo ?? ''))
    } catch (e) {
      if (e instanceof ErroExclusao) json(res, e.status, { erro: e.message })
      else json(res, 500, { erro: `Não foi possível excluir: ${(e as Error).message}` })
    }
    return true
  }
  // Chamada pelo admin ANTES de bloquear: a assinatura viva na Stripe é cancelada na hora, senão o cliente bloqueado segue pagando.
  if (req.method === 'POST' && caminho === '/admin/cancelar-assinatura') {
    const b = JSON.parse((await corpo()) || '{}') as { user_id?: string; motivo?: string }
    if (!b.user_id) return json(res, 400, { erro: 'user_id obrigatório' }), true
    try {
      const resultado = await cancelarParaBloquear(b.user_id)
      if (resultado === 'cancelada') {
        const aud = await sb.from('admin_auditoria').insert({ admin_id: admin, acao: 'cancelar_assinatura_stripe', alvo_user_id: b.user_id, detalhes: { motivo: b.motivo ?? '' } })
        falhou(aud.error, 'registrar o cancelamento na auditoria')
      }
      json(res, 200, { resultado })
    } catch (e) {
      json(res, 502, { erro: (e as Error).message })
    }
    return true
  }
  if (req.method === 'GET' && caminho === '/admin/ia') {
    try {
      json(res, 200, await listarIA(iaDeps))
    } catch (e) {
      json(res, 500, { erro: `Não foi possível ler as configurações: ${(e as Error).message}` })
    }
    return true
  }
  if (req.method === 'POST' && caminho.startsWith('/admin/ia/')) {
    try {
      const b = JSON.parse((await corpo()) || '{}') as Record<string, unknown>
      const r =
        caminho === '/admin/ia/modelo' ? await salvarModelo(iaDeps, admin, b)
        : caminho === '/admin/ia/cliente' ? await salvarModeloCliente(iaDeps, admin, b)
        : caminho === '/admin/ia/chave' ? await adicionarChave(iaDeps, admin, b)
        : caminho === '/admin/ia/chave/ativar' ? await definirChaveAtiva(iaDeps, admin, b)
        : caminho === '/admin/ia/chave/remover' ? await removerChave(iaDeps, admin, b)
        : null
      if (r) json(res, 200, r)
      else json(res, 404, { erro: 'rota desconhecida' })
    } catch (e) {
      if (e instanceof ErroConfig) json(res, e.status, { erro: e.message })
      else json(res, 500, { erro: `Não foi possível salvar: ${(e as Error).message}` })
    }
    return true
  }
  json(res, 404, { erro: 'rota desconhecida' })
  return true
}
