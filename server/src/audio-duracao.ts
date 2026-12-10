/**
 * Duração de um áudio OGG/Opus (a nota de voz do WhatsApp), lida do próprio arquivo: a última página Ogg diz quantas
 * amostras de 48 kHz o áudio tem, menos o pre-skip do cabeçalho OpusHead. O modelo de transcrição cobra por token e
 * não devolve a duração, então é daqui que sai o "minutos de áudio" do admin. Outro formato (mp3, m4a) → null.
 */
export function duracaoOgg(buf: Buffer): number | null {
  if (buf.length < 64 || buf.toString('latin1', 0, 4) !== 'OggS') return null
  const head = buf.indexOf('OpusHead', 0, 'latin1')
  const ultima = buf.lastIndexOf('OggS', buf.length - 27, 'latin1')
  if (head < 0 || ultima < 0 || head + 12 > buf.length) return null
  const amostras = Number(buf.readBigUInt64LE(ultima + 6)) - buf.readUInt16LE(head + 10)
  const seg = amostras / 48000
  return seg > 0 && seg < 4 * 3600 ? Math.round(seg * 10) / 10 : null
}
