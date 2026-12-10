import { useMemo, useState } from 'react'
import { CAMBIO, reais } from '../../custo'
import { Falha } from '../comum'
import { AreaDia, BarrasDia, type SerieBarra } from './graficos'
import { BarraH, Cartao, Pagina, type HeadDef } from './layout'
import { Ausente, diaCurto, diaLongo, hojeSP, mesRotulo, n, pct, periodoDe, reaisCurto, useRpc } from './usar'

interface Dia {
  dia: string
  recebidas: number
  texto: number
  audio: number
  foto: number
  pdf: number
  outro: number
  respondidas: number
  reagidas: number
  avisos: number
  audios_lidos: number
  docs_lidos: number
  audio_seg: number
  custo_usd: number
  custo_texto: number
  custo_audio: number
  custo_transcricao: number
  custo_docs: number
  custo_leitura: number
  sem_custo: number
}
interface Volume {
  inicio: string
  fim: string
  dias: Dia[]
  horas: { hora: number; recebidas: number }[]
}

// Paleta conferida no validador de cores (daltonismo e contraste): ordem fixa, a cor segue o tipo.
const COR = { texto: '#4a52a8', audio: '#2f8f6b', foto: '#b8741c', pdf: '#b5476b' }
const TIPOS: [keyof typeof COR, string][] = [
  ['texto', 'Texto'],
  ['audio', 'Áudio'],
  ['foto', 'Foto'],
  ['pdf', 'PDF'],
]

const brl = (usd: number) => usd * CAMBIO
const minutos = (seg: number) => (seg >= 60 ? `${n(Math.round(seg / 60))} min` : `${n(Math.round(seg))} s`)
const somar = (ds: Dia[], k: keyof Dia) => ds.reduce((s, d) => s + Number(d[k] ?? 0), 0)

function ultimosMeses(qtd: number) {
  const [a, m] = hojeSP().slice(0, 7).split('-').map(Number)
  return Array.from({ length: qtd }, (_, i) => {
    const d = new Date(Date.UTC(a, m - 1 - i, 1))
    return d.toISOString().slice(0, 7)
  })
}

export function Interacoes() {
  const mesAtual = hojeSP().slice(0, 7)
  const [sel, setSel] = useState(mesAtual)
  const per = useMemo(() => periodoDe(sel), [sel])
  const { dados, erro, ausente } = useRpc<Volume>('admin_interacoes', { p_inicio: per.inicio, p_fim: per.fim }, 120_000)

  const controles = (
    <select className="sel" aria-label="Período" value={sel} onChange={(e) => setSel(e.target.value)}>
      <option value="30d">Últimos 30 dias</option>
      {ultimosMeses(6).map((m) => (
        <option key={m} value={m}>
          {mesRotulo(m)}
          {m === mesAtual ? ' (atual)' : ''}
        </option>
      ))}
    </select>
  )
  const titulo = 'Interações'
  const subtitulo = sel === '30d' ? 'Últimos 30 dias' : sel === mesAtual ? `${mesRotulo(sel)}, até hoje` : mesRotulo(sel)
  if (ausente) return <Pagina titulo={titulo} heads={[]}><Ausente nome="admin_interacoes" /></Pagina>
  if (erro) return <Pagina titulo={titulo} heads={[]}><Falha texto={erro} /></Pagina>

  const ds = dados?.dias ?? []
  const t = (k: keyof Dia) => somar(ds, k)
  const recebidas = t('recebidas')
  const enviadas = t('respondidas') + t('avisos')
  const docs = t('foto') + t('pdf')
  const custoTotal = brl(t('custo_usd'))
  const rot = ds.map((d) => diaCurto(d.dia))
  const tit = ds.map((d) => diaLongo(d.dia))

  const heads: HeadDef[] | undefined = dados
    ? [
        { rotulo: 'Mensagens recebidas', valor: n(recebidas), nota: `${n(Math.round(recebidas / Math.max(1, ds.length)))} por dia em média`, spark: ds.map((d) => d.recebidas) },
        { rotulo: 'Mensagens enviadas', valor: n(enviadas), nota: `${n(t('respondidas'))} respostas · ${n(t('avisos'))} avisos` },
        { rotulo: 'Reagidas', valor: n(t('reagidas')), nota: `${pct(t('reagidas'), recebidas)} das recebidas ganharam reação` },
        { rotulo: 'Áudio recebido', valor: t('audio_seg') || !t('audio') ? minutos(t('audio_seg')) : '–', nota: `${n(t('audio'))} áudios · ${n(t('audios_lidos'))} transcritos` },
        { rotulo: 'Custo de IA', valor: reais(custoTotal), nota: `${reais(custoTotal / Math.max(1, recebidas))} por mensagem`, para: 'custo' },
      ]
    : undefined

  const porTipo: SerieBarra[] = TIPOS.map(([k, nome]) => ({ nome, cor: COR[k], valores: ds.map((d) => d[k]) }))
  const maxTipo = Math.max(1, ...TIPOS.map(([k]) => t(k)))
  const enviadasSerie: SerieBarra[] = [
    { nome: 'Respostas', cor: COR.texto, valores: ds.map((d) => d.respondidas) },
    { nome: 'Avisos e envios', cor: COR.foto, valores: ds.map((d) => d.avisos) },
  ]
  const horas = dados?.horas ?? []
  const semMedida = t('sem_custo')

  // Linhas da tabela de custo por métrica: quantidade, quanto foi lido e o custo de IA ligado a ela.
  const linhas = [
    { nome: 'Mensagens de texto', qtd: n(t('texto')), lido: '–', custo: brl(t('custo_texto')), unid: brl(t('custo_texto')) / Math.max(1, t('texto')), sufixo: 'por mensagem' },
    { nome: 'Áudios recebidos', qtd: n(t('audio')), lido: `${n(t('audios_lidos'))} (${pct(t('audios_lidos'), t('audio'))})`, custo: brl(t('custo_audio')), unid: brl(t('custo_audio')) / Math.max(1, t('audio')), sufixo: 'por áudio' },
    { nome: '  só a transcrição', qtd: minutos(t('audio_seg')), lido: '–', custo: brl(t('custo_transcricao')), unid: brl(t('custo_transcricao')) / Math.max(1, t('audio_seg') / 60), sufixo: 'por minuto' },
    { nome: 'Fotos e PDFs', qtd: n(docs), lido: `${n(t('docs_lidos'))} (${pct(t('docs_lidos'), docs)})`, custo: brl(t('custo_docs')), unid: brl(t('custo_docs')) / Math.max(1, docs), sufixo: 'por documento' },
    { nome: '  só a leitura da imagem', qtd: n(t('docs_lidos')), lido: '–', custo: brl(t('custo_leitura')), unid: brl(t('custo_leitura')) / Math.max(1, t('docs_lidos')), sufixo: 'por leitura' },
    { nome: 'Enviadas e reagidas', qtd: n(enviadas + t('reagidas')), lido: '–', custo: 0, unid: 0, sufixo: 'já entra no custo da mensagem recebida' },
  ]

  const vazio = dados && recebidas === 0
  const skel = (alt: number) => <span className="skel" style={{ height: alt }} />

  return (
    <Pagina titulo={titulo} subtitulo={subtitulo} controles={controles} heads={heads} quantos={5}>
      {vazio ? (
        <Cartao>
          <p className="texto-ajuda" style={{ margin: 0 }}>Nenhuma mensagem nesse período. Escolha outro.</p>
        </Cartao>
      ) : (
        <>
          <Cartao g={8} titulo="Recebidas por dia, por tipo" lado={<Legenda series={porTipo} />}>
            {dados ? <BarrasDia series={porTipo} rotulos={rot} titulos={tit} nome="Mensagens recebidas por dia, por tipo" /> : skel(220)}
          </Cartao>
          <Cartao g={4} titulo="O que chega">
            {dados ? TIPOS.map(([k, nome]) => <BarraH key={k} nome={`${nome} · ${pct(t(k), recebidas)}`} n={t(k)} max={maxTipo} cor={COR[k]} />) : skel(160)}
            {dados && t('outro') > 0 && <p className="rodape-cartao">{n(t('outro'))} de outro tipo (figurinha, vídeo, contato), que a Granninha não lê.</p>}
          </Cartao>

          <Cartao g={6} titulo="Enviadas por dia" lado={<Legenda series={enviadasSerie} />}>
            {dados ? <BarrasDia series={enviadasSerie} rotulos={rot} titulos={tit} nome="Mensagens enviadas por dia" /> : skel(200)}
          </Cartao>
          <Cartao g={6} titulo="Reagidas por dia" nota="joinha quando anota algo, coração na despedida">
            {dados ? <AreaDia nome="Mensagens reagidas por dia" valores={ds.map((d) => d.reagidas)} rotulos={rot} titulos={tit} formato={(v) => `${n(v)} reagidas`} formatoCurto={(v) => n(Math.round(v))} extra={(i) => [`de ${n(ds[i].recebidas)} recebidas (${pct(ds[i].reagidas, ds[i].recebidas)})`]} /> : skel(200)}
          </Cartao>

          <Cartao g={6} titulo="Minutos de áudio por dia" nota="duração medida desde 10/12">
            {dados ? (
              <AreaDia
                nome="Minutos de áudio recebidos por dia"
                valores={ds.map((d) => d.audio_seg / 60)}
                rotulos={rot}
                titulos={tit}
                formato={(v) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} min`}
                formatoCurto={(v) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}`}
                extra={(i) => [`${n(ds[i].audio)} áudios · ${n(ds[i].audios_lidos)} transcritos`, `transcrição: ${reais(brl(ds[i].custo_transcricao))}`]}
              />
            ) : (
              skel(200)
            )}
          </Cartao>
          <Cartao g={6} titulo="Documentos recebidos e lidos" lado={<Legenda series={porTipo.slice(2)} />}>
            {dados ? <BarrasDia series={porTipo.slice(2)} rotulos={rot} titulos={tit} nome="Fotos e PDFs recebidos por dia" /> : skel(200)}
            {dados && <p className="rodape-cartao">{n(t('docs_lidos'))} de {n(docs)} foram lidos pela IA ({pct(t('docs_lidos'), docs)}). Leitura custou {reais(brl(t('custo_leitura')))}.</p>}
          </Cartao>

          <Cartao g={8} titulo="Custo de IA por dia">
            {dados ? (
              <AreaDia
                nome="Custo de IA por dia"
                valores={ds.map((d) => brl(d.custo_usd))}
                rotulos={rot}
                titulos={tit}
                formato={reais}
                formatoCurto={reaisCurto}
                extra={(i) => [`texto ${reais(brl(ds[i].custo_texto))}`, `áudio ${reais(brl(ds[i].custo_audio))}`, `fotos e PDFs ${reais(brl(ds[i].custo_docs))}`]}
              />
            ) : (
              skel(220)
            )}
          </Cartao>
          <Cartao g={4} titulo="Horário das mensagens">
            {dados ? <BarrasDia series={[{ nome: 'Recebidas', cor: COR.texto, valores: horas.map((h) => h.recebidas) }]} rotulos={horas.map((h) => `${h.hora}h`)} titulos={horas.map((h) => `Das ${h.hora}h às ${h.hora}h59`)} nome="Mensagens recebidas por hora do dia" /> : skel(220)}
          </Cartao>

          <Cartao g={12} titulo="Quanto custa cada coisa">
            {dados ? (
              <div style={{ overflowX: 'auto' }}>
                <table className="tabela-s">
                  <thead>
                    <tr>
                      <th>Métrica</th>
                      <th>Quantidade</th>
                      <th>Lidos pela IA</th>
                      <th>Custo de IA</th>
                      <th>Custo médio</th>
                    </tr>
                  </thead>
                  <tbody>
                    {linhas.map((l) => (
                      <tr key={l.nome} className={l.nome.startsWith('  ') ? 'pq' : ''}>
                        <td style={l.nome.startsWith('  ') ? { paddingLeft: 26 } : undefined}>{l.nome.trim()}</td>
                        <td>{l.qtd}</td>
                        <td>{l.lido}</td>
                        <td>{reais(l.custo)}</td>
                        <td>{l.custo ? `${reais(l.unid)} ${l.sufixo}` : <small>{l.sufixo}</small>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              skel(240)
            )}
            <p className="rodape-cartao">
              Custo em reais pelo câmbio de R$ {CAMBIO.toLocaleString('pt-BR')} por dólar. Áudio e documento incluem a leitura e a resposta; a linha de baixo mostra só a transcrição ou só a leitura da imagem.
              {semMedida > 0 && ` ${n(semMedida)} mensagens sem custo medido (de antes de 25/11 ou que não chamaram a IA) ficam fora do custo.`} Números do simulador do admin não entram.
            </p>
          </Cartao>
        </>
      )}
    </Pagina>
  )
}

function Legenda({ series }: { series: SerieBarra[] }) {
  return (
    <div className="leg">
      {series.map((s) => (
        <span key={s.nome}>
          <i className="q" style={{ background: s.cor }} />
          {s.nome}
        </span>
      ))}
    </div>
  )
}
