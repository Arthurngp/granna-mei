# Granninha

Painel da Granninha: o controle do dinheiro do MEI pelo WhatsApp, com a assistente Granninha.
O lançamento acontece na conversa; o painel serve para ver, conferir e exportar.

## Rodar

```bash
npm install
npm run dev      # http://localhost:5199
npm run build    # confere os tipos e gera dist/
```

## Estado (2026-11-15)

Painel ligado ao banco. Há dois modos:

- **Conta de verdade:** login por e-mail e senha no Supabase próprio (`db-grannamei.amplasoft.me`).
  Tudo que o cliente muda é gravado no banco por `src/lib/remoto.ts`, que compara o estado de antes
  com o de depois e envia só a diferença. As telas não falam com o banco.
- **Demonstração:** botão "Ver uma demonstração" na tela de entrar. Conta de exemplo que vive só no
  navegador (`src/lib/seed.ts`) e nunca toca o banco.

Variáveis: copie `.env.example` para `.env.local` e preencha a chave anon. Na imagem de produção, as `VITE_*`
entram no build pelas variáveis do repositório no GitHub (ver "Publicar").

Banco: `supabase/migrations/`. Cada cliente só enxerga as próprias linhas (RLS em todas as tabelas),
a assinatura só é gravada pelo servidor e conta bloqueada lê mas não grava.

## O que ainda só simula

- Código pelo WhatsApp, cobrança, envio ao contador e a exclusão definitiva da conta.
- E-mail (confirmação e troca de senha) depende do Resend; por enquanto a conta entra sem confirmar e-mail.
- `src/lib/config.ts`: `WHATS_GRANNINHA` é provisório; preços e limite do MEI ficam aqui. O uso justo mensal vive só no servidor (`LIMITE_LANCAMENTOS` e `LIMITE_MIDIAS` em `server/src/granninha.ts`) e o cliente não vê o número, nem na tela nem no WhatsApp (`server/src/limite.ts`).

## Marca

- `public/mascote/`: 32 poses da Granninha recortadas com fundo transparente.
- `brand-src/`: arquivos originais e as 66 poses recortadas (`brand-src/poses/`).
- Paleta em `src/styles.css` (`:root`), a partir do índigo `#292D54`.

## Publicar

**Nada compila na VPS**: site, painel e admin desde 2026-11-30; o servidor troca para imagem na madrugada seguinte (confira o tipo do app
`granninha` no Coolify: `dockerimage` já trocou, `dockerfile` ainda compila). São 4 apps: servidor (`server/`), painel (raiz), admin
(`admin/`) e site (`site/`).

1. **Merge na `main` não publica.** Ele só dispara o GitHub Actions (`.github/workflows/imagens.yml`), que monta e guarda no ghcr.io a
   imagem de cada app cujos arquivos mudaram (`ghcr.io/arthurngp/granninha-<app>:sha-<7>`). As `VITE_*` (públicas) vêm das variáveis do
   repositório; segredo nenhum entra na imagem (as chaves do servidor são variáveis de execução no Coolify).
2. **Publicar** é `python3 scripts/infra/publicar.py <servidor|admin|painel|site> [--tag sha-xxxxxxx]`: acha a imagem, troca a versão do app
   no Coolify (que só baixa e liga), confere e volta sozinho para a anterior se não subir. Rollback é o mesmo comando com a tag antiga.
3. O servidor atende o WhatsApp: a troca deixa ele alguns segundos fora e mensagem nesse intervalo pode se perder. Publicar o servidor só de
   madrugada.

Os apps antigos do Coolify (`granna-mei-site`, `granna-mei-painel`, `granna-mei-admin`) estão parados e com `git_branch` inexistente:
**nunca religar nem redeployar**, porque recompilariam na VPS, que travou inteira por isso em 2026-11-28.

`Dockerfile` + `nginx.conf` servem o build estático com fallback de rota para o `index.html`.
