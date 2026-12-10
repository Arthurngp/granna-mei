import assert from 'node:assert/strict'
import { duracaoOgg } from '../src/audio-duracao.ts'

// Monta um OGG mínimo: página 1 com OpusHead (pre-skip 312), página final com granule = 312 + 48000 * 7,5.
function pagina(granule: bigint, corpo: Buffer) {
  const h = Buffer.alloc(27 + 1)
  h.write('OggS', 0, 'latin1')
  h.writeBigUInt64LE(granule, 6)
  h[26] = 1
  h[27] = corpo.length
  return Buffer.concat([h, corpo])
}
const opusHead = Buffer.alloc(19)
opusHead.write('OpusHead', 0, 'latin1')
opusHead[8] = 1
opusHead[9] = 1
opusHead.writeUInt16LE(312, 10)
const ogg = Buffer.concat([pagina(0n, opusHead), pagina(0n, Buffer.alloc(40)), pagina(312n + 48000n * 7n + 24000n, Buffer.alloc(40))])
assert.equal(duracaoOgg(ogg), 7.5)
assert.equal(duracaoOgg(Buffer.from('ID3' + 'x'.repeat(100))), null, 'mp3 não é ogg')
assert.equal(duracaoOgg(ogg.subarray(0, 30)), null, 'arquivo cortado')
console.log('audio-duracao: ok')
