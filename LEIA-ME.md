# APP Performance – Amostragem de Produtividade (KW Brasil)

App de campo + banco de dados compartilhado para registrar a **rotina diária por área**, os **impactos** sofridos em cada etapa e classificar o tempo nas 12 situações do **método Solomon**. A planilha de amostragem de 2026 está no banco como **histórico**.

## Estrutura

Tudo roda no servidor da empresa (Docker, atrás do NPM): nginx serve o painel e o app de campo, a API (FastAPI) grava no **PostgreSQL local**. Passo a passo em **`DEPLOY.md`**. O que era do Supabase e do GitHub Pages está em **`obsoleto/`**.

| Pasta / arquivo | Função |
|---|---|
| `web/index.html` | Painel (administradores): Painel de resultados (base única, com o mapa de calor ao lado), apontamentos, rotinas, cadastros, critérios Solomon e dados/backup. Entrada por matrícula e senha de administrador |
| `web/campo/` | App de campo (operadores), instalável no celular. Entrada por matrícula e senha |
| `web/gpo-supabase.js`, `web/config.js` | Cliente HTTP da API corporativa (login, RPC, timeouts e erros com causa). O nome do arquivo é histórico |
| `supabase/migrations/` | Tabelas, regras de acesso e funções do banco (aplicadas pelo Docker na 1ª subida; o nome da pasta é histórico) |
| `backend/api/` | API corporativa (FastAPI): login híbrido (senha local `admin`, LDAP/AD, código por e-mail, Microsoft Entra ID), usuários e perfis, Supabase pela chave secreta (service_role), cópia local dos dados, matrículas via PSuite, backup do sistema, importação da planilha legada e auditoria (schema `sistema`) |
| `docker-compose.yml`, `docker/` | Servidor corporativo: nginx serve `web/` e faz proxy da API no mesmo endereço; Postgres local com as migrações reais, Mailpit e Adminer |
| `tests/` | Testes das regras de acesso (RLS) e da precisão amostral |
| `obsoleto/` | Arquivos do desenho antigo (Supabase e GitHub Pages), guardados e fora de uso |

## App mobile de campo (operadores)

Endereço: `https://SEU-DOMINIO/campo/` (servidor corporativo; veja `DEPLOY.md`).

- **Login**: só entra no app quem tem conta criada no painel, em **Cadastros › Usuários**. Cada conta é de um **apontador** (quem registra os apontamentos no celular), com matrícula e senha. O **responsável** do apontamento (líder ou encarregado da frente de serviço) vem do cadastro de Responsáveis e é escolhido em cada apontamento. Desativar a conta bloqueia o acesso na hora (o app volta ao login na próxima sincronização). O primeiro acesso precisa de internet; depois o app funciona sem sinal.
- **Telas**: Login › Início (apontamento de hoje, pendências, meus apontamentos) · Rotina (lista de etapas) · Resumo do dia · Gantt (calendário agrupado como no painel) · Indicadores (por área, responsável ou contrato).
- **Primeiro uso**: abra o endereço do app no celular › matrícula e senha › **Entrar**. O app baixa áreas, rotinas, impactos e responsáveis cadastrados no painel. Em **Adicionar à tela inicial** ele instala como app.
- **Responsável / Líder (obrigatório)**: cadastrado no painel em *Cadastros › Líderes* (matrícula, nome, função e disciplina, todos obrigatórios; só aparece nos apontamentos da disciplina dele). É escolhido em *Registrar equipe* (celular) e no Apontamento diário, e soma 1 pessoa no efetivo e no Hh: não repita o líder nas quantidades por função. A coluna `responsavel` da tabela `fato` recebe o nome do líder.
- **Atividades da execução e produção**: em *Cadastros › Disciplinas*, quadro *Atividades da execução* (nome e unidade, ex.: Montagem, m³). Nas etapas do tipo Execução o operador acrescenta cada atividade com início, término, pessoas (padrão: o efetivo) e produção executada. **Produtividade = quantidade ÷ Hh da atividade** (unidade por Hh). As atividades não podem somar mais Hh que a etapa.
- **Hora Específica e Hora de Processo**: Hora Específica é o tempo em 01 Trabalhando; Hora de Processo é o tempo de apoio (situações 02 a 10). Pessoal e ocioso ficam à parte.
- **Hh (homem-hora)**: total e por função, etapa, área e líder, com a produção executada, em *Indicadores › Hh e produção* e no Painel de resultados (só lançamentos do aplicativo). Cálculo único em `web/producao.js`; testes: `node tests/producao.test.mjs`. A produção e as atividades não vão para a tabela `fato` (Excel/Power BI).
- **Histórico no celular**: em *Início* › **Histórico**, os apontamentos de toda a equipe nos dias guardados no aparelho, com filtro por período (os períodos do dashboard definidos no painel, mais Tudo), área, disciplina e responsável (listas dos cadastros); o detalhe (etapas, impactos, indicadores e Gantt) é somente leitura, com **Editar** para quem tem permissão. Funciona sem sinal.
- **Botões do fim da tela no celular**: ficam numa faixa fixa acima do menu, sem rolar com o conteúdo.
- **Listas no celular**: abrem junto do campo, com busca (sem diferenciar acentos) quando há mais de 8 opções; no contrato, o nome vem em destaque e o número e o cliente embaixo.
- **Início no celular**: rotina aberta com o trilho da jornada (um trecho por etapa, na largura do tempo previsto), atalhos para Meus apontamentos e Histórico, pendências, resultado da equipe no dia e os três apontamentos mais recentes.
- **Indicadores no celular**: filtro de período (Hoje, Ontem, últimos dias, Ano/Mês), resultado contra a meta (Hora Específica, utilização, perda por impacto e horas na base) e três abas: **Uso do tempo**, **Ranking** (área, responsável ou contrato) e **Perdas**.
- **Gantt no celular**: mesma organização do painel (área › subárea/ativo › disciplina › etapas), filtros **Hoje**, **Ontem**, últimos dias e **Ano**/**Mês**, escalas **Horas** e **Dias** (ano inteiro só em Dias), nome fixo à esquerda e o botão **Colunas** para ver responsável (com foto), início, término, horas e desvio.
- **Contrato primeiro**: o novo apontamento começa pelo contrato, que mostra cliente, Gestor CR KW e unidade de negócio e limita as listas de área, disciplina e responsável ao que estiver marcado em *Cadastros › Contratos* (nada marcado = tudo).
- **Edição no celular**: em *Meus apontamentos* › **Editar**, o apontamento reabre para ajustar rotina e impactos; **Editar dados**, na Rotina, altera o cabeçalho. Depois é preciso salvar de novo.
- **Exclusão no celular**: em *Meus apontamentos*, o operador exclui os que criou ou os do seu responsável, finalizados ou não; o administrador exclui qualquer um.
- **Fluxo**: Apontar (contrato, área, ativo, disciplina) › Registrar equipe (quantidade por função, cadastrada dentro de cada disciplina, em **Cadastros › Disciplinas**; o apontamento mostra só as funções da disciplina escolhida; a soma é o efetivo) › Rotina do dia (horários reais por etapa) › Registrar impacto › Resumo › Encerrar.
- **Mesmo banco do painel**: o apontamento tem o mesmo formato do painel e gera a tabela `fato`, então Hora Específica e taxa de utilização aparecem no Painel em tempo real. **Impacto obrigatório**: no app, etapa que dura mais que o previsto exige impacto (começar ou terminar mais tarde, mantendo a duração, não conta como tempo a mais). A etapa seguinte começa preenchida com o término da anterior; se começar depois, a espera também exige impacto, que conta como tempo à parte (não sai da duração da etapa). Sem isso, a etapa e o apontamento não são salvos. Os **minutos do impacto são calculados pelo horário** (duração real − duração prevista; na espera, início real − término da anterior) e ficam travados: escolhe-se só o motivo, e vários motivos dividem o total igualmente. Sem tempo a mais nem espera, os minutos são digitados. O **Apontamento diário** do painel segue as mesmas regras (marque *Antes do início* no impacto de espera) e também começa pelo contrato. No celular, a etapa aberta que passa da duração prevista avisa na hora. O **Gantt previsto × real** tem seção própria (**Gantt**) no celular e no painel. No painel há três visões: **Horas** (calendário com ano, mês, dia, dia da semana e hora, barras no horário de cada etapa; Horas e Dias agrupam por área › subárea/ativo › disciplina e têm a coluna Responsável, com a foto cadastrada em *Cadastros › Responsáveis*, além da coluna Desvio: minutos de duração a mais e de espera), **Dias** (uma barra por dia) e **Tabela** (colunas de previsto e real). Não há amostragem manual: a situação Solomon sai dos horários. O tempo de cada impacto vai para a situação definida no impacto; o restante da etapa vai para a situação-base da etapa (*Rotina por área*; ex.: Execução = 01). Etapa sem base (*Definir por impacto*) fica como não classificada no tempo sem impacto.
- **Offline**: tudo grava primeiro no aparelho e vai para a fila de envio. Sem sinal o app continua funcionando com a página já aberta. Para abrir o app *sem sinal depois de fechado* e instalá-lo na tela inicial, o navegador exige **HTTPS** (ou localhost); em HTTP simples da rede interna isso não está disponível.
- **Parâmetros só no painel**: o celular apenas coleta dados e mostra o dashboard. Tudo é definido no painel e chega ao aparelho na sincronização seguinte:
  - *Critérios Solomon › Impactos*: "Atalho no app de campo" (Sim/Não) e "Ordem do atalho". Cada impacto pode ser restrito a **áreas** e **disciplinas** ("Vale nas áreas" e "Vale nas disciplinas"). A restrição vale para o catálogo inteiro: no celular e no apontamento do painel, o impacto só pode ser escolhido quando a área e a disciplina do apontamento estão marcadas. Nada marcado = vale para todas. Apontamentos já salvos não mudam. Salvaguarda: se nenhum impacto valer para um apontamento, o app lista o catálogo todo.
  - *Critérios Solomon › Situações*: "Nome curto no app de campo".
  - *Cadastros › Parâmetros do celular*: meta de Hora Específica, meta de taxa de utilização (opcional), faixa de atenção, minutos rápidos do impacto, efetivo máximo, exigir subárea (só vale para áreas que têm subárea cadastrada), períodos do dashboard e dias de histórico no celular.
  - Áreas, subáreas, clientes, contratos, disciplinas, responsáveis e rotinas por área seguem como antes.
- **Dashboard do celular** (aba Painel): "Meu apontamento" e "Equipe e áreas" (Hora Específica, taxa de utilização, uso do tempo, ranking por área e maiores perdas), com semáforo pela meta e faixa definidas no painel.

## Dados

- **Apontamento**: data, responsável equipe, área, subárea/ativo/equipamento, cliente, contrato, disciplina, efetivo → etapas da rotina (horário real) → impactos → classificação 01–12.
- **Banco** (PostgreSQL local): `docs` (registros de sincronização), `fato` (uma linha por apontamento × etapa × situação × impacto), `historico` (planilha), `auditoria` (quem salvou/excluiu).
- **Views SQL** com os 7 campos-chave: `v_apontamentos` e `v_historico`.
- **Excel / Power BI**: conector PostgreSQL ao banco local.
- **Base única**: o Painel soma o histórico da planilha (pessoas observadas) e os lançamentos do aplicativo, convertidos em coletas: por padrão **1 coleta = 60 minutos de uma pessoa** (o valor muda o peso dos lançamentos no total). A planilha não tem Cliente nem Contrato: com um desses filtros ativo, aparecem só os lançamentos do aplicativo. Se a planilha cobrir os mesmos dias lançados no aplicativo, eles contam duas vezes.
- **Backup**: o painel exporta backup JSON.

## Mapa da planta (filtro e mapa de calor)

- O **mapa de calor** fica no Painel de resultados (botão **Ampliar** abre o ranking por área ao lado). Cada polígono é colorido pelo indicador escolhido (Hora Específica, taxa de utilização, suplementar, não produtivo ou volume), por área ou por subárea. A escala é relativa entre as áreas (vermelho = pior, verde = melhor).
- **Filtro**: clique nas áreas do mapa (ou nas linhas do ranking) e o filtro passa a valer para o Painel e o Apontamento diário.
- **Vínculos**: cada polígono aponta para uma área do banco (padrão pelo setor do mapa; GTP, Lingotamento, BSSF, Power Plant e Of. Central por nome). Vínculos já gravados continuam valendo; a edição pela tela foi retirada.
- O modo satélite do mapa original não está disponível dentro do app.

## Login corporativo, Configurações e Docs

Servido pelo `docker compose` (DEPLOY.md), o painel detecta a API corporativa e passa a oferecer o **login híbrido**: senha do administrador (conta local `admin`, hash PBKDF2), **rede corporativa (LDAP/Active Directory)**, **código por e-mail** (SMTP) e **Microsoft Entra ID** (SSO da conta corporativa). A sessão fica num cookie HttpOnly e o painel lê e grava **pela própria API**, que fala com o Supabase pela **chave secreta** (service_role) ou serve a **cópia local** (PostgreSQL), conforme a fonte escolhida em Configurações — nenhum token do Supabase chega ao navegador. As matrículas do app vêm do **PSuite** (Configurações → Matrículas); o acesso de cada pessoa ao app de campo é liberado ou revogado em **Cadastros › Usuários**. No GitHub Pages (sem API), vale o login por matrícula de sempre.

Duas abas novas no painel (grupo **Sistema**):
- **Configurações** (só administrador): liga/desliga formas de entrada, SMTP, Entra ID, LDAP, usuários e perfis, **Migração legada** (importa a planilha de amostragem para o banco pela tela, com log, resumo e histórico de execuções — transacional e idempotente por fonte) e **Auditoria**.

Perfis do login corporativo: **administrador** (painel + Configurações) e **visualizador** (só o painel) acessam o painel; **operador** não — usa o aplicativo de campo (`/campo/`), que continua aberto a todas as contas do app. A regra é aplicada no servidor (o painel só recebe a sessão do banco para administrador e visualizador).
- **Docs**: documentação técnica integrada — arquitetura, fluxos de autenticação, dicionário de dados (com diagrama), guia de importação e manuais de operação/administração.

## Segurança

Regras de acesso aplicadas no servidor e no banco (operador só grava apontamentos; histórico, exportação e contas só para administradores) e HTTPS terminado no NPM. No servidor corporativo: sessão em cookie HttpOnly (SameSite=Lax), senha local com PBKDF2-SHA256, segredos de integração cifrados no banco (Fernet, chave `GPO_SEGREDO`), bloqueio após 5 falhas em 5 minutos e auditoria em `sistema.auditoria`. Detalhes e chaves em `DEPLOY.md`.

## Limitações conhecidas

- Conflitos: vale a última gravação por registro (apontamentos raramente são editados por duas pessoas).
- A tabela `fato` guarda os nomes de cadastro do momento do salvamento; após renomear um cadastro, use **Reprocessar fatos**.
- Os horários da rotina-modelo são ilustrativos; ajuste por área em **Rotina por área**.
- O contrato "KW Rotina CE 2026" é provisório (a planilha não traz o número oficial).

## Regra de cores do Gantt (painel e app de campo)
Os dois usam os mesmos nomes de cor (`--gt-*`, no início do estilo do Gantt em `web/index.html` e `web/campo/index.html`). Ao mudar uma cor, mude nos dois.

| Parte | Cor |
|---|---|
| Cabeçalho, 1ª linha (mês) e coluna fixa | verde 700 (`--gt-cab`) |
| Cabeçalho, demais linhas (dias e horas) | verde 600 (`--gt-cab2`) |
| Filete sob o cabeçalho | âmbar (`--gt-filete`) |
| Divisória entre nomes e calendário | verde 600; no cabeçalho, verde 300 |
| Nível 1: área | verde 100 (`--gt-n1`) |
| Níveis 2 e 3: subárea/ativo e disciplina | verde 50 (`--gt-n2`) |
| Etapas | branco (`--gt-etapa`) |
| Barras | previsto cinza · real azul · com tempo a mais ou espera vermelho |

A linha do momento atual é verde no painel e âmbar no app.

A tabela **Clientes e planta** mantém o cabeçalho verde com filete âmbar; nas linhas, só o nível 1 (cliente) tem faixa cinza com texto branco (`--kwt-n1` em `treeGrid.css`) e do nível 2 em diante o fundo é branco. Negrito só nas linhas com subitens.

## Precisão Amostral (RN-GPO-001)

Indicador de precisão estatística **nominal** das proporções nas 12 situações Solomon. Não é acurácia nem produtividade.

- **Cálculo único** em `web/precisao-amostral.js`, usado pelo painel e pelo app de campo. Testes de aceitação: `node tests/precisao.test.mjs`.
- **Painel de resultados**: card logo abaixo dos indicadores, recalculado pelos filtros, retrátil (recolhido mostra só a margem e a classificação; a escolha fica guardada no aparelho), com régua das cinco faixas, quantas coletas faltam para a meta, detalhe **Por situação** (margem e intervalo de Wilson), **Como ler** e **Exportar precisão (CSV)**.
- **App de campo**: card em Indicadores, só com os apontamentos do aplicativo.
- **n** = planilha de amostragem + **coletas equivalentes** do app (tempo cronometrado ÷ minutos por coleta), arredondado para baixo; "não classificado" fica fora. Os equivalentes não são observações instantâneas, por isso o card avisa que a margem real pode ser maior.
- **Acurácia auditada** aparece como "Não auditada": o sistema ainda não registra auditorias. **Representatividade**: "Não validada". O ajuste por DEFF existe no módulo, mas não é aplicado sem estimativa validada.

## Tendência das etapas (app de campo)

- **Início de tendência** = término da etapa anterior. **Término de tendência** = início de tendência + duração prevista.
- Anterior concluída: vale o término real. Em curso: início real dela + duração prevista (no dia de hoje, nunca antes da hora atual). Sem início: a tendência dela. A primeira etapa parte do início planejado.
- Aparece na tela da etapa (linha **Tendência** abaixo de Planejado) e, como linha **T** abaixo da **P**, nas etapas ainda não concluídas da Rotina. Mesma formatação do planejado, só com a cor âmbar.

## Cores dos cabeçalhos de tabela (painel)

A hierarquia verde do Gantt vale para todas as tabelas: cabeçalho **verde 700** (segunda linha em diante verde 600), texto branco e filete âmbar embaixo; nas tabelas agrupadas, grupo em **verde 100** e subgrupo em **verde 50**; linhas de item em branco. No Painel de resultados, a distribuição por situação (desenhada em `painel-react/src/opcoesHist.js`, com recompilação) e os rankings seguem a mesma regra.


**Critérios Solomon** segue o mesmo padrão nas quatro abas: aba atual e títulos dos quadros em verde 700, grupos em verde 100 e títulos de linha em verde 50.

**Mapa sem dados:** o aviso mostra a causa (filtros ativos, Cliente/Contrato ou planilha local fechada) com o botão correspondente. A **planilha local** vinculada precisa ser liberada pelo navegador após recarregar a página (**Reabrir planilha**); para o histórico ficar sempre disponível, a todos, importe-o no banco com `scripts/importar_historico.py`.

## Cadastros: Clientes e planta (KW Tree Grid & WBS Engine)

Clientes, áreas e subáreas/ativos/equipamentos em uma árvore com numeração EAP automática (**Cadastros › Clientes e planta**).

| Ação | Como |
|---|---|
| Criar | botão verde (cliente), **+** na linha ou tecla Insert |
| Editar | duplo clique em nome, tipo ou unidade; F2 no nome |
| Reorganizar | arrastar pela alça; Alt+↑/↓ move; Alt+Shift+→/← rebaixa/eleva |
| Selecionar vários | Ctrl+clique, Shift+clique, Ctrl+A |
| Copiar e colar | Ctrl+C / Ctrl+V (uma linha por item; recuo cria níveis) |
| Desfazer e refazer | Ctrl+Z / Ctrl+Y, até recarregar a página |
| Mais ações | botão direito ou **⋯** |
| Colunas e altura das linhas | botão de colunas; larguras pela borda do cabeçalho |
| Excel | importar (mescla por nome; nunca exclui) e exportar |

**Status da planta:** no cliente, mapa padrão, planta enviada ou sem planta; na área, **No mapa** ou **Fora do mapa** (vínculo com o mapa padrão ou `data-area` do SVG enviado).

Regras: cliente › área › item (itens em quantos níveis for preciso). Registro com apontamento não é excluído nem muda de área ou cliente. Cliente com contrato não é excluído. As alterações são gravadas na hora.

A área guarda o **Cliente**; áreas antigas aparecem no único cliente cadastrado ou no cliente cujos contratos as citam. O app de campo continua filtrando áreas pelo contrato e lista os itens de uma área sem mostrar os níveis. A ordem manual vale nesta tabela; as listas suspensas seguem em ordem alfabética.

### Código e decisões

`painel-react/src`: `engines/` (hierarquia, EAP, consolidação, sem dependência da tela), `components/tree-grid/`, `hooks/`, `stores/`, `services/`, `schemas/`, `types/` e `modules/cadastro/` (adaptador deste cadastro). Para usar a tabela em outro módulo, implemente a interface `TreeModule` (`services/tree.module.ts`).

- **TanStack Table + Virtual** (não há licença do AG Grid Enterprise), **dnd-kit**, **Zustand**, **Zod**, **Lucide**; Excel pela SheetJS que o painel já usa (precisa de internet).
- Sem Tailwind/shadcn e sem TanStack Query: a tabela usa o design system do painel, e os dados são locais (IndexedDB) com fila de sincronização já existente.
- Lista de adjacência sobre os documentos atuais (`clienteId`, `areaId`, `paiId`, `ordem`), sem migração de banco. A integridade é validada no aplicativo; **o banco ainda não impede** vínculos inválidos gravados por outra via.
- Fora deste escopo: cronograma (datas, HH, custo, avanço, marcos, calendário, Gantt). O motor de consolidação já tem soma, mínimo, máximo e média ponderada.

Comandos em `painel-react`: `npm run build`, `npm run typecheck`, `npm test` (motores) e `npm run e2e` (tela, no Edge, contra o simulador local).
