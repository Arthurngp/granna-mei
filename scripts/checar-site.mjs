// Confere o site antes de publicar (auditoria de 14/12, A15): todo JSON-LD é JSON válido, o FAQPage de cada página diz o mesmo
// que as perguntas visíveis, e nenhum texto chama de "em breve" o que já está no ar ou promete o que não existe. E todo script ou
// estilo de terceiro que o site ou o painel carregam tem o dono citado na política de privacidade (A16).
// O que a Granninha faz de verdade mora no MANUAL de server/src/ajuda.ts. Uso: node scripts/checar-site.mjs (sai com 1 se achar problema).
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..', 'site')
const PROIBIDO = [/responde ao que você (manda|pergunta)/i, /sendo finalizad/i, /lembretes?[^.<]{0,80}em breve/i, /em breve[^.<]{0,80}lembrete/i]
// Domínio de terceiro carregado por uma página -> nome que a política (site/privacidade.html) precisa citar. Domínio novo entra aqui
// junto com o parágrafo dele na política; o próprio granninha.com.br não conta.
const DONO = { 'traqueamentongp.grupongp.cloud': 'Traqueamento Avançado', 'fonts.googleapis.com': 'Google Fonts', 'fonts.gstatic.com': 'Google Fonts' }
const POLITICA = readFileSync(join(SITE, 'privacidade.html'), 'utf8')
const ENT = { nbsp: ' ', amp: '&', quot: '"', lt: '<', gt: '>', '#39': "'", ldquo: '“', rdquo: '”' }
const texto = (h) => h.replace(/<[^>]+>/g, '').replace(/&(\w+|#\d+);/g, (m, e) => ENT[e] ?? m).replace(/\s+/g, ' ').trim()
const paginas = (d) => readdirSync(d, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? paginas(join(d, e.name)) : e.name.endsWith('.html') ? [join(d, e.name)] : []))

const problemas = []
for (const arq of [...paginas(SITE), join(SITE, '..', 'index.html')]) {
  const h = readFileSync(arq, 'utf8')
  const nome = arq.startsWith(SITE + '/') ? arq.slice(SITE.length + 1) : 'index.html do painel'
  for (const m of h.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="https:\/\/([^/"]+)/g)) {
    const host = m[1]
    if (host === 'granninha.com.br') continue
    if (!DONO[host]) problemas.push(`${nome}: carrega ${host}, que não está em DONO nem na política de privacidade`)
    else if (!POLITICA.includes(DONO[host])) problemas.push(`${nome}: carrega ${host} e a política não cita ${DONO[host]}`)
  }
  const visiveis = new Map([...h.matchAll(/<summary>([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>/g)].map((m) => [texto(m[1]), texto(m[2])]))
  for (const m of h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let d
    try {
      d = JSON.parse(m[1])
    } catch (e) {
      problemas.push(`${nome}: JSON-LD inválido (${e.message})`)
      continue
    }
    if (d['@type'] !== 'FAQPage') continue
    for (const q of d.mainEntity ?? []) {
      const v = visiveis.get(texto(q.name))
      if (v === undefined) problemas.push(`${nome}: "${q.name}" está no JSON-LD e não na página`)
      else if (v !== texto(q.acceptedAnswer?.text ?? '')) problemas.push(`${nome}: a resposta de "${q.name}" no JSON-LD não é a da página`)
    }
  }
  for (const re of PROIBIDO) {
    const achou = h.match(re)
    if (achou) problemas.push(`${nome}: promete o que não é verdade: "${achou[0]}"`)
  }
}
for (const p of problemas) console.log('  ' + p)
console.log(problemas.length ? `${problemas.length} problema(s) no site` : 'site ok')
process.exit(problemas.length ? 1 : 0)
