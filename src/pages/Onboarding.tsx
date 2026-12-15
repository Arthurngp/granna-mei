import { ArrowLeft, ArrowRight, LoaderCircle, Brush, Car, Check, HardHat, MessageCircle, Plus, Shirt, ShoppingBag, Sparkles, Trash2, Utensils, Wrench } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Conversa } from '../components/Conversa'
import { IconeCarteira } from '../components/Shell'
import { CampoDinheiro, Chave, Mascote, Seg, type Pose } from '../components/ui'
import { FAIXAS_FATURAMENTO, fluxoWhats, linkWhats, OCUPACAO_MIN, RAMOS, UFS } from '../lib/config'
import { evento } from '../lib/eventos'
import { mudarFixa } from '../lib/fixas'
import { salvarOnboardingVia, salvarPerfilPublico, type PerfilPublico } from '../lib/remoto'
import { documentoValido, hoje, mascaraCnpj, mascaraFone, mesAtual, primeiroNome, somaMeses, vencimentoNoMes } from '../lib/format'
import { categoriasDoRamo } from '../lib/seed'
import { novoId, useApp } from '../lib/store'
import type { Carteira, Conta, Estado, Fixa, TipoCarteira } from '../lib/tipos'

const ICONE_RAMO: Record<string, typeof Brush> = { beleza: Brush, alimentacao: Utensils, comercio: ShoppingBag, servicos: Wrench, obras: HardHat, transporte: Car, moda: Shirt, outro: Sparkles }

interface CarteiraOb {
  id: string
  tipo: TipoCarteira
  nome: string
  dica: string
  on: boolean
  saldo: number
  /** Conta acrescentada pela pessoa (segundo banco, investimento): pode remover e renomear */
  livre?: boolean
}
interface CartaoOb {
  id: string
  nome: string
  /** 0 = ainda não escolheu */
  fechamento: number
  vencimento: number
  pagaCom: string
}
const DIAS_MES = Array.from({ length: 31 }, (_, i) => i + 1)
interface FixaOb {
  id: string
  nome: string
  categoriaId: string
  on: boolean
  valor: number
  dia: number
  das?: boolean
  livre?: boolean
}

const HORAS = Array.from({ length: 16 }, (_, i) => `${String(i + 6).padStart(2, '0')}:00`)

const GUIA: { pose: Pose; titulo: string; texto: string }[] = [
  { pose: 'laptop', titulo: 'Prazer, eu sou a Granninha!', texto: 'Vou cuidar do dinheiro do seu negócio com você. Primeiro, me conta do seu negócio.' },
  { pose: 'loja', titulo: 'Qual é o seu ramo?', texto: 'Assim eu já separo seus ganhos e gastos do jeito certo.' },
  { pose: 'moedas', titulo: 'Onde fica o seu dinheiro?', texto: 'Marque as contas que você usa e quanto tem em cada uma hoje. Pode pôr mais de um banco.' },
  { pose: 'calculadora', titulo: 'Você usa cartão de crédito?', texto: 'Me conta seus cartões e os dias da fatura. A compra no cartão entra nos seus gastos quando você paga a fatura.' },
  { pose: 'calendario', titulo: 'Quais contas chegam todo mês?', texto: 'Marque as que você tem. Elas entram na sua lista de contas a pagar, com o dia do vencimento.' },
  // Só diz o que é verdade hoje: o lembrete de conta vencendo está sendo liberado aos poucos, então a escolha fica guardada e nada mais é prometido.
  { pose: 'sino', titulo: 'Lembretes de conta', texto: 'Escolha o horário e a antecedência que preferir. Os lembretes estão sendo liberados aos poucos, e a sua escolha já fica guardada.' },
  { pose: 'hero', titulo: 'Último passo: confirme seu WhatsApp', texto: 'É assim que eu sei que o número é seu. Sem isso, eu não consigo anotar o que você me mandar.' },
  // Passo EXTRA, só depois de confirmar o número, e opcional: perguntar antes pioraria o abandono em "confirmar WhatsApp".
  { pose: 'duvida', titulo: 'Quer me contar mais?', texto: 'Se quiser, me conta um pouco sobre você. É opcional, e me ajuda a ser mais útil para quem trabalha como você.' },
]
/** Passos do cadastro de verdade (o extra "Quer me contar mais?" não conta na barra nem em "x de 7"). */
const PASSOS = GUIA.length - 1
const PASSO_PERFIL = PASSOS

/** Data AAAA-MM-DD que existe e é plausível: de 1920 até 14 anos atrás. (O campo é opcional: vazio nem chega aqui.) */
function nascimentoValido(v: string): boolean {
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return false
  const [a, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const dt = new Date(a, mes - 1, d)
  if (dt.getFullYear() !== a || dt.getMonth() !== mes - 1 || dt.getDate() !== d) return false
  return a >= 1920 && a <= new Date().getFullYear() - 14
}

export default function Onboarding() {
  const { s, mut, sair, gerarCodigo, checarConfirmado } = useApp()
  const [confirmado, setConfirmado] = useState(false)
  const [codigo, setCodigo] = useState<string | null>(null)
  // Quem já terminou os dados e está esperando a Granninha confirmar o número volta direto para esse
  // passo se recarregar a página. Antes caía no passo 1 e tinha de preencher os 6 passos de novo.
  const [passo, setPassoLocal] = useState(s.sessao.passo >= 6 ? 6 : 0)
  /**
   * Cadastro novo: só o WhatsApp aqui, o resto pela conversa (config.ts, fluxoWhats). Só para quem começa do zero: quem já está no meio do
   * cadastro antigo termina nele. No passo de confirmar, o ramo separa os dois: o cadastro antigo sempre grava o ramo, o novo nunca (é perguntado na
   * conversa). Sem isso, quem preencheu as 7 telas e só falta confirmar seria marcado como cadastro novo, e a conversa perguntaria tudo de novo.
   */
  const [novo] = useState(() => fluxoWhats() && (s.sessao.passo === 0 || (s.sessao.passo >= 6 && !s.usuario.ramo)))

  // Pré-preenchidos com o que já foi salvo: voltar do último passo não pode apagar o que ele escreveu.
  const [negocio, setNegocio] = useState(s.usuario.negocio)
  const [cnpj, setCnpj] = useState(s.usuario.cnpj)
  const [fone, setFone] = useState(s.usuario.whats)
  const [ramo, setRamo] = useState(s.usuario.ramo)
  // "Outro ramo" só vale com a ocupação dita pela pessoa (obrigatória); guardada à parte, como o resto do perfil do público.
  const [ocupacao, setOcupacao] = useState('')
  const ocupacaoGravada = useRef(false)
  // Passo extra "Quer me contar mais?" (tudo opcional).
  const [nasc, setNasc] = useState('')
  const [cidade, setCidade] = useState('')
  const [uf, setUf] = useState('')
  const [fatur, setFatur] = useState('')
  const [salvandoPerfil, setSalvandoPerfil] = useState(false)
  // Carteiras, cartões e fixas também abrem com o que já está salvo (auditoria A10): quem recarrega no último passo, volta e conclui de novo
  // perdia bancos, cartões, contas de todo mês e as contas já pagas, trocados pelo padrão desta tela.
  const salvas = s.carteiras.filter((c) => c.tipo !== 'cartao')
  const [carteiras, setCarteiras] = useState<CarteiraOb[]>(() => {
    const base: CarteiraOb[] = [
      { id: 'banco', tipo: 'banco', nome: 'Conta do banco', dica: 'Pix, transferência e cartão de débito', on: true, saldo: 0 },
      { id: 'dinheiro', tipo: 'dinheiro', nome: 'Dinheiro', dica: 'O que fica na gaveta ou na carteira', on: false, saldo: 0 },
      { id: 'maquininha', tipo: 'maquininha', nome: 'Maquininha', dica: 'Vendas no cartão que ainda vão cair', on: false, saldo: 0 },
    ]
    if (!salvas.length) return base
    const dica = (t: string) => (t === 'investimento' ? 'Dinheiro guardado. Fica fora do caixa do mês.' : t === 'banco' ? 'Outra conta de banco' : '')
    return [
      ...base.map((b) => {
        const c = salvas.find((x) => x.id === b.id)
        return c ? { ...b, nome: c.nome, on: true, saldo: c.saldoInicial } : { ...b, on: false }
      }),
      ...salvas.filter((c) => !base.some((b) => b.id === c.id)).map((c) => ({ id: c.id, tipo: c.tipo, nome: c.nome, dica: dica(c.tipo), on: true, saldo: c.saldoInicial, livre: true })),
    ]
  })
  const [padrao, setPadrao] = useState(salvas.find((c) => c.padrao)?.id ?? 'banco')
  const cartoesSalvos = s.carteiras.filter((c) => c.tipo === 'cartao')
  const [usaCartao, setUsaCartao] = useState<boolean | null>(cartoesSalvos.length ? true : null)
  const [cartoes, setCartoes] = useState<CartaoOb[]>(
    cartoesSalvos.map((k) => ({ id: k.id, nome: k.nome, fechamento: k.fechamento ?? 0, vencimento: k.vencimento ?? 0, pagaCom: k.contaPagamentoId ?? '' })),
  )
  const pagadoras = carteiras.filter((c) => c.on && (c.tipo === 'banco' || c.tipo === 'dinheiro'))
  const novoCartao = (): CartaoOb => ({ id: novoId('k'), nome: '', fechamento: 0, vencimento: 0, pagaCom: pagadoras.find((c) => c.id === padrao)?.id ?? pagadoras[0]?.id ?? '' })
  // As de fábrica gravam como fx-<id>; as demais (criadas aqui ou pelo WhatsApp) voltam com o id salvo, para as contas continuarem ligadas a elas.
  const [fixas, setFixas] = useState<FixaOb[]>(() => {
    const base: FixaOb[] = [
      { id: 'das', nome: 'DAS do MEI', categoriaId: 'impostos', on: true, valor: 86.05, dia: 20, das: true },
      { id: 'aluguel', nome: 'Aluguel', categoriaId: 'aluguel', on: false, valor: 0, dia: 10 },
      { id: 'internet', nome: 'Internet', categoriaId: 'contas-casa', on: false, valor: 0, dia: 15 },
      { id: 'luz', nome: 'Luz', categoriaId: 'contas-casa', on: false, valor: 0, dia: 10 },
      { id: 'celular', nome: 'Celular', categoriaId: 'contas-casa', on: false, valor: 0, dia: 5 },
    ]
    if (!s.fixas.length) return base
    return [
      ...base.map((b) => {
        const f = s.fixas.find((x) => x.id === `fx-${b.id}`)
        return f ? { ...b, nome: f.descricao, on: true, valor: f.valor, dia: f.dia, categoriaId: f.categoriaId ?? b.categoriaId } : { ...b, on: false }
      }),
      ...s.fixas
        .filter((f) => !base.some((b) => `fx-${b.id}` === f.id))
        .map((f) => ({ id: f.id, nome: f.descricao, categoriaId: f.categoriaId ?? 'outras-saidas', on: true, valor: f.valor, dia: f.dia, das: f.das, livre: true })),
    ]
  })
  // O resumo da semana ainda não existe: a tela não o oferece mais, e o perfil segue gravando o padrão de sempre (segunda, 08:00).
  const resumoDia = 1
  const resumoHora = '08:00'
  const [lembreteHora, setLembreteHora] = useState(s.prefs.lembreteHora)
  const [antecedencia, setAntecedencia] = useState(String(s.prefs.antecedencia))

  const foneOk = fone.replace(/\D/g, '').length >= 10
  /**
   * O passo 1 tem duas telas (pedido do Arthur em 2026-11-24): primeiro SÓ o WhatsApp, depois os dados do negócio. Com anúncio rodando, 5 de 8
   * pessoas saíam da primeira tela, que pedia nome do negócio, documento e WhatsApp de uma vez, e não deixavam contato nenhum. O número do passo
   * NÃO muda (as duas telas são o passo 0): o admin mede o cadastro por `onboarding_passo`, e mexer nessa numeração embaralharia a medição.
   * Quem volta com o telefone já gravado cai direto na segunda tela.
   */
  const [parte, setParte] = useState<0 | 1>(s.usuario.whats.replace(/\D/g, '').length >= 10 ? 1 : 0)
  const cnpjOk = documentoValido(cnpj)

  /** O que ainda falta no passo atual. Vazio = pode avançar. */
  const falta = useMemo(() => {
    if (passo === 0 && parte === 0) {
      if (!foneOk) return 'Digite seu WhatsApp com DDD.'
    }
    if (passo === 0 && parte === 1) {
      if (negocio.trim().length < 2) return 'Diga o nome do seu negócio.'
      if (!cnpjOk) return 'Esse CNPJ ou CPF não confere. Revise os números ou deixe em branco.'
      // O telefone é da primeira tela: se ficou inválido (voltou e apagou), o aviso manda para lá em vez de travar aqui sem explicação.
      if (!foneOk) return 'Volte e digite seu WhatsApp com DDD.'
    }
    if (passo === 1 && !ramo) return 'Escolha o ramo mais parecido com o seu.'
    if (passo === 1 && ramo === 'outro' && ocupacao.trim().length < OCUPACAO_MIN) return 'Me conta qual é a sua ocupação.'
    if (passo === PASSO_PERFIL && nasc && !nascimentoValido(nasc)) return 'Confira a data de nascimento.'
    if (passo === 2) {
      if (!carteiras.some((c) => c.on && c.tipo !== 'investimento')) return 'Marque pelo menos uma conta ou o dinheiro.'
      if (carteiras.some((c) => c.on && !c.nome.trim())) return 'Dê um nome para cada conta (ex.: Nubank).'
      const p = carteiras.find((c) => c.id === padrao)
      if (!p?.on || p.tipo === 'investimento') return 'Escolha qual é a principal.'
    }
    if (passo === 3) {
      if (usaCartao === null) return 'Me diga se você usa cartão de crédito.'
      if (usaCartao) {
        if (!cartoes.length) return 'Acrescente pelo menos um cartão.'
        const c = cartoes.find((x) => !x.nome.trim() || !x.fechamento || !x.vencimento || !x.pagaCom)
        if (c) return !c.nome.trim() ? 'Dê um nome para o cartão (ex.: Nubank).' : !c.fechamento ? 'Falta o dia em que a fatura fecha.' : !c.vencimento ? 'Falta o dia em que a fatura vence.' : 'Escolha de qual conta sai o pagamento da fatura.'
      }
    }
    if (passo === 4) {
      const semNome = fixas.find((f) => f.on && !f.nome.trim())
      if (semNome) return 'Dê um nome para a conta nova, ou remova.'
      const semValor = fixas.find((f) => f.on && f.valor <= 0)
      if (semValor) return `Falta o valor de ${semValor.nome}.`
    }
    return ''
  }, [passo, parte, negocio, cnpjOk, foneOk, ramo, ocupacao, nasc, carteiras, padrao, fixas, usaCartao, cartoes])

  /**
   * Grava o contato assim que a pessoa sai do passo 1. Antes só gravava no fim do passo 6 (`salvarDados`), então quem abandonava
   * no meio não deixava número nenhum e não dava para saber quem era nem onde parou. O número continua NÃO confirmado.
   */
  const salvarContato = () => mut((a) => ({ ...a, usuario: { ...a.usuario, negocio: negocio.trim(), cnpj, whats: fone } }))

  /**
   * Grava o contato SEM esperar o "Continuar" (pedido do Arthur em 2026-11-24). Com anúncio rodando, a maioria de quem criava a conta saía na primeira
   * tela, e o que já tinha sido digitado se perdia: no admin sobrava só nome e e-mail, sem telefone para chamar a pessoa de volta.
   * Assim que o WhatsApp tem DDD e número, espera a pessoa parar de digitar e grava o que já é válido: o telefone, o nome do negócio (se já tem) e o
   * documento (só se confere). O número continua NÃO confirmado. Não roda no modo demonstração nem para quem já confirmou (trocar o número de quem já
   * confirmou derruba a confirmação, e isso só pode acontecer com um toque da pessoa, nunca enquanto ela digita).
   */
  const foneGravado = s.usuario.whats
  const negocioGravado = s.usuario.negocio
  const jaConfirmou = s.usuario.verificado
  const demo = s.sessao.demo
  useEffect(() => {
    if (passo !== 0 || demo || jaConfirmou || !foneOk) return
    const neg = negocio.trim().length >= 2 ? negocio.trim() : negocioGravado
    if (fone === foneGravado && neg === negocioGravado) return
    const t = window.setTimeout(() => {
      mut((a) => ({ ...a, usuario: { ...a.usuario, whats: fone, negocio: neg, ...(cnpjOk && cnpj ? { cnpj } : {}) } }))
    }, 900)
    return () => window.clearTimeout(t)
  }, [passo, demo, jaConfirmou, foneOk, fone, negocio, cnpj, cnpjOk, foneGravado, negocioGravado, mut])

  /** Ocupação de quem é de "Outro ramo". Gravação à parte: se falhar, o cadastro segue (ver salvarPerfilPublico). */
  const salvarOcupacao = () => {
    if (s.sessao.demo) return
    if (ramo === 'outro') {
      ocupacaoGravada.current = true
      void salvarPerfilPublico({ ocupacao: ocupacao.trim() })
    } else if (ocupacaoGravada.current) {
      // Escolheu "Outro", gravou, e depois voltou e mudou de ramo: não deixa a ocupação antiga para trás.
      ocupacaoGravada.current = false
      void salvarPerfilPublico({ ocupacao: '' })
    }
  }

  const temPerfil = !!(nasc || cidade.trim() || uf || fatur)
  const abrirPerfil = () => {
    evento('perfil_aberto')
    setPassoLocal(PASSO_PERFIL)
  }
  const pularPerfil = () => {
    evento('perfil_pulado')
    concluir()
  }
  const salvarPerfil = async () => {
    setSalvandoPerfil(true)
    const dados: PerfilPublico = { perfil_em: new Date().toISOString() }
    if (nasc) dados.nascimento = nasc
    if (cidade.trim()) dados.cidade = cidade.trim()
    if (uf) dados.uf = uf
    if (fatur) dados.faturamento_faixa = fatur
    const gravou = s.sessao.demo ? false : await salvarPerfilPublico(dados)
    evento('perfil_salvo', { gravou: gravou ? 'sim' : 'nao' })
    setSalvandoPerfil(false)
    // Gravar é um favor da pessoa, não uma exigência: se não gravar, ela entra no painel do mesmo jeito.
    concluir()
  }

  const salvarDados = () =>
    mut((a) => {
      const h = hoje()
      const cs: Carteira[] = carteiras.filter((c) => c.on).map((c) => ({ id: c.id, nome: c.nome.trim(), tipo: c.tipo, saldoInicial: c.saldo, padrao: c.id === padrao }))
      if (usaCartao) {
        for (const k of cartoes) {
          cs.push({ id: k.id, nome: k.nome.trim().toLowerCase().startsWith('cartão') ? k.nome.trim() : `Cartão ${k.nome.trim()}`, tipo: 'cartao', saldoInicial: 0, padrao: false, fechamento: k.fechamento, vencimento: k.vencimento, contaPagamentoId: k.pagaCom })
        }
      }
      // Carteira com lançamento não sai, mesmo desmarcada (a mesma regra do Ajustes; o banco também recusa, A19).
      for (const c of a.carteiras) {
        if (!cs.some((x) => x.id === c.id) && a.lancamentos.some((l) => l.carteiraId === c.id || l.carteiraDestinoId === c.id)) cs.push({ ...c, padrao: false })
      }
      const idFixa = (id: string) => (a.fixas.some((x) => x.id === id) ? id : `fx-${id}`)
      const fx: Fixa[] = fixas.filter((f) => f.on).map((f) => ({ id: idFixa(f.id), descricao: f.nome.trim(), valor: f.valor, dia: f.dia, categoriaId: f.categoriaId, das: f.das }))
      // Contas: as que já existem ficam. Fixa que já existia segue a regra do Ajustes: mudou, as contas abertas acompanham (mudarFixa); saiu,
      // só as abertas saem. Paga não se toca. Só a fixa nova ganha as contas dos próximos meses.
      const ficam = new Set(fx.map((f) => f.id))
      let b: Estado = { ...a, contas: a.contas.filter((c) => !(c.status === 'aberta' && c.fixaId && a.fixas.some((x) => x.id === c.fixaId) && !ficam.has(c.fixaId))) }
      for (const f of fx) {
        const velha = a.fixas.find((x) => x.id === f.id)
        if (!velha) continue
        const p = {
          ...(velha.descricao !== f.descricao ? { descricao: f.descricao } : {}),
          ...(velha.valor !== f.valor ? { valor: f.valor } : {}),
          ...(velha.dia !== f.dia ? { dia: f.dia } : {}),
        }
        if (Object.keys(p).length) b = mudarFixa(b, f.id, p)
      }
      const contas: Conta[] = [...b.contas]
      for (const f of fx.filter((f) => !a.fixas.some((x) => x.id === f.id))) {
        for (let k = 0; k < 3; k++) {
          const venc = vencimentoNoMes(somaMeses(mesAtual(), k), f.dia)
          if (venc < h) continue
          contas.push({ id: novoId('c'), tipo: 'pagar', descricao: f.descricao, valor: f.valor, vencimento: venc, status: 'aberta', categoriaId: f.categoriaId, fixaId: f.id, das: f.das })
        }
      }
      return {
        ...a,
        sessao: { ...a.sessao, passo: 6 },
        usuario: { ...a.usuario, negocio: negocio.trim(), cnpj, whats: fone, ramo },
        categorias: categoriasDoRamo(a.categorias, ramo),
        carteiras: cs.map((c) => ({ ...a.carteiras.find((x) => x.id === c.id), ...c })),
        fixas: fx,
        contas,
        prefs: { ...a.prefs, resumoDia, resumoHora, lembreteHora, antecedencia: Number(antecedencia) },
      }
    })

  /** Guarda o passo mais avançado que a pessoa alcançou, para medir onde o cadastro trava. */
  const setPasso = (p: number) => {
    setPassoLocal(p)
    if (p > s.sessao.passo) {
      evento('onboarding_passo', { passo: p })
      mut((a) => ({ ...a, sessao: { ...a.sessao, passo: p } }))
    }
  }

  const concluir = () => {
    evento('onboarding_concluido')
    mut((a) => ({ ...a, sessao: { ...a.sessao, onboarding: true, passo: 7 } }))
  }

  // Último passo: gera o código e fica conferindo no banco até a Granninha confirmar o número.
  useEffect(() => {
    if (passo === 6 && !codigo) void gerarCodigo().then(setCodigo)
  }, [passo, codigo, gerarCodigo])
  useEffect(() => {
    if (passo !== 6 || confirmado) return
    let vivo = true
    const t = setInterval(async () => {
      if (vivo && (await checarConfirmado())) setConfirmado(true)
    }, 3000)
    return () => {
      vivo = false
      clearInterval(t)
    }
  }, [passo, confirmado, checarConfirmado])

  /**
   * Cadastro novo, ao sair da tela do WhatsApp: grava o número e o mínimo para a conta funcionar (uma conta de banco principal, as categorias e os
   * lembretes de sempre) e vai direto para confirmar no WhatsApp. Ramo, bancos, cartão e contas de todo mês vêm na conversa.
   */
  const salvarMinimo = () => {
    mut((a) => ({
      ...a,
      sessao: { ...a.sessao, passo: 6 },
      usuario: { ...a.usuario, whats: fone },
      categorias: categoriasDoRamo(a.categorias, a.usuario.ramo || 'outro'),
      carteiras: a.carteiras.length ? a.carteiras : [{ id: 'banco', nome: 'Conta do banco', tipo: 'banco', saldoInicial: 0, padrao: true }],
      prefs: { ...a.prefs, resumoDia, resumoHora },
    }))
    if (!s.sessao.demo) void salvarOnboardingVia('whats')
  }
  // Quem recarrega no passo de confirmar pelo cadastro novo: a marca vai de novo (é idempotente e pode ter falhado da primeira vez).
  useEffect(() => {
    if (novo && passo === 6 && !s.sessao.demo) void salvarOnboardingVia('whats')
  }, [novo, passo, s.sessao.demo])

  const g = GUIA[passo]
  const nome = primeiroNome(s.usuario.nome)
  // Cadastro novo tem 2 telas: o WhatsApp e a confirmação.
  const totalPassos = novo ? 2 : PASSOS
  const passoVisivel = novo ? (passo >= 6 ? 1 : 0) : passo
  const mudaCarteira = (i: number, p: Partial<CarteiraOb>) => {
    setCarteiras((cs) => {
      const novo = cs.map((c, k) => (k === i ? { ...c, ...p } : c))
      const atual = novo.find((c) => c.id === padrao)
      if (!atual?.on || atual.tipo === 'investimento') {
        const prim = novo.find((c) => c.on && c.tipo !== 'investimento')
        if (prim) setPadrao(prim.id)
      }
      return novo
    })
  }
  const mudaCartao = (id: string, p: Partial<CartaoOb>) => setCartoes((cs) => cs.map((c) => (c.id === id ? { ...c, ...p } : c)))
  const mudaFixa = (id: string, p: Partial<FixaOb>) => setFixas((fs) => fs.map((f) => (f.id === id ? { ...f, ...p } : f)))

  return (
    <div className="ob">
      {confirmado && <Confete />}
      <div className="ob-topo">
        <div className="faixa-topo">
          <button type="button" className="icone-btn" aria-label={passo === 0 && parte === 0 ? 'Sair' : 'Voltar'} onClick={() => (novo && passo === 6 ? (setParte(0), setPassoLocal(0)) : passo === 0 && parte === 1 ? setParte(0) : passo === 0 ? sair() : setPasso(passo - 1))}>
            <ArrowLeft size={22} />
          </button>
          <div className="ob-passos" role="progressbar" aria-valuemin={1} aria-valuemax={totalPassos} aria-valuenow={Math.min(passoVisivel + 1, totalPassos)} aria-label="Progresso do cadastro">
            {Array.from({ length: totalPassos }, (_, i) => (
              <i key={i} className={i < passoVisivel ? 'feito' : i === passoVisivel ? 'atual' : ''} />
            ))}
          </div>
          <span className="ob-cont num">{passo < PASSOS ? `${passoVisivel + 1} de ${totalPassos}` : 'Opcional'}</span>
        </div>
      </div>

      <div className="ob-corpo" key={`${passo}-${passo === 0 ? parte : 0}`}>
        <div className="ob-guia">
          <Mascote pose={passo === 6 && confirmado ? 'festa' : g.pose} tam={104} anim={confirmado ? 'pula' : 'flutua'} />
          <div className="balao">
            <h1>{novo && passo === 6 && confirmado ? `Número confirmado${nome ? `, ${nome}` : ''}!` : passo === 6 && confirmado ? `Tudo pronto${nome ? `, ${nome}` : ''}!` : passo === 0 && parte === 1 ? 'Agora me conta do seu negócio' : passo === 0 && nome ? `Prazer, ${nome}! Eu sou a Granninha.` : g.titulo}</h1>
            <p>{novo && passo === 6 && confirmado ? 'Agora a gente continua no WhatsApp: te mandei umas perguntas rápidas por lá pra deixar tudo do seu jeito. Pode responder quando quiser.' : novo && passo === 6 ? 'Toque no botão verde, envie a mensagem e pronto. O resto a gente configura conversando por lá, em poucas perguntas.' : passo === 6 && confirmado ? 'Seu número está confirmado e eu já te respondi no WhatsApp. Agora é só me mandar o que entrou ou saiu.' : passo === 0 && parte === 0 ? 'Vou cuidar do dinheiro do seu negócio com você. Pra começar, me passa o seu WhatsApp.' : passo === 0 ? 'É só o nome. O CNPJ ou CPF é opcional, você pode pôr depois.' : g.texto}</p>
          </div>
        </div>

        {passo === 0 && parte === 0 && (
          <div className="pilha">
            <label className="campo">
              <span>Seu WhatsApp</span>
              <input
                className="entrada num"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                value={fone}
                onChange={(e) => setFone(mascaraFone(e.target.value))}
                placeholder="(81) 90000-0000"
              />
              <small>{novo ? 'É por este número que você vai conversar comigo. O resto a gente configura por lá, em poucas perguntas.' : 'É por este número que você vai conversar comigo. Eu confirmo com você por lá.'}</small>
            </label>
          </div>
        )}

        {passo === 0 && parte === 1 && (
          <div className="pilha">
            <label className="campo">
              <span>Nome do seu negócio</span>
              <input className="entrada" value={negocio} onChange={(e) => setNegocio(e.target.value)} placeholder="Ex.: Studio Camila" autoComplete="organization" />
            </label>
            <label className="campo">
              <span>CNPJ ou CPF (opcional)</span>
              <input className="entrada num" inputMode="numeric" value={cnpj} onChange={(e) => setCnpj(mascaraCnpj(e.target.value))} placeholder="CNPJ do MEI ou seu CPF" />
            </label>
          </div>
        )}

        {passo === 1 && (
          <>
            <div className="opcoes">
              {RAMOS.map((r) => {
                const I = ICONE_RAMO[r.id]
                return (
                  <button type="button" key={r.id} className="opcao" aria-pressed={ramo === r.id} onClick={() => setRamo(r.id)}>
                    {ramo === r.id && (
                      <span className="visto">
                        <Check size={14} strokeWidth={3} />
                      </span>
                    )}
                    <span className="ic">
                      <I size={19} />
                    </span>
                    <b>{r.nome}</b>
                    <small>{r.id === 'outro' ? 'Me conta qual é o seu' : r.ex}</small>
                  </button>
                )
              })}
            </div>
            {ramo === 'outro' && (
              <label className="campo" style={{ marginTop: 14 }}>
                <span>Qual é a sua ocupação?</span>
                <input
                  className="entrada"
                  value={ocupacao}
                  onChange={(e) => setOcupacao(e.target.value.slice(0, 60))}
                  placeholder="Ex.: fotógrafa, tatuador, mecânico"
                  autoComplete="off"
                  maxLength={60}
                  aria-required="true"
                />
                <small>Preciso saber para organizar seus ganhos e gastos do jeito certo.</small>
              </label>
            )}
          </>
        )}

        {passo === PASSO_PERFIL && (
          <div className="pilha">
            <div className="card pilha">
              <label className="campo">
                <span>Data de nascimento</span>
                <input className="entrada num" type="date" value={nasc} min="1920-01-01" max={`${new Date().getFullYear() - 14}-12-31`} onChange={(e) => setNasc(e.target.value)} />
              </label>
              <div className="dupla" style={{ gridTemplateColumns: 'minmax(0, 1fr) 92px' }}>
                <label className="campo">
                  <span>Cidade</span>
                  <input className="entrada" value={cidade} onChange={(e) => setCidade(e.target.value.slice(0, 60))} placeholder="Ex.: Recife" autoComplete="address-level2" maxLength={60} />
                </label>
                <label className="campo">
                  <span>UF</span>
                  <select className="entrada" value={uf} onChange={(e) => setUf(e.target.value)} aria-label="Estado (UF)">
                    <option value="">UF</option>
                    {UFS.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="campo">
                <span>Quanto o seu negócio fatura por mês?</span>
                <select className="entrada" value={fatur} onChange={(e) => setFatur(e.target.value)}>
                  <option value="">Escolha uma faixa</option>
                  {FAIXAS_FATURAMENTO.map((f) => (
                    <option key={f.v} value={f.v}>
                      {f.r}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="suave pq">Tudo aqui é opcional e só a equipe da Granninha vê. Se você apagar sua conta, isso some junto.</p>
          </div>
        )}

        {passo === 2 && (
          <div className="pilha">
            {carteiras.map((c, i) => (
              <div key={c.id} className={`item-ob ${c.on ? 'ligado' : ''}`}>
                <div className="cab">
                  <span className="selo" style={{ background: 'var(--mist)', color: 'var(--indigo)' }}>
                    <IconeCarteira tipo={c.tipo} size={19} />
                  </span>
                  <div className="cresce">
                    <b>{c.nome || (c.tipo === 'investimento' ? 'Investimento' : 'Outro banco')}</b>
                    <small>{c.dica}</small>
                  </div>
                  {c.livre ? (
                    <button type="button" className="icone-btn" aria-label={`Remover ${c.nome || 'conta'}`} onClick={() => setCarteiras((cs) => cs.filter((x) => x.id !== c.id))}>
                      <Trash2 size={19} />
                    </button>
                  ) : (
                    <Chave ligado={c.on} onChange={(v) => mudaCarteira(i, { on: v })} rotulo={`Usar ${c.nome}`} />
                  )}
                </div>
                {c.on && (
                  <div className="abre">
                    {(c.tipo === 'banco' || c.tipo === 'investimento') && (
                      <label className="campo">
                        <span>{c.tipo === 'investimento' ? 'Onde? (ex.: XP, poupança)' : 'Qual banco? (ex.: Nubank, Itaú)'}</span>
                        <input className="entrada" value={c.nome} onChange={(e) => mudaCarteira(i, { nome: e.target.value })} placeholder={c.tipo === 'investimento' ? 'XP' : 'Nubank'} />
                      </label>
                    )}
                    <label className="campo">
                      <span>Quanto tem aí hoje?</span>
                      <CampoDinheiro valor={c.saldo} onChange={(v) => mudaCarteira(i, { saldo: v })} />
                    </label>
                    {c.tipo !== 'investimento' && (
                      <button type="button" className="radio-linha" aria-pressed={padrao === c.id} onClick={() => setPadrao(c.id)}>
                        <i />
                        Principal: a conta que você mais usa
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
            <div className="dupla">
              <button type="button" className="btn btn-sec" onClick={() => setCarteiras((cs) => [...cs, { id: novoId('w'), tipo: 'banco', nome: '', dica: 'Outra conta de banco', on: true, saldo: 0, livre: true }])}>
                <Plus size={18} />
                Outro banco
              </button>
              <button type="button" className="btn btn-sec" onClick={() => setCarteiras((cs) => [...cs, { id: novoId('w'), tipo: 'investimento', nome: '', dica: 'Dinheiro guardado. Fica fora do caixa do mês.', on: true, saldo: 0, livre: true }])}>
                <Plus size={18} />
                Investimento
              </button>
            </div>
          </div>
        )}

        {passo === 3 && (
          <div className="pilha">
            <div className="opcoes duas">
              <button type="button" className="opcao" aria-pressed={usaCartao === true} onClick={() => { setUsaCartao(true); if (!cartoes.length) setCartoes([novoCartao()]) }}>
                {usaCartao === true && (
                  <span className="visto">
                    <Check size={14} strokeWidth={3} />
                  </span>
                )}
                <span className="ic">
                  <IconeCarteira tipo="cartao" size={19} />
                </span>
                <b>Uso cartão de crédito</b>
                <small>No negócio ou misturado</small>
              </button>
              <button type="button" className="opcao" aria-pressed={usaCartao === false} onClick={() => setUsaCartao(false)}>
                {usaCartao === false && (
                  <span className="visto">
                    <Check size={14} strokeWidth={3} />
                  </span>
                )}
                <span className="ic">
                  <Check size={19} />
                </span>
                <b>Não uso</b>
                <small>Dá para cadastrar depois</small>
              </button>
            </div>
            {usaCartao &&
              cartoes.map((k) => (
                <div key={k.id} className="item-ob ligado">
                  <div className="cab">
                    <span className="selo" style={{ background: 'var(--mist)', color: 'var(--indigo)' }}>
                      <IconeCarteira tipo="cartao" size={19} />
                    </span>
                    <div className="cresce">
                      <input className="entrada" aria-label="Nome do cartão" value={k.nome} onChange={(e) => mudaCartao(k.id, { nome: e.target.value })} placeholder="Nome do cartão (ex.: Nubank)" />
                    </div>
                    {cartoes.length > 1 && (
                      <button type="button" className="icone-btn" aria-label="Remover cartão" onClick={() => setCartoes((cs) => cs.filter((x) => x.id !== k.id))}>
                        <Trash2 size={19} />
                      </button>
                    )}
                  </div>
                  <div className="abre">
                    <div className="dupla">
                      <label className="campo">
                        <span>A fatura fecha dia</span>
                        <select className="entrada num" value={k.fechamento} onChange={(e) => mudaCartao(k.id, { fechamento: Number(e.target.value) })}>
                          <option value={0}>Escolha</option>
                          {DIAS_MES.map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="campo">
                        <span>E vence dia</span>
                        <select className="entrada num" value={k.vencimento} onChange={(e) => mudaCartao(k.id, { vencimento: Number(e.target.value) })}>
                          <option value={0}>Escolha</option>
                          {DIAS_MES.map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <label className="campo">
                      <span>A fatura é paga com</span>
                      <select className="entrada" value={k.pagaCom} onChange={(e) => mudaCartao(k.id, { pagaCom: e.target.value })}>
                        {pagadoras.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.nome || 'Conta do banco'}
                          </option>
                        ))}
                      </select>
                    </label>
                    <small className="suave">Os dois dias estão no app do banco, na tela da fatura.</small>
                  </div>
                </div>
              ))}
            {usaCartao && (
              <button type="button" className="btn btn-sec" onClick={() => setCartoes((cs) => [...cs, novoCartao()])}>
                <Plus size={18} />
                Outro cartão
              </button>
            )}
          </div>
        )}

        {passo === 4 && (
          <div className="pilha">
            {fixas.map((f) => (
              <div key={f.id} className={`item-ob ${f.on ? 'ligado' : ''}`}>
                <div className="cab">
                  <div className="cresce">
                    {f.livre ? (
                      <input className="entrada" value={f.nome} onChange={(e) => mudaFixa(f.id, { nome: e.target.value })} placeholder="Nome da conta" autoFocus />
                    ) : (
                      <>
                        <b>{f.nome}</b>
                        {f.das && <small>O imposto mensal de todo MEI. Confira o valor no seu boleto.</small>}
                      </>
                    )}
                  </div>
                  {f.livre ? (
                    <button type="button" className="icone-btn" aria-label="Remover conta" onClick={() => setFixas((fs) => fs.filter((x) => x.id !== f.id))}>
                      <Trash2 size={19} />
                    </button>
                  ) : (
                    <Chave ligado={f.on} onChange={(v) => mudaFixa(f.id, { on: v })} rotulo={`Tenho ${f.nome}`} />
                  )}
                </div>
                {f.on && (
                  <div className="abre dupla">
                    <label className="campo">
                      <span>Valor</span>
                      <CampoDinheiro valor={f.valor} onChange={(v) => mudaFixa(f.id, { valor: v })} />
                    </label>
                    <label className="campo">
                      <span>Vence todo dia</span>
                      <select className="entrada num" value={f.dia} onChange={(e) => mudaFixa(f.id, { dia: Number(e.target.value) })}>
                        {Array.from({ length: 31 }, (_, i) => (
                          <option key={i} value={i + 1}>
                            {i + 1}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
              </div>
            ))}
            <button type="button" className="btn btn-sec" onClick={() => setFixas((fs) => [...fs, { id: novoId('x'), nome: '', categoriaId: 'taxas', on: true, valor: 0, dia: 10, livre: true }])}>
              <Plus size={18} />
              Outra conta
            </button>
          </div>
        )}

        {passo === 5 && (
          <div className="pilha">
            <div className="card pilha">
              <label className="campo">
                <span>Lembrete de conta vencendo: a que horas?</span>
                <select className="entrada num" value={lembreteHora} onChange={(e) => setLembreteHora(e.target.value)}>
                  {HORAS.map((h) => (
                    <option key={h}>{h}</option>
                  ))}
                </select>
              </label>
              <div>
                <div className="rotulo">Com quanta antecedência?</div>
                <Seg
                  bloco
                  valor={antecedencia}
                  onChange={setAntecedencia}
                  opcoes={[
                    { v: '0', r: 'Só no dia' },
                    { v: '1', r: '1 dia antes' },
                    { v: '3', r: '3 dias antes' },
                  ]}
                />
              </div>
            </div>
          </div>
        )}

        {passo === 6 && !confirmado && (
          <div className="card pilha confirma">
            <div className="codigo-grande">
              <small>Seu código</small>
              <b className="num">{codigo ?? '······'}</b>
              <small>vale por 30 minutos</small>
            </div>
            <ol className="passos-confirma">
              <li>Toque no botão verde aqui embaixo.</li>
              <li>O WhatsApp abre com a mensagem pronta para a Granninha, do número {s.usuario.whats || 'que você informou'}.</li>
              <li>Toque em enviar e volte para esta tela.</li>
            </ol>
            <div className="esperando" aria-live="polite">
              <LoaderCircle size={16} className="gira" /> Esperando sua mensagem chegar...
            </div>
            {/* Sem isto, quem demora e vê o código vencer fica esperando para sempre. */}
            <button
              type="button"
              className="btn btn-txt"
              onClick={() => {
                setCodigo(null)
                void gerarCodigo().then(setCodigo)
              }}
            >
              Demorei, quero outro código
            </button>
          </div>
        )}
        {/* A demonstração da conversa ("recebi 150") contradiz o cadastro novo, em que a Granninha já mandou as perguntas de configuração. */}
        {passo === 6 && confirmado && !novo && <Conversa />}
      </div>

      <div className="ob-pe">
        <div>
          {passo < 6 ? (
            <>
              <div className="falta" aria-live="polite">
                {falta}
              </div>
              <button
                type="button"
                className="btn btn-pri btn-bloco"
                disabled={!!falta}
                onClick={() => {
                  // Sai do passo 1: o contato já fica gravado (quem abandonar depois deixa nome e número, ainda não confirmado).
                  // Primeira tela (só o WhatsApp): grava o número na hora e mostra os dados do negócio, sem mudar de passo.
                  if (passo === 0 && parte === 0) {
                    // Cadastro novo: daqui já vai confirmar no WhatsApp (sem negócio, CPF/CNPJ nem as telas de configuração).
                    if (novo) {
                      salvarMinimo()
                      setPasso(6)
                      return
                    }
                    if (!s.sessao.demo && !s.usuario.verificado) mut((a) => ({ ...a, usuario: { ...a.usuario, whats: fone } }))
                    setParte(1)
                    return
                  }
                  if (passo === 0) salvarContato()
                  if (passo === 1) salvarOcupacao()
                  // Ao concluir o último passo de dados, grava tudo antes de mandar a pessoa ao WhatsApp.
                  if (passo === 5) salvarDados()
                  setPasso(passo + 1)
                }}
              >
                {passo === 5 ? 'Concluir' : 'Continuar'}
                <ArrowRight size={18} />
              </button>
            </>
          ) : passo === PASSO_PERFIL ? (
            <>
              <div className="falta" aria-live="polite">
                {falta}
              </div>
              <button type="button" className="btn btn-pri btn-bloco" disabled={!temPerfil || !!falta || salvandoPerfil} onClick={() => void salvarPerfil()}>
                {salvandoPerfil ? 'Salvando…' : 'Salvar e ver meu painel'}
                <ArrowRight size={18} />
              </button>
              <button type="button" className="btn btn-txt" disabled={salvandoPerfil} onClick={pularPerfil}>
                Pular por agora
              </button>
            </>
          ) : (
            <>
              {!confirmado ? (
                <>
                  {codigo ? (
                    <a
                      className="btn btn-wa btn-bloco"
                      href={linkWhats(`Meu código Granninha: ${codigo}`)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        // Na demonstração não há Granninha de verdade: confirma sozinho depois de um instante.
                        if (s.sessao.demo) setTimeout(() => setConfirmado(true), 2500)
                      }}
                    >
                      <MessageCircle size={19} />
                      Abrir o WhatsApp e enviar o código
                    </a>
                  ) : (
                    // Sem o código ainda, o botão não abre o WhatsApp: a mensagem sairia sem código e a Granninha não reconhece quem não confirmou.
                    <button type="button" className="btn btn-wa btn-bloco" disabled>
                      <LoaderCircle size={19} className="gira" />
                      Preparando seu código…
                    </button>
                  )}
                  <button type="button" className="btn btn-txt" onClick={concluir}>
                    Confirmar depois
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-pri btn-bloco" onClick={novo ? concluir : abrirPerfil}>
                  {novo ? 'Ver meu painel' : 'Continuar'}
                  <ArrowRight size={18} />
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

const CORES = ['#17A34F', '#454C83', '#747EAD', '#B1B9D8', '#5BBF8A', '#292D54']

function Confete() {
  const pecas = useMemo(
    () => Array.from({ length: 42 }, (_, i) => ({ left: `${(i * 37) % 100}%`, cor: CORES[i % CORES.length], dur: 1.8 + ((i * 13) % 14) / 10, atraso: ((i * 7) % 10) / 14, giro: (i * 47) % 360 })),
    [],
  )
  return (
    <div className="confete" aria-hidden>
      {pecas.map((p, i) => (
        <i key={i} style={{ left: p.left, background: p.cor, animationDuration: `${p.dur}s`, animationDelay: `${p.atraso}s`, transform: `rotate(${p.giro}deg)` }} />
      ))}
    </div>
  )
}
