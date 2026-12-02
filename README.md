# SelfCloak

**Veja o que chega ao seu Worker.** O SelfCloak reúne registros de visitas, estatísticas e configurações de tráfego em um painel administrativo hospedado na sua conta Cloudflare. Os dados ficam no seu banco D1. O projeto não cobra mensalidade; os limites e custos da infraestrutura dependem do seu plano Cloudflare.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2Fleobbortoluzzi%2Fselfcloak)

[Instale na Cloudflare](#instale-na-cloudflare) · [Experimente localmente](#experimente-localmente) · [Perguntas frequentes](#perguntas-frequentes)

![Painel do SelfCloak exibindo o resumo de tráfego e uma tabela de visitas](docs/painel.png)

*Captura com dados de demonstração.*

## O que você pode fazer

- **Entenda o volume de tráfego.** Compare os totais registrados, veja os países mais frequentes e consulte os motivos presentes nos registros.
- **Investigue uma visita.** Abra os detalhes de cada linha para conferir caminho, horário e os demais metadados disponíveis.
- **Prepare links com UTMs.** Gere links a partir de uma URL pública e dos parâmetros de campanha. O gerador não sincroniza contas nem busca resultados de anúncios.
- **Confira uma página antes de usá-la.** O Openpage guarda arquivos HTML no D1 e abre uma prévia isolada dentro do painel.
- **Controle o acesso ao painel.** O primeiro cadastro exige um token único da instalação. Depois disso, o acesso usa o e-mail e a senha da conta administradora.

## Como funciona

1. **O Worker serve o painel.** Abra `/admin` para acessar a interface React e sua API na mesma origem. O build incorpora os arquivos do painel, incluindo a fonte Bricolage Grotesque.
2. **O D1 guarda os dados.** O binding `DB` fornece o banco usado pela aplicação. As tabelas são criadas no primeiro acesso à configuração, e o painel indica quando a conexão está indisponível.
3. **Você administra a instalação.** A configuração distribuída usa modo somente painel. É possível consultar dados existentes e testar o fluxo administrativo sem abrir uma rota pública de tráfego ou gerar novas visitas.

## Instale na Cloudflare

O fluxo **Deploy to Cloudflare** usa o [Workers Builds](https://developers.cloudflare.com/workers/platform/deploy-buttons/) para copiar o repositório, fazer o build e provisionar o D1 na sua conta. Você não precisa criar o banco, preencher um ID ou rodar SQL.

1. Autorize a conexão entre GitHub e Cloudflare e confirme os nomes do Worker e do banco sugeridos na tela de deploy.
2. Preencha `SECRET` e `SETUP_TOKEN` com **dois valores privados e independentes**, gerados executando `openssl rand -hex 32` duas vezes. Guarde o `SETUP_TOKEN` para o primeiro acesso. O repositório não contém valores padrão.
3. Confirme o deploy e abra a URL `workers.dev` indicada no painel da Cloudflare. Ela redireciona para `/admin`. Use o token para criar sua conta administradora; o Worker prepara as tabelas do D1 no primeiro acesso.

Depois do cadastro, o `SETUP_TOKEN` pode ser removido da instalação. Mantenha o `SECRET`: trocar esse valor encerra as sessões existentes. O pacote publica o painel administrativo, sem roteamento público de campanhas.

## Experimente localmente

Você precisa de Node.js 22.13 ou posterior (recomendado: 24 LTS), npm e OpenSSL. Não precisa conectar uma conta Cloudflare para o teste local.

```sh
npm ci
```

Crie `.dev.vars` a partir de [`.dev.vars.example`](.dev.vars.example), sem sobrescrever um arquivo já existente. Gere **dois** valores independentes com `openssl rand -hex 32`: um para `SECRET`, usado nas sessões, e outro para `SETUP_TOKEN`, usado no primeiro cadastro. Não envie esse arquivo ao Git.

```sh
npm run dev:worker
```

Abra <http://localhost:8787/admin>. Se o banco local estiver vazio, informe o token de instalação e cadastre a conta administradora. Se já houver uma conta, faça login com as credenciais existentes.

Para editar a interface com recarregamento automático, mantenha o Worker local em execução e rode `npm run dev` em outro terminal. O Vite encaminha as chamadas da API ao Worker local.

### Confira o pacote Cloudflare

```sh
npm run lint
npm run typecheck
npm test
npm run verify:cloudflare
```

O último comando compila `worker-dist/_worker.js` e confere a configuração de Workers e D1 com `wrangler deploy --dry-run`. Ele não publica o pacote nem cria recursos de produção. Use os segredos da instalação de destino para um ambiente remoto; `.dev.vars` é exclusivamente local.

## Perguntas frequentes

**Onde ficam as informações?** No D1 da sua instalação. Registros de visitas podem incluir IP, caminho, parâmetros de URL e outros metadados. Revise as obrigações de privacidade e defina o tempo de retenção apropriado antes de operar com dados reais.

**Posso usar minha instalação anterior?** Preserve o binding `DB` e o `PROJECT_NAME` ao atualizar: esse valor define o prefixo das tabelas. Contas já criadas não precisam de `SETUP_TOKEN`. Faça backup antes de atualizar uma instalação que contenha dados reais.

**Isso libera recursos ilimitados no Cloudflare?** Não. Os serviços continuam sujeitos aos [limites de Workers](https://developers.cloudflare.com/workers/platform/limits/) e ao [preço e às cotas do D1](https://developers.cloudflare.com/d1/platform/pricing/).

**Posso redistribuir o projeto?** A publicação gratuita é a intenção do projeto. Os termos de reutilização e redistribuição ainda precisam ser definidos em uma licença. A fonte incorporada possui [licença SIL Open Font License](src/assets/fonts/OFL-Bricolage-Grotesque.txt).

---

Quer avaliar o painel? [Rode o SelfCloak localmente](#experimente-localmente) e confira o estado do seu banco em `/admin`.
