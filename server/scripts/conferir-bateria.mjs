// Falha se existir test/*.ts que não está no test:sem-ia nem na lista de fora de propósito. A lista é escrita à mão e já deixou 17 testes
// de fora sem ninguém ver (auditoria de 22/12): código de dinheiro mudava e o teste que existe para ele nunca rodava no CI.
import { readdirSync, readFileSync } from 'node:fs'

// Chamam a IA real (precisam de chave) ou são ajudantes e provas manuais: ficam de fora de propósito.
const FORA = new Set(['categorias', 'ramos', 'frases', 'fatura', 'fluxo', 'ia-real-acoes', 'injecao', 'leitura-real'])
const pk = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const dentro = new Set([...pk.scripts['test:sem-ia'].matchAll(/test\/([\w-]+)\.ts/g)].map((m) => m[1]))
const soltos = readdirSync(new URL('../test/', import.meta.url))
  .filter((f) => f.endsWith('.ts') && !f.startsWith('_'))
  .map((f) => f.slice(0, -3))
  .filter((t) => !dentro.has(t) && !FORA.has(t))
if (soltos.length) {
  console.error(`Teste fora da bateria: ${soltos.join(', ')}.\nPonha em "test:sem-ia" (package.json) ou, se chama IA real, em FORA (scripts/conferir-bateria.mjs).`)
  process.exit(1)
}
console.log(`bateria confere: ${dentro.size} testes na lista, ${FORA.size} fora de propósito`)
