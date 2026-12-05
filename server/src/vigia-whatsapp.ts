/**
 * Religa a sessão do WhatsApp quando o gateway desiste dela sozinho.
 *
 * Caso de origem (2026-11-30 21:20 a 2026-12-02 08:55, horário de São Paulo): quatro erros 503 do WhatsApp em 12 minutos
 * esgotaram as 3 tentativas do WA-AKG (3 s entre elas, fixo no código, commit 936b26b, instance.ts). Ele marcou STOPPED,
 * tirou a sessão da memória e não tentou mais. A credencial fica guardada, então um `start` volta sem QR. Foram ~35 h sem
 * receber nada, sem alerta (o alerta sai pelo próprio WhatsApp), e quem abria a aba Granninha do admin religava sem
 * saber (o /admin/qr manda `start`), vendo "conectado".
 *
 * Só age em STOPPED, ou em DISCONNECTED que dura mais de um batimento. LOGGED_OUT e SCAN_QR precisam de gente lendo o QR:
 * um `start` ali só geraria QR em laço. O 1º `start` sai na hora; os seguintes esperam 5, 10, 20 e até 30 min enquanto não volta,
 * para não martelar o WhatsApp (risco de banimento de número não oficial).
 */
export const ESPERA_MIN_MS = Number(process.env.VIGIA_ESPERA_MS ?? 5 * 60_000)
export const ESPERA_MAX_MS = 30 * 60_000

export type EstadoVigia = { caidoDesde: number | null; ultimoStart: number; tentativas: number; religadas: number; ultimoErro: string | null }
export const novoEstado = (): EstadoVigia => ({ caidoDesde: null, ultimoStart: 0, tentativas: 0, religadas: 0, ultimoErro: null })

/** Espera antes da próxima tentativa desta queda: a 1ª na hora, depois 5, 10, 20 e no máximo 30 min. */
const espera = (tentativas: number) => (tentativas === 0 ? 0 : Math.min(ESPERA_MIN_MS * 2 ** (tentativas - 1), ESPERA_MAX_MS))

/** Decide e, se for o caso, chama `start`. Devolve o que fez, para o log. */
export async function vigiar(st: EstadoVigia, estado: string, agora: number, start: () => Promise<void>): Promise<string | null> {
  if (estado === 'CONNECTED') {
    const voltou = st.tentativas > 0
    Object.assign(st, { caidoDesde: null, tentativas: 0 })
    return voltou ? 'sessão de volta' : null
  }
  if (estado !== 'STOPPED' && estado !== 'DISCONNECTED') {
    st.caidoDesde = null
    return null
  }
  if (st.caidoDesde === null) st.caidoDesde = agora
  // DISCONNECTED é o gateway no meio das próprias tentativas: deixa ele terminar, a não ser que já dure mais de um batimento.
  if (estado === 'DISCONNECTED' && agora - st.caidoDesde < 90_000) return null
  if (agora - st.ultimoStart < espera(st.tentativas)) return null
  st.ultimoStart = agora
  st.tentativas++
  try {
    await start()
    st.religadas++
    st.ultimoErro = null
    return `${estado}: mandei start (tentativa ${st.tentativas} desta queda)`
  } catch (e) {
    st.ultimoErro = (e as Error).message.slice(0, 200)
    return `${estado}: start falhou: ${st.ultimoErro}`
  }
}
