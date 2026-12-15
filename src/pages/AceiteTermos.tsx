import { useState } from 'react'
import { LoaderCircle, LogOut } from 'lucide-react'
import { Mascote } from '../components/ui'
import { useApp } from '../lib/store'

const LINK = { color: 'var(--indigo)', fontWeight: 650, textDecoration: 'underline' }

/** Aceite dos termos e da política para quem ainda não aceitou a versão atual (TERMOS_VERSAO). Um botão só, que nunca trava a pessoa. */
export default function AceiteTermos() {
  const { aceitarTermos, sair } = useApp()
  const [ocupado, setOcupado] = useState(false)
  return (
    <div className="bloq">
      <div>
        <Mascote pose="hero" tam={140} anim="flutua" />
        <h1>Antes de seguir, os termos</h1>
        <p>
          Para continuar usando a Granninha, preciso que você leia e aceite os{' '}
          <a href="/termos" target="_blank" rel="noopener noreferrer" style={LINK}>termos de uso</a> e a{' '}
          <a href="/privacidade" target="_blank" rel="noopener noreferrer" style={LINK}>política de privacidade</a>.
        </p>
        <div className="card pilha">
          <button
            type="button"
            className="btn btn-pri btn-bloco"
            disabled={ocupado}
            onClick={() => {
              setOcupado(true)
              void aceitarTermos()
            }}
          >
            {ocupado && <LoaderCircle size={18} className="gira" />}
            Li e concordo
          </button>
          <button type="button" className="btn btn-txt" onClick={sair}>
            <LogOut size={17} />
            Sair
          </button>
        </div>
        <div className="assinatura-amp" style={{ width: '100%' }}>
          Desenvolvido por{' '}
          <a href="https://grupongp.com.br" target="_blank" rel="noopener noreferrer">
            Amplasoft — Grupo NGP
          </a>
        </div>
      </div>
    </div>
  )
}
