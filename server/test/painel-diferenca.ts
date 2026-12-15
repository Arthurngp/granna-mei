/**
 * O que o painel grava quando muda uma lista (src/lib/diferenca.ts, usado por src/lib/remoto.ts). Auditoria de 14/12, A4.
 * O defeito: o painel gravava a LINHA INTEIRA de toda conta que mudou na tela. Com o painel aberto, a cópia da tela ficava velha; se a
 * Granninha pagasse a conta pelo WhatsApp e a pessoa mexesse na fixa pelo painel, a conta voltava a "aberta" e perdia o lançamento.
 * Aqui o "banco" é uma lista em memória que aplica o plano como o Postgres aplica o que o remoto.ts manda (update só das colunas e só
 * nas linhas que batem; faltou linha = conflito). As regras de cada tabela vêm de GRAVACAO, as mesmas do remoto.ts.
 *   npx tsx test/painel-diferenca.ts
 */
import assert from 'node:assert/strict'
import { caso, fim } from './_falsos.ts'

const { planoDeGravacao, GRAVACAO, paraConta, ehFalhaDeRede, jaGravado } = await import('../../src/lib/diferenca.ts')
const { mudarFixa } = await import('../../src/lib/fixas.ts')

type L = Record<string, unknown>
type Conta = { id: string; tipo: 'pagar'; descricao: string; valor: number; vencimento: string; status: 'aberta' | 'paga'; fixaId?: string; pagoEm?: string; lancId?: string }
const conta = (o: Partial<Conta> = {}): Conta => ({ id: 'c-net', tipo: 'pagar', descricao: 'Internet', valor: 120, vencimento: '2026-12-20', status: 'aberta', fixaId: 'fx-net', ...o })
const fixa = { id: 'fx-net', descricao: 'Internet', valor: 120, dia: 20 }

/** Aplica o plano como o Postgres: upsert das novas, update das colunas nas linhas que batem (id e guarda), delete das que sumiram.
 * Devolve se faltou linha num update que não era deste painel (jaGravado, como no remoto.ts, que então lança ErroConflito). */
function aplicar(banco: L[], plano: ReturnType<typeof planoDeGravacao>, guarda?: string): boolean {
  for (const n of plano.novas) {
    const i = banco.findIndex((r) => r.id === n.id)
    if (i >= 0) banco[i] = { ...banco[i], ...n }
    else banco.push({ ...n })
  }
  for (const g of plano.grupos) {
    const alvo = banco.filter((r) => g.ids.includes(r.id as string) && (!guarda || r[guarda] === g.guarda))
    const faltou = g.ids.filter((id) => !alvo.some((r) => r.id === id))
    for (const r of alvo) Object.assign(r, g.muda)
    if (faltou.length && !jaGravado(banco, faltou, g.muda)) return true
  }
  for (const id of plano.sumiu) banco.splice(banco.findIndex((r) => r.id === id), 1)
  return false
}

await caso('painel com cópia velha muda o valor da fixa: a conta paga pelo WhatsApp NÃO volta a aberta (o defeito da A4)', async () => {
  // O que o painel leu às 10h: conta aberta.
  const antes = { fixas: [fixa], contas: [conta()] } as never as { fixas: (typeof fixa)[]; contas: Conta[] }
  // 10h05: a Granninha pagou pelo WhatsApp (o banco mudou, a tela não).
  const banco: L[] = [paraConta(conta({ status: 'paga', pagoEm: '2026-12-15', lancId: 'l-whats' }) as never)]
  // 10h10: na tela, a pessoa troca a Internet de 120 para 109 (leva junto as contas que a tela acha abertas).
  const depois = mudarFixa(antes as never, 'fx-net', { valor: 109 }) as never as { contas: Conta[] }
  const plano = planoDeGravacao(antes.contas as never[], depois.contas as never[], GRAVACAO.contas as never)
  assert.equal(plano.novas.length, 0, 'conta que já existia não pode ir inteira (upsert)')
  assert.deepEqual(plano.grupos.map((g) => g.muda), [{ valor: 109 }], 'só o valor mudou na tela; status e lançamento não podem ir junto')
  const conflito = aplicar(banco, plano, GRAVACAO.contas.guarda)
  assert.equal(conflito, true, 'a conta mudou no banco: tem que dar conflito para o painel recarregar')
  assert.deepEqual([banco[0].status, banco[0].lancamento_id, banco[0].valor], ['paga', 'l-whats', 120], 'o pagamento do WhatsApp foi desfeito')
})

await caso('pagar pelo painel uma conta que o WhatsApp já pagou: conflito, e o lançamento em dobro nem é gravado', async () => {
  const antes = [conta()]
  const depois = [conta({ status: 'paga', pagoEm: '2026-12-15', lancId: 'l-painel' })]
  const banco: L[] = [paraConta(conta({ status: 'paga', pagoEm: '2026-12-15', lancId: 'l-whats' }) as never)]
  const plano = planoDeGravacao(antes as never[], depois as never[], GRAVACAO.contas as never)
  assert.deepEqual(plano.grupos[0].muda, { status: 'paga', pago_em: '2026-12-15', lancamento_id: 'l-painel' })
  assert.equal(plano.grupos[0].guarda, 'aberta')
  assert.equal(aplicar(banco, plano, GRAVACAO.contas.guarda), true)
  assert.equal(banco[0].lancamento_id, 'l-whats')
})

await caso('caminho normal: conta aberta no banco e paga pelo painel grava status, data e lançamento', async () => {
  const antes = [conta()]
  const depois = [conta({ status: 'paga', pagoEm: '2026-12-15', lancId: 'l-painel' })]
  const banco: L[] = [paraConta(conta() as never)]
  assert.equal(aplicar(banco, planoDeGravacao(antes as never[], depois as never[], GRAVACAO.contas as never), GRAVACAO.contas.guarda), false)
  assert.deepEqual([banco[0].status, banco[0].lancamento_id, banco[0].descricao], ['paga', 'l-painel', 'Internet'])
})

await caso('lançamento editado na tela: vai só a coluna que mudou (o servidor pode ter corrigido outra coisa nele)', async () => {
  const l = { id: 'l1', tipo: 'saida', valor: 50, descricao: 'Mercado', carteiraId: 'w1', data: '2026-12-14', hora: '10:00', origem: 'whatsapp' }
  const plano = planoDeGravacao([l] as never[], [{ ...l, descricao: 'Mercado do bairro' }] as never[], GRAVACAO.lancamentos as never)
  assert.deepEqual(plano.grupos.map((g) => g.muda), [{ descricao: 'Mercado do bairro' }])
})

await caso('a mesma mudança em várias linhas vira uma chamada só; nova vai em upsert; apagada vai em delete', async () => {
  const l = (id: string, carteiraId = 'w1') => ({ id, tipo: 'saida', valor: 10, descricao: id, carteiraId, data: '2026-12-14', hora: '10:00', origem: 'painel' })
  const antes = [l('a'), l('b'), l('c'), l('x')]
  const depois = [l('a', 'w2'), l('b', 'w2'), l('c', 'w2'), l('novo')]
  const plano = planoDeGravacao(antes as never[], depois as never[], GRAVACAO.lancamentos as never)
  assert.deepEqual(plano.grupos, [{ muda: { carteira_id: 'w2' }, ids: ['a', 'b', 'c'] }])
  assert.deepEqual(plano.novas.map((n) => n.id), ['novo'])
  assert.deepEqual(plano.sumiu, ['x'])
})

await caso('objeto novo com os mesmos valores (a tela recriou o item): nada é gravado', async () => {
  const c = conta()
  assert.deepEqual(planoDeGravacao([c] as never[], [{ ...c }] as never[], GRAVACAO.contas as never), { novas: [], grupos: [], sumiu: [] })
})

await caso('lançamento que o WhatsApp apagou e o painel editou: conflito, e ele não volta à vida', async () => {
  const l = { id: 'l1', tipo: 'saida', valor: 50, descricao: 'Mercado', carteiraId: 'w1', data: '2026-12-14', hora: '10:00', origem: 'whatsapp' }
  const banco: L[] = []
  assert.equal(aplicar(banco, planoDeGravacao([l] as never[], [{ ...l, valor: 55 }] as never[], GRAVACAO.lancamentos as never)), true)
  assert.equal(banco.length, 0)
})

await caso('usuário novo: banco sem categorias, o onboarding troca as padrão pelas do ramo e TODAS vão para o banco', async () => {
  // Com a tabela vazia, o carregar mostra as categorias padrão (seed.ts, ids fixos), que ainda não existem no banco. O onboarding
  // põe as do ramo: mesmos ids, mesmos valores, só "material" muda de nome.
  const padrao = (material: string) => [
    { id: 'servicos', nome: 'Serviços prestados', tipo: 'entrada', cor: '#12915A', natureza: 'servico' },
    { id: 'material', nome: material, tipo: 'saida', cor: '#454C83' },
    { id: 'aluguel', nome: 'Aluguel', tipo: 'saida', cor: '#747EAD' },
  ]
  const banco: L[] = []
  aplicar(banco, planoDeGravacao(padrao('Material') as never[], padrao('Produtos de beleza') as never[], GRAVACAO.categorias as never))
  assert.deepEqual(banco.map((r) => [r.id, r.nome]), [['servicos', 'Serviços prestados'], ['material', 'Produtos de beleza'], ['aluguel', 'Aluguel']], 'as categorias padrão não foram criadas')
})

await caso('A12: a rede caiu depois de gravar a conta paga e antes do lançamento; mandar de novo a mesma diferença não é conflito', async () => {
  const antes = [conta()]
  const depois = [conta({ status: 'paga', pagoEm: '2026-12-15', lancId: 'l-painel' })]
  const plano = planoDeGravacao(antes as never[], depois as never[], GRAVACAO.contas as never)
  const banco: L[] = [paraConta(conta() as never)]
  assert.equal(aplicar(banco, plano, GRAVACAO.contas.guarda), false, '1ª vez: a conta foi gravada (a rede caiu antes dos lançamentos)')
  assert.equal(aplicar(banco, plano, GRAVACAO.contas.guarda), false, 'reenviar o que este painel já gravou virou conflito falso com o WhatsApp')
  assert.deepEqual([banco[0].status, banco[0].lancamento_id], ['paga', 'l-painel'])
})

await caso('A12: falha de rede é reconhecida pela mensagem do supabase-js; erro do banco não é', async () => {
  // Falha de rede guarda a mudança e manda de novo; erro do banco relê o banco. Trocar um pelo outro ou apaga o que a pessoa fez
  // (rede tratada como recusa) ou insiste para sempre numa gravação que o banco recusa (recusa tratada como rede).
  for (const m of ['TypeError: Failed to fetch', 'TypeError: Load failed', 'TypeError: NetworkError when attempting to fetch resource.', 'AbortError: The user aborted a request.', 'AuthRetryableFetchError: Failed to fetch'])
    assert.equal(ehFalhaDeRede(m), true, m)
  for (const m of ['new row violates row-level security policy for table "contas"', 'JWT expired', 'duplicate key value violates unique constraint "contas_pkey"', 'contas: mudou no banco enquanto o painel estava aberto'])
    assert.equal(ehFalhaDeRede(m), false, m)
})

fim()
