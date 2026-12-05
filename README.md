# SelfCloak

**Consulte seus registros de visitas na sua conta Cloudflare.**

Abra uma visita para conferir o caminho, o horário e os parâmetros recebidos. No mesmo painel, você pode montar links com UTMs e guardar rascunhos HTML para revisar antes de publicar. O SelfCloak roda em Cloudflare Workers, usa o seu banco D1 e não cobra assinatura.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2Fleobbortoluzzi%2Fselfcloak)

[Como instalar](#instale-na-cloudflare) · [Compare as opções](#selfcloak-the-white-rabbit-e-cloakup) · [Rode localmente](#experimente-localmente)

![Painel do SelfCloak com totais, países mais frequentes e uma tabela de visitas recentes](docs/painel.png)

*Captura com dados de demonstração. Uma instalação nova começa sem registros; esta versão consulta os dados já disponíveis no D1 e não coleta novas visitas.*

## O que você pode fazer

- **Da visão geral aos detalhes da visita.** Veja os países mais frequentes ou abra uma linha para conferir caminho, origem e parâmetros, quando disponíveis no registro.
- **Gere o link da próxima campanha.** Salve a URL de destino, escolha um modelo de UTM para Meta ou Google Ads e copie o link completo ou só o sufixo de rastreamento.
- **Revise um HTML em privado.** O Openpage guarda dois rascunhos independentes no D1 e mostra a prévia dentro do painel.
- **Diagnostique a instalação.** A tela **Installation** verifica a conexão com o D1, as tabelas e a presença de registros, e indica como corrigir problemas de configuração.
- **Defina a retenção das visitas.** Escolha por quanto tempo guardar os registros e confira quantos foram excluídos na última execução.
- **Proteja o acesso ao painel.** Cada IP tem até cinco tentativas de login em 15 minutos. O painel mostra quanto tempo falta para tentar novamente.

## SelfCloak, The White Rabbit e CloakUp

Comece pelo que você precisa fazer. O SelfCloak é um painel para consultar dados existentes e preparar links. The White Rabbit e CloakUp vendem serviços de filtragem de tráfego. A versão pública do SelfCloak não filtra nem roteia visitas e não substitui esses serviços.

| Produto | Finalidade | Modelo de cobrança |
| --- | --- | --- |
| **SelfCloak** | Consulta de registros no D1, links com UTMs e prévia privada de HTML. | Sem assinatura do projeto. Workers e D1 seguem os [limites](https://developers.cloudflare.com/workers/platform/limits/) e [preços](https://developers.cloudflare.com/d1/platform/pricing/) da sua conta Cloudflare. |
| **The White Rabbit** | Serviço de filtragem de tráfego. | [Planos com franquias mensais de cliques](https://help.thewhiterabbit.app/pt-br/article/como-funcionam-nossos-planos-e-upgrades-7gl1a2/) e limites de domínios por plano. |
| **CloakUp** | Serviço de filtragem de tráfego. | [Planos mensais com franquias de requisições](https://cloakup.me/br/pricing) e cobrança por excedente. |

Cliques, requisições e uso de infraestrutura são unidades diferentes. Consulte as páginas oficiais para ver os limites e valores atuais.

Se você precisa **começar a medir um site do zero**, o [Cloudflare Web Analytics](https://www.cloudflare.com/web-analytics/) coleta métricas como visualizações de página e páginas visitadas. Ele funciona separadamente do SelfCloak.

## Instale na Cloudflare

O botão **Deploy to Cloudflare** usa o [Workers Builds](https://developers.cloudflare.com/workers/platform/deploy-buttons/) para copiar o repositório, compilar o Worker e provisionar o D1. O Worker cria as tabelas no primeiro acesso, sem SQL manual.

1. Clique no botão, autorize a conexão entre GitHub e Cloudflare e confirme os nomes do Worker e do banco.
2. Execute `openssl rand -hex 32` duas vezes. Preencha `SECRET` e `SETUP_TOKEN` com os dois valores diferentes e guarde o token em local privado.
3. Confirme o deploy e abra a URL `workers.dev` indicada pela Cloudflare. Ela leva a `/admin`, onde você usa o `SETUP_TOKEN` para cadastrar a conta administradora.

Depois do cadastro, você pode remover o `SETUP_TOKEN`. Mantenha o `SECRET`; trocá-lo encerra as sessões existentes.

### Retenção automática de visitas

A retenção começa desligada, inclusive ao atualizar uma instalação existente. Para ativá-la, abra **Installation → Visit retention**, escolha um prazo entre 1 e 365 dias e salve. O [Cron Trigger do Worker](https://developers.cloudflare.com/workers/configuration/cron-triggers/) roda no início de cada hora em UTC e remove até 5.000 visitas expiradas por execução, começando pelas mais antigas. As configurações e os rascunhos do Openpage são preservados.

## Experimente localmente

Use Node.js 22.13 ou posterior (24 LTS recomendado), npm e OpenSSL. O ambiente local funciona sem uma conta Cloudflare.

```sh
npm ci
```

Crie `.dev.vars` a partir de [`.dev.vars.example`](.dev.vars.example). Preencha `SECRET` e `SETUP_TOKEN` com dois valores diferentes, gerados separadamente com `openssl rand -hex 32`. Mantenha `.dev.vars` fora do Git.

```sh
npm run dev:worker
```

Abra <http://localhost:8787/admin>. Em um banco novo, use o token para criar a conta administradora. Se já houver uma conta, faça login com as credenciais existentes.

Para editar a interface com recarregamento automático, deixe o Worker ligado e rode `npm run dev` em outro terminal. O Vite encaminha as chamadas da API ao Worker local.

### Teste o build

```sh
npm run lint
npm run typecheck
npm test
npm run verify:cloudflare
```

`npm run verify:cloudflare` compila `worker-dist/_worker.js` e roda `wrangler deploy --dry-run`. O comando não publica o Worker nem cria recursos de produção.

## Perguntas frequentes

**Onde ficam os dados?** No D1 da sua instalação. Os registros podem incluir IP, caminho e parâmetros de URL. Antes de usar dados reais, defina por quanto tempo você precisa guardá-los e quem deve ter acesso ao painel.

**O gerador de UTMs se conecta às minhas contas de anúncios?** Ele monta o link a partir da URL e dos modelos de parâmetros. Não sincroniza contas nem importa resultados de Meta ou Google Ads.

**Posso reaproveitar o banco de uma instalação anterior?** Em uma atualização do SelfCloak, preserve o binding `DB` e o `PROJECT_NAME`, que define o prefixo das tabelas. Faça backup antes de atualizar. Atualmente não há importador para The White Rabbit ou CloakUp.

**Posso redistribuir o código?** O código está disponível publicamente, mas o projeto ainda não define uma licença de redistribuição. As fontes Geist e Geist Mono são incorporadas ao Worker e usam a [SIL Open Font License](src/assets/fonts/OFL-Geist.txt).
