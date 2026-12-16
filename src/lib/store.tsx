import { faturaDe } from './cartao'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAviso } from '../components/ui'
import { hoje, somaDias, somaMeses } from './format'
import { evento as rastrear, motivoServidor } from './eventos'
import { ErroConflito, ErroRede } from './diferenca'
import { carregar, carregarAssinatura, enviar } from './remoto'
import { categoriasPadrao, estadoDemo, estadoVazio, VERSAO } from './seed'
import { lerOrigem } from './origem'
import { TERMOS_VERSAO } from './config'
import { supabase, temBanco } from './supabase'
import { religar, soltar } from './vinculo'
import type { Conta, Estado, Lancamento, StatusAssinatura } from './tipos'

/**
 * Dois modos:
 * - conta de verdade: os dados vêm do banco e cada mudança é gravada lá;
 * - demonstração: a conta de exemplo, que vive só no navegador e nunca toca o banco.
 */
const CHAVE = 'granna-mei:demo'

function carregarDemo(): Estado | null {
  try {
    const bruto = localStorage.getItem(CHAVE)
    if (bruto) {
      const e = JSON.parse(bruto) as Estado
      if (e && e.versao === VERSAO && e.sessao?.demo) return e
    }
  } catch {
    /* armazenamento indisponível: segue sem a demonstração salva */
  }
  return null
}

export const novoId = (p: string) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

function traduz(msg: string) {
  const m = msg.toLowerCase()
  if (m.includes('invalid login')) return 'E-mail ou senha não conferem.'
  if (m.includes('already registered') || m.includes('already been registered')) return 'Já existe uma conta com este e-mail. Tente entrar.'
  if (m.includes('different from the old') || m.includes('should be different')) return 'A senha nova precisa ser diferente da que você já usava.'
  if (m.includes('session missing') || m.includes('session not found') || m.includes('expired')) return 'Esse link já venceu. Peça outro em "Esqueci minha senha".'
  if (m.includes('password')) return 'A senha precisa ter pelo menos 8 caracteres.'
  if (m.includes('rate limit') || m.includes('too many')) return 'Muitas tentativas seguidas. Espere um minuto e tente de novo.'
  if (m.includes('failed to fetch') || m.includes('network')) return 'Sem conexão com o servidor. Confira sua internet.'
  return 'Não deu certo agora. Tente de novo em instantes.'
}

interface Ctx {
  s: Estado
  /** true enquanto a sessão salva está sendo conferida e os dados carregados */
  carregando: boolean
  temBanco: boolean
  mut: (fn: (s: Estado) => Estado) => void
  /** Devolvem a mensagem de erro, ou null se deu certo. */
  entrar: (email: string, senha: string) => Promise<string | null>
  criarConta: (nome: string, email: string, senha: string) => Promise<string | null>
  recuperarSenha: (email: string) => Promise<string | null>
  /** Grava a senha nova de quem chegou pelo link de recuperação. Devolve a mensagem de erro, ou null. */
  trocarSenha: (senha: string) => Promise<string | null>
  /** Código de 6 números para o cliente mandar à Granninha e confirmar o WhatsApp. */
  gerarCodigo: () => Promise<string | null>
  /** Confere no banco se a Granninha já confirmou o número (o cliente mandou o código). */
  checarConfirmado: () => Promise<boolean>
  aceitarTermos: () => Promise<void>
  entrarDemo: () => void
  sair: () => void
  pagarConta: (id: string, carteiraId?: string) => void
  reabrirConta: (id: string) => void
  /** Liga um pagamento já lançado à conta em aberto que ele pagou (a conta fica paga, com o valor e a data do pagamento). Se o pagamento já pagava OUTRA conta, passa para esta e a outra volta a ficar em aberto. */
  vincularPagamento: (contaId: string, lancId: string) => void
  /** Volta a conta para em aberto. Por padrão o lançamento FICA (o dinheiro que saiu continua lançado); com `apagarPagamento` ele é apagado junto. */
  soltarPagamento: (contaId: string, apagarPagamento?: boolean) => void
  excluirLancamento: (id: string) => void
  simularStatus: (st: StatusAssinatura) => void
  carregarExemplo: () => void
  /** Relê só a assinatura e os pagamentos (a Stripe avisa o servidor, e o painel precisa enxergar). */
  recarregarAssinatura: () => Promise<void>
}

const AppCtx = createContext<Ctx | null>(null)

export function AppProvider({ children }: { children: ReactNode }) {
  const avisar = useAviso()
  const [s, setS] = useState<Estado>(() => carregarDemo() ?? estadoVazio())
  const [carregando, setCarregando] = useState(temBanco && !s.sessao.demo)
  const userId = useRef<string | null>(null)
  /** Último estado que o banco já conhece. A diferença para o estado atual é o que falta gravar. */
  const gravado = useRef<Estado | null>(null)
  /** Estado atual da tela, que o banco pode ainda não ter (sem rede). */
  const alvo = useRef<Estado | null>(null)
  /** Já avisou que está sem conexão: não repete o aviso a cada mudança, e avisa quando enfim salvar. */
  const avisouSemRede = useRef(false)
  const fila = useRef<Promise<void>>(Promise.resolve())
  /** Gravações ainda não terminadas. Só recarrega do banco quando não há nada pendente. */
  const pendentes = useRef(0)
  const carregadoEm = useRef(0)

  const abrirConta = useCallback(async (id: string, email: string) => {
    userId.current = id
    const e = await carregar(email)
    gravado.current = e
    alvo.current = e
    carregadoEm.current = Date.now()
    setS(e)
  }, [])

  // Sessão salva: ao abrir o app, e sempre que o login mudar em outra aba.
  useEffect(() => {
    if (!supabase) return
    let vivo = true
    supabase.auth.getSession().then(async ({ data }) => {
      const u = data.session?.user
      if (u && vivo && !carregarDemo()) {
        try {
          await abrirConta(u.id, u.email ?? '')
        } catch {
          avisar('Não consegui carregar seus dados. Confira a internet e abra de novo.')
        }
      }
      if (vivo) setCarregando(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((evento) => {
      if (evento === 'SIGNED_OUT' && userId.current) {
        userId.current = null
        gravado.current = null
        alvo.current = null
        setS(estadoVazio())
      }
    })
    return () => {
      vivo = false
      sub.subscription.unsubscribe()
    }
  }, [abrirConta, avisar])

  /**
   * Grava a diferença entre o último estado que o banco confirmou e o estado atual da tela, calculada na hora de enviar e não na hora
   * da mudança. Sem rede, nada se perde: o próximo envio, ou a volta da internet, manda tudo o que faltou (auditoria A12; antes a
   * mudança que falhava sumia, porque o painel já dava como gravada).
   */
  const sincronizar = useCallback(() => {
    const id = userId.current
    if (!id) return
    pendentes.current++
    fila.current = fila.current
      .then(async () => {
        const antes = gravado.current
        const depois = alvo.current
        if (!antes || !depois || antes === depois || userId.current !== id) return
        try {
          await enviar(antes, depois, id)
          if (gravado.current === antes) gravado.current = depois
          if (avisouSemRede.current) {
            avisouSemRede.current = false
            avisar('Pronto, a internet voltou e salvei o que faltava.')
          }
        } catch (e) {
          // Sem rede: a mudança fica na tela e vai de novo quando a internet voltar. Não relê o banco aqui: o supabase-js repete a
          // leitura por alguns segundos, e uma releitura que pega a rede de volta apagaria da tela o que ainda não foi salvo.
          if (e instanceof ErroRede || !navigator.onLine) {
            if (!avisouSemRede.current) avisar('Sem conexão: ainda não salvei. Deixe o app aberto que eu salvo quando a internet voltar.')
            avisouSemRede.current = true
            return
          }
          // O banco recusou (sessão vencida, acesso bloqueado) ou a Granninha mudou a mesma linha pelo WhatsApp: volta ao que está salvo.
          try {
            const novo = await carregar(depois.usuario.email)
            if (userId.current !== id) return
            gravado.current = novo
            alvo.current = novo
            carregadoEm.current = Date.now()
            setS(novo)
            avisar(e instanceof ErroConflito ? 'Isso já tinha mudado pelo WhatsApp. Atualizei seus dados, confira antes de mexer de novo.' : 'Não consegui salvar a última mudança. Recarreguei seus dados.')
          } catch {
            avisar('Não consegui salvar a última mudança. Confira sua internet.')
          }
        }
      })
      .finally(() => pendentes.current--)
  }, [avisar])

  // Toda mudança de estado: a demonstração vai para o navegador; a conta de verdade vai para o banco.
  useEffect(() => {
    if (s.sessao.demo) {
      try {
        localStorage.setItem(CHAVE, JSON.stringify(s))
      } catch {
        /* sem espaço ou modo privado: a demonstração segue em memória */
      }
      return
    }
    if (!userId.current || !gravado.current || !s.sessao.logado || s === alvo.current) return
    alvo.current = s
    sincronizar()
  }, [s, sincronizar])

  // A Granninha também grava (pelo WhatsApp). Ao voltar para o painel, relê o banco para não
  // sobrescrever com uma cópia velha o que ela anotou enquanto a tela estava em segundo plano.
  useEffect(() => {
    const pendente = () => !!alvo.current && alvo.current !== gravado.current
    const recarregar = async () => {
      if (document.visibilityState !== 'visible' || !userId.current || pendentes.current > 0) return
      // Mudança que ainda não chegou ao banco (ficou sem rede): manda antes, senão a releitura a apagaria da tela.
      if (pendente()) return sincronizar()
      if (Date.now() - carregadoEm.current < 15_000) return
      try {
        const e = await carregar(gravado.current?.usuario.email ?? '')
        if (pendentes.current === 0 && userId.current && !pendente()) {
          gravado.current = e
          alvo.current = e
          carregadoEm.current = Date.now()
          setS(e)
        }
      } catch {
        /* sem conexão: tenta na próxima volta */
      }
    }
    const voltouRede = () => {
      if (userId.current && pendente() && pendentes.current === 0) sincronizar()
    }
    document.addEventListener('visibilitychange', recarregar)
    window.addEventListener('focus', recarregar)
    window.addEventListener('online', voltouRede)
    // Na queda comum do celular (sinal fraco, wifi sem internet) o navegador segue "online" e o evento nunca vem: tenta de tempos em tempos.
    const tenta = window.setInterval(voltouRede, 15_000)
    return () => {
      window.clearInterval(tenta)
      document.removeEventListener('visibilitychange', recarregar)
      window.removeEventListener('focus', recarregar)
      window.removeEventListener('online', voltouRede)
    }
  }, [sincronizar])

  const mut = useCallback((fn: (s: Estado) => Estado) => setS((a) => fn(a)), [])

  const ctx = useMemo<Ctx>(() => {
    const pagarConta = (id: string, carteiraId?: string) =>
      mut((a) => {
        const c = a.contas.find((x) => x.id === id)
        if (!c || c.status === 'paga') return a
        const carteira = carteiraId ?? a.carteiras.find((w) => w.padrao && w.tipo !== 'cartao' && w.tipo !== 'investimento')?.id ?? a.carteiras.find((w) => w.tipo !== 'cartao' && w.tipo !== 'investimento')?.id
        if (!carteira) return a
        const cart = a.carteiras.find((w) => w.id === carteira)
        // Conta paga no cartão vira compra na fatura (só conta como gasto quando a fatura for paga).
        const noCartao = c.tipo === 'pagar' && cart?.tipo === 'cartao'
        const agora = new Date()
        const l: Lancamento = {
          id: novoId('l'),
          tipo: c.tipo === 'pagar' ? (noCartao ? 'compra_cartao' : 'saida') : 'entrada',
          fatura: noCartao ? faturaDe(hoje(), cart!.fechamento ?? 1, cart!.vencimento ?? 10) : undefined,
          valor: c.valor,
          descricao: c.parcela ? `${c.descricao} (${c.parcela.n}/${c.parcela.total})` : c.descricao,
          categoriaId: c.categoriaId,
          carteiraId: carteira,
          data: hoje(),
          hora: `${String(agora.getHours()).padStart(2, '0')}:${String(agora.getMinutes()).padStart(2, '0')}`,
          origem: 'painel',
        }
        const contas = a.contas.map((x): Conta => (x.id === id ? { ...x, status: 'paga', pagoEm: hoje(), lancId: l.id } : x))
        return { ...a, contas, lancamentos: [l, ...a.lancamentos] }
      })

    const reabrirConta = (id: string) =>
      mut((a) => {
        const c = a.contas.find((x) => x.id === id)
        if (!c || c.status !== 'paga') return a
        return {
          ...a,
          contas: a.contas.map((x): Conta => (x.id === id ? { ...x, status: 'aberta', pagoEm: undefined, lancId: undefined } : x)),
          lancamentos: a.lancamentos.filter((l) => l.id !== c.lancId),
        }
      })

    const limparDemo = () => {
      try {
        localStorage.removeItem(CHAVE)
      } catch {
        /* nada a limpar */
      }
    }

    return {
      s,
      carregando,
      temBanco,
      mut,
      entrar: async (email, senha) => {
        if (!supabase) return 'O login ainda não está ligado neste endereço. Use a demonstração.'
        const { data, error } = await supabase.auth.signInWithPassword({ email, password: senha })
        if (error || !data.user) return traduz(error?.message ?? '')
        limparDemo()
        try {
          await abrirConta(data.user.id, data.user.email ?? email)
        } catch {
          return 'Entrou, mas não consegui carregar seus dados. Tente de novo.'
        }
        return null
      },
      criarConta: async (nome, email, senha) => {
        if (!supabase) {
          // Sem banco (desenvolvimento local): cria uma conta que vive só no navegador.
          const v = estadoVazio()
          setS({ ...v, sessao: { logado: true, onboarding: false, demo: true, passo: 0 }, usuario: { ...v.usuario, nome, email } })
          return null
        }
        const origem = lerOrigem()
        // O aceite dos termos e da política fica gravado com a conta: versão aceita e hora (prova do consentimento, LGPD art. 8º).
        const termos = { versao: TERMOS_VERSAO, aceito_em: new Date().toISOString() }
        const { data, error } = await supabase.auth.signUp({ email, password: senha, options: { data: origem ? { nome, origem, termos } : { nome, termos } } })
        if (error) {
          rastrear('cadastro_erro', { motivo: motivoServidor(error.message) })
          return traduz(error.message)
        }
        if (!data.session || !data.user) {
          rastrear('cadastro_confirmar_email')
          return 'Conta criada. Confirme pelo link que mandamos no seu e-mail e depois entre.'
        }
        rastrear('cadastro_concluido')
        limparDemo()
        // O gatilho do banco já gravou a versão no perfil, mas sem IP (roda fora da requisição). Esta chamada grava a linha do histórico
        // com IP e navegador. Falhou: o cadastro segue, e o perfil continua com a versão e a hora.
        const aceite = await supabase.rpc('registrar_aceite', { p_versao: TERMOS_VERSAO })
        if (aceite.error) console.error('[termos] histórico do aceite não gravado:', aceite.error.message)
        try {
          await abrirConta(data.user.id, email)
        } catch {
          return 'Conta criada, mas não consegui abrir. Tente entrar.'
        }
        return null
      },
      recuperarSenha: async (email) => {
        if (!supabase) return 'A troca de senha ainda não está ligada neste endereço.'
        // O link do e-mail cai direto na tela de criar a senha nova.
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin + import.meta.env.BASE_URL + 'nova-senha' })
        return error ? 'Não consegui enviar o e-mail agora. Tente de novo daqui a pouco.' : null
      },
      trocarSenha: async (senha) => {
        if (!supabase) return 'A troca de senha ainda não está ligada neste endereço.'
        const { error } = await supabase.auth.updateUser({ password: senha })
        return error ? traduz(error.message) : null
      },
      gerarCodigo: async () => {
        if (s.sessao.demo || !supabase) return String(Math.floor(100000 + Math.random() * 900000))
        const { data, error } = await supabase.rpc('gerar_codigo_whats')
        return error ? null : (data as string)
      },
      aceitarTermos: async () => {
        // Versão e hora gravadas pelo banco (registrar_aceite); o painel nem tem permissão de escrever essas colunas. Se falhar, a pessoa
        // segue assim mesmo e a tela volta na próxima entrada: ninguém fica preso fora dos próprios dados por falha nossa.
        const r = !s.sessao.demo && supabase ? await supabase.rpc('registrar_aceite', { p_versao: TERMOS_VERSAO }) : null
        if (r?.error) console.error('[termos] aceite não gravado:', r.error.message)
        mut((a) => ({ ...a, usuario: { ...a.usuario, termos: TERMOS_VERSAO } }))
      },
      checarConfirmado: async () => {
        if (s.sessao.demo || !supabase || !userId.current) return s.usuario.verificado
        const { data } = await supabase.from('perfis').select('whats_verificado').eq('id', userId.current).maybeSingle()
        const ok = !!data?.whats_verificado
        // verificado não é gravado pelo painel (perfilDe não o envia): só atualiza a tela.
        if (ok && !s.usuario.verificado) mut((a) => ({ ...a, usuario: { ...a.usuario, verificado: true } }))
        return ok
      },
      entrarDemo: () => {
        userId.current = null
        gravado.current = null
        alvo.current = null
        setS(estadoDemo())
      },
      sair: () => {
        const eraDemo = s.sessao.demo
        limparDemo()
        userId.current = null
        gravado.current = null
        alvo.current = null
        setS(estadoVazio())
        if (!eraDemo) void supabase?.auth.signOut()
      },
      pagarConta,
      reabrirConta,
      vincularPagamento: (contaId, lancId) => mut((a) => religar(a, contaId, lancId)),
      soltarPagamento: (contaId, apagarPagamento = false) => mut((a) => soltar(a, contaId, apagarPagamento)),
      excluirLancamento: (id) =>
        mut((a) => ({
          ...a,
          lancamentos: a.lancamentos.filter((l) => l.id !== id),
          contas: a.contas.map((c): Conta => (c.lancId === id ? { ...c, status: 'aberta', pagoEm: undefined, lancId: undefined } : c)),
        })),
      // Só existe na demonstração: na conta de verdade quem muda a assinatura é o pagamento.
      simularStatus: (st) =>
        mut((a) => {
          if (!a.sessao.demo) return a
          const h = hoje()
          const base = { ...a.assinatura, status: st }
          if (st === 'trial') return { ...a, assinatura: { ...base, trialFim: somaDias(h, 5), proxCobranca: somaDias(h, 5) } }
          if (st === 'ativa') return { ...a, assinatura: { ...base, proxCobranca: `${somaMeses(h.slice(0, 7), 1)}-15` } }
          return { ...a, assinatura: { ...base, proxCobranca: somaDias(h, st === 'atrasada' ? 0 : -2) } }
        }),
      carregarExemplo: () =>
        mut((a) => {
          if (!a.sessao.demo) return a
          const d = estadoDemo()
          return { ...d, usuario: { ...d.usuario, ...a.usuario, ramo: 'beleza' }, prefs: a.prefs, assinatura: a.assinatura, categorias: categoriasPadrao('beleza') }
        }),
      recarregarAssinatura: async () => {
        if (!userId.current || !supabase || s.sessao.demo) return
        try {
          const assinatura = await carregarAssinatura()
          setS((a) => ({ ...a, assinatura }))
        } catch {
          /* sem conexão: a próxima tentativa resolve */
        }
      },
    }
  }, [s, carregando, mut, abrirConta])

  return <AppCtx.Provider value={ctx}>{children}</AppCtx.Provider>
}

export function useApp() {
  const c = useContext(AppCtx)
  if (!c) throw new Error('useApp fora do AppProvider')
  return c
}
