export type TipoCarteira = 'banco' | 'dinheiro' | 'maquininha' | 'outro' | 'cartao' | 'investimento'
export type Origem = 'texto' | 'audio' | 'foto' | 'pdf' | 'painel'
/** cortesia: acesso liberado pelo admin, sem cobrança (parceiro). */
export type StatusAssinatura = 'trial' | 'ativa' | 'atrasada' | 'bloqueada' | 'cortesia'

export interface Carteira {
  id: string
  nome: string
  tipo: TipoCarteira
  saldoInicial: number
  padrao: boolean
  /** Cartão de crédito: dia em que a fatura fecha */
  fechamento?: number
  /** Cartão de crédito: dia em que a fatura vence */
  vencimento?: number
  /** Cartão de crédito: conta de onde sai o pagamento da fatura */
  contaPagamentoId?: string
  limite?: number
}

export interface Categoria {
  id: string
  nome: string
  tipo: 'entrada' | 'saida'
  cor: string
  /** Para a declaração anual do MEI: receita de serviço ou de comércio */
  natureza?: 'servico' | 'comercio'
  /** Retirada do dono: sai do caixa, mas não é gasto da empresa */
  pessoal?: boolean
}

export interface Lancamento {
  id: string
  /** compra_cartao: compra no cartão de crédito, que só vira gasto quando a fatura é paga */
  tipo: 'entrada' | 'saida' | 'transferencia' | 'compra_cartao'
  valor: number
  descricao: string
  categoriaId?: string
  carteiraId: string
  carteiraDestinoId?: string
  data: string
  hora: string
  origem: Origem
  anexo?: boolean
  /** Caminho do comprovante no armazenamento privado (conta de verdade) */
  anexoPath?: string
  pessoal?: boolean
  /** Compra no cartão ou pagamento de fatura: mês de vencimento da fatura (AAAA-MM) */
  fatura?: string
  parcela?: { n: number; total: number }
}

export interface Conta {
  id: string
  tipo: 'pagar' | 'receber'
  descricao: string
  valor: number
  vencimento: string
  status: 'aberta' | 'paga'
  categoriaId?: string
  fixaId?: string
  parcela?: { n: number; total: number }
  das?: boolean
  pagoEm?: string
  lancId?: string
}

export interface Fixa {
  id: string
  descricao: string
  valor: number
  dia: number
  categoriaId?: string
  das?: boolean
}

export interface Fatura {
  id: string
  data: string
  valor: number
  status: 'paga' | 'aberta'
}

export interface Estado {
  versao: number
  sessao: { logado: boolean; onboarding: boolean; demo: boolean; passo: number }
  /** mei: true ou false é a resposta de "Você é MEI?"; null, ainda não respondeu; undefined, o banco ainda não tem a coluna (mostra o MEI como antes). */
  usuario: { nome: string; email: string; negocio: string; cnpj: string; whats: string; ramo: string; verificado: boolean; foto?: string; mei?: boolean | null
    /** Versão dos termos aceita, gravada pelo banco (só lida). null: não aceitou; undefined: banco sem a coluna (migration 20261215210000). */
    termos?: string | null }
  carteiras: Carteira[]
  categorias: Categoria[]
  lancamentos: Lancamento[]
  contas: Conta[]
  fixas: Fixa[]
  prefs: { resumoDia: number; resumoHora: string; lembreteHora: string; antecedencia: number; ocultar: boolean }
  contador: { nome: string; email: string; whats: string; auto: boolean }
  assinatura: { status: StatusAssinatura; plano: 'mensal' | 'anual'; trialFim: string; proxCobranca: string; faturas: Fatura[]; /** Dia em que a assinatura acaba, quando o cliente pediu para cancelar */ cancelaEm?: string }
  exclusaoEm?: string
}
