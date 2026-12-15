import { Download, LoaderCircle, LogOut, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Mascote, useAviso } from '../components/ui'
import { abrirPagamento } from '../lib/cobranca'
import { PRECO_ANUAL, PRECO_MENSAL } from '../lib/config'
import { brl, diaCurto, hoje } from '../lib/format'
import { useApp } from '../lib/store'
import { baixarTudo, FaixaExclusao, FolhaExcluir } from './Ajustes'

/** Conta bloqueada: dá para pagar, baixar os dados, cancelar a assinatura, excluir a conta ou sair (o que os termos prometem). */
export default function Bloqueado() {
  const { s, sair, simularStatus } = useApp()
  const avisar = useAviso()
  const [ocupado, setOcupado] = useState(false)
  const [excluir, setExcluir] = useState(false)
  const a = s.assinatura
  const valor = a.plano === 'anual' ? PRECO_ANUAL : PRECO_MENSAL
  // Nunca pagou e o teste grátis acabou: dizer "não recebemos o pagamento que venceu" seria falso, ele nunca foi cobrado.
  const testeAcabou = a.faturas.length === 0 && a.trialFim < hoje()

  const pagar = async () => {
    if (s.sessao.demo) {
      simularStatus('ativa')
      avisar('Pagamento confirmado. Que bom ter você de volta!')
      return
    }
    setOcupado(true)
    try {
      const p = await abrirPagamento(a.plano)
      window.location.assign(p.url)
    } catch (e) {
      avisar((e as Error).message)
      setOcupado(false)
    }
  }

  // Cancelar vai ao portal da Stripe (que pede a confirmação), nunca à fatura em aberto.
  const cancelar = async () => {
    if (s.sessao.demo) {
      avisar('Assinatura cancelada. Nada mais vai ser cobrado.')
      return
    }
    setOcupado(true)
    try {
      const p = await abrirPagamento(a.plano, true)
      window.location.assign(p.url)
    } catch (e) {
      avisar((e as Error).message)
      setOcupado(false)
    }
  }

  return (
    <div className="bloq">
      <div>
        <Mascote pose="escudo" tam={150} anim="flutua" />
        <h1>{testeAcabou ? 'Seu teste grátis terminou' : 'Seu acesso está pausado'}</h1>
        <p>
          {testeAcabou
            ? `O seu teste grátis terminou em ${diaCurto(a.trialFim)}. Seus lançamentos estão guardados e voltam na hora em que você assinar.`
            : `Não recebemos o pagamento que venceu em ${diaCurto(a.proxCobranca)}. Seus lançamentos estão guardados e voltam na hora em que o pagamento cair.`}
        </p>
        <FaixaExclusao />
        <div className="card pilha">
          <button type="button" className="btn btn-pri btn-bloco" onClick={() => void pagar()} disabled={ocupado}>
            {ocupado && <LoaderCircle size={18} className="gira" />}
            {testeAcabou ? `Assinar por ${brl(valor)} e voltar agora` : `Pagar ${brl(valor)} e voltar agora`}
          </button>
          <button
            type="button"
            className="btn btn-sec btn-bloco"
            onClick={() => {
              baixarTudo(s)
              avisar('Seus dados foram baixados')
            }}
          >
            <Download size={18} />
            Baixar meus dados
          </button>
          {!testeAcabou && !a.cancelaEm && (
            <button type="button" className="btn btn-txt" onClick={() => void cancelar()} disabled={ocupado}>
              Cancelar assinatura
            </button>
          )}
          {!s.exclusaoEm && (
            <button type="button" className="btn btn-txt" onClick={() => setExcluir(true)}>
              <Trash2 size={17} />
              Excluir minha conta
            </button>
          )}
          <button type="button" className="btn btn-txt" onClick={sair}>
            <LogOut size={17} />
            Sair
          </button>
        </div>
        <p className="pq">Enquanto isso, a Granninha não anota lançamentos novos no WhatsApp.</p>
        <div className="assinatura-amp" style={{ width: '100%' }}>
          Desenvolvido por{' '}
          <a href="https://grupongp.com.br" target="_blank" rel="noopener noreferrer">
            Amplasoft — Grupo NGP
          </a>
        </div>
      </div>
      <FolhaExcluir aberta={excluir} onFechar={() => setExcluir(false)} />
    </div>
  )
}
