FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# Endereço e chave pública (anon) do Supabase. A chave anon é feita para ir no navegador.
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
# Cadastro pelo WhatsApp (on/off) e o número da Granninha nos links de "confirmar no WhatsApp". O Coolify injetava sozinho; o build no GitHub
# (.github/workflows/imagens.yml) precisa que estejam declaradas aqui.
ARG VITE_ONBOARDING_WHATS
ARG VITE_WHATS_GRANNINHA
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY VITE_ONBOARDING_WHATS=$VITE_ONBOARDING_WHATS VITE_WHATS_GRANNINHA=$VITE_WHATS_GRANNINHA
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
COPY --from=build /app/dist /usr/share/nginx/html/painel
