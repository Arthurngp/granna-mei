/**
 * Limite de faturamento anual do MEI, pelo ano: LC 238/2026 e Resolução CGSN 198/2026 (R$ 110 mil em 2027, R$ 140 mil de 2028 em diante).
 * Arquivo sem dependência para o teste do servidor ler: a mesma tabela está em server/src/perguntas.ts e server/test/mei.ts confere as duas.
 */
export const limiteMei = (ano: number) => (ano >= 2028 ? 140000 : ano === 2027 ? 110000 : 81000)
