# KW Performance Intelligence — Especificação do aplicativo

**Versão:** 1.0 | **Data:** 24/11/2026 | **Status:** proposta para validação corporativa  
**Owner proposto:** Planejamento Corporativo | **Patrocínio:** Gerência Executiva KW  
**Natureza:** benchmarking interno inspirado nos princípios públicos da Comparative Performance Analysis™ (CPA™) da Solomon Associates. Não constitui implementação certificada, reprodução do algoritmo proprietário ou acesso à base Solomon.

## 1. Instrução principal ao agente de desenvolvimento

Construir uma aplicação web corporativa, responsiva, multiusuário e auditável para medir, normalizar, comparar e melhorar o desempenho dos contratos KW. O sistema deve transformar dados operacionais e econômicos em diagnóstico, posicionamento relativo, oportunidades monetizadas e planos de ação. Não criar apenas um dashboard: implementar o ciclo de gestão completo, com governança de dados, motor de cálculo determinístico, trilha de auditoria e validação humana.

Usar português brasileiro, moeda BRL, datas DD/MM/AAAA, timezone America/Fortaleza e valores decimais com precisão definida no banco. Não inventar dados reais, integrações disponíveis, metas aprovadas ou benchmarks de mercado. Dados demonstrativos devem estar isolados e identificados.

## 2. Alinhamento estratégico KW

Missão do Pilar de Planejamento Corporativo: traduzir compromissos contratuais em planos executáveis, previsíveis e mensuráveis; evoluir para um centro de inteligência de planejamento, com métodos comuns, adaptativos e escaláveis, dados confiáveis, integração das áreas de apoio e antecipação de decisões.

| Entrega estratégica | Funcionalidade do aplicativo | Resultado esperado |
|---|---|---|
| Stacks & Frameworks | Integração lógica WLS e KWS App-Suite; catálogo de indicadores | Conhecimento replicável |
| Método e Padrões | Dicionário versionado, grupos comparáveis, pacotes mínimos | Consistência entre contratos |
| Dados e Indicadores | Validação, quartis, tendências, análise de gaps | Inteligência e previsibilidade |
| Automação e Eficiência | Importação, cálculo automático, alertas, relatórios | Redução de esforço manual e perdas |

Cadeia de valor: padronização → dados confiáveis → diagnóstico comparativo → decisão antecipada → eficiência de recursos → rentabilidade → **Poder de Competitividade**.

A Gerência Executiva integra Gestão de Contratos, Planejamento Corporativo e Excelência Operacional. O aplicativo deve permitir análise conjunta sem confundir responsabilidade pela execução com responsabilidade pelo método.

### 2.1 Integração com WLS — Workpack Loading System™

| Etapa WLS | Dados e indicadores propostos |
|---|---|
| Scope Detailing & Execution Design | Escopo, EAP, baseline, quantitativos, estimativas HH/HM, riscos |
| Workpack Development & Interface Workflow | Workpacks, prontidão, restrições, recursos, interfaces |
| Project & Shutdown Execution | Produção, HH/HM, impactos, custos, programação, qualidade |
| Close Out & Commissioning | Aceites, custo final, prazo, lições aprendidas, resultados validados |

Associar eventos às interfaces transversais relevantes (SSMA, pessoas, TI, suprimentos, logística, operação etc.). Consumir dados da KWS App-Suite por integração autorizada; até disponibilidade de API, usar importação estruturada. Não presumir acesso ao sistema.

## 3. Fundamentos técnicos Solomon e adaptação KW

A CPA™ usa revisão de dados, normalização e comparação entre pares para identificar diferenças de desempenho. O estudo RAM da Solomon considera conjuntamente confiabilidade, gastos e perdas de produção; estima o valor econômico de fechar lacunas em relação aos melhores desempenhos. A adaptação KW usa os mesmos princípios gerais, mas regras, fórmulas, amostras e scores abaixo são propostas próprias, não fórmulas oficiais Solomon.

Fluxo obrigatório:
1. Coletar dados e evidências.
2. Validar consistência e completude.
3. Normalizar unidades e contexto de execução.
4. Selecionar grupos de pares comparáveis.
5. Calcular distribuição, quartis, referências e gaps.
6. Investigar causas, monetizar oportunidades sem dupla contagem.
7. Priorizar ações, acompanhar realização e recalibrar benchmarks.

Separar três referências: meta contratual, baseline planejada e benchmark empírico. Atingir Q1 interno não significa atingir excelência mundial nem cumprir automaticamente o contrato.

## 4. Escopo e granularidade

Unidades de negócio: Manutenção (rotina contínua), Paradas, Spot, CAPEX. Hierarquia: Empresa → BU → contrato → site/área → projeto/serviço → disciplina → workpack/atividade. Recursos: mão de obra (HH), máquinas (HM), materiais e serviços de terceiros.

Captura diária por evento/workpack; consolidação semanal, mensal, acumulada e por ciclo de parada/projeto. Comparar períodos equivalentes e contratos em fases equivalentes. Definir calendário de fechamento configurável por contrato; não fixar universalmente um ciclo de medição. Evitar que contratos com maior número de registros dominem a amostra: unidade estatística padrão = contrato por janela de análise (ou projeto/parada, conforme grupo), com apenas uma observação por unidade por KPI.

## 5. Catálogo inicial de KPIs

Legenda: ↑ maior melhor; ↓ menor melhor; ↔ faixa-alvo. Aplicabilidade e pesos são configuráveis. N/A não significa zero. Quantidade aceita deve respeitar critérios de medição e qualidade.

| ID | KPI | Fórmula | Unidade | Sentido | BU |
|---|---|---|---|---|---|
| RES01 | Utilização produtiva MO | HH produtivo / HH disponível × 100 | % | ↑ | Todas |
| RES02 | Intensidade de mão de obra | HH trabalhado / quantidade aceita | HH/un | ↓ | Todas, por serviço |
| RES03 | Utilização produtiva máquina | HM produtiva / HM disponível × 100 | % | ↑ | Todas, quando aplicável |
| RES04 | Impacto operacional | HH impacto / HH disponível × 100 | % | ↓ | Todas |
| RES05 | Excesso de mobilização | HH disponível excedente aprovado / HH disponível × 100 | % | ↓ | Todas |
| RES06 | Desvio de mobilização | data real − data requerida aprovada | dias | ↔ | Todas |
| RES07 | Desmobilização tardia | max(0, data real − data requerida aprovada) | dias | ↓ | Todas |
| PROD01 | Produtividade | quantidade aceita / HH produtivo | un/HH | ↑ | Todas, por serviço |
| PROD02 | Eficiência HH | HH padrão ganho / HH trabalhado × 100 | % | ↑ | Todas |
| PLN01 | PPC | compromissos concluídos / compromissos congelados × 100 | % | ↑ | Todas |
| PLN02 | Prontidão | workpacks liberados / workpacks previstos para início × 100 | % | ↑ | Todas |
| PLN03 | SPI | EV / PV | índice | ↑* | CAPEX, Paradas com EVM |
| PLN04 | Atraso de conclusão | max(0, término real − término baseline) | dias | ↓ | Spot, Paradas, CAPEX |
| PLN05 | Atendimento de prazo | entregas no prazo / entregas elegíveis × 100 | % | ↑ | Todas |
| FIN01 | Custo unitário | custo atribuível / quantidade aceita | R$/un | ↓ | Todas, por serviço |
| FIN02 | CPI | EV / AC | índice | ↑* | CAPEX, Paradas com EVM |
| FIN03 | Margem operacional | (receita reconhecida − custo operacional atribuível) / receita reconhecida × 100 | % | ↑ | Todas |
| FIN04 | Desvio de custo | (custo real − orçamento equivalente) / orçamento equivalente × 100 | % | ↓ | Todas |
| QUA01 | Retrabalho | HH retrabalho / HH trabalhado × 100 | % | ↓ | Todas |
| QUA02 | Aceite inicial | inspeções aprovadas na primeira vez / inspeções iniciais × 100 | % | ↑ | Todas |
| SEG01 | Taxa de incidentes registráveis | incidentes registráveis × fator de exposição / HH exposição | taxa | ↓ | Todas |
| SEG02 | Conformidade APR | APR conformes / APR exigidas × 100 | % | ↑ | Todas |
| RAM01 | Disponibilidade física | tempo disponível / tempo requerido × 100 | % | ↑ | Manutenção, se atribuível |
| RAM02 | MTBF | horas de operação / falhas elegíveis | h | ↑ | Manutenção, se disponível |
| RAM03 | MTTR | horas de reparo / falhas reparadas | h | ↓ | Manutenção, se disponível |
| PAR01 | Duração relativa da parada | duração real / duração baseline | índice | ↓ | Paradas |
| SPO01 | Lead time de atendimento | início real − solicitação válida | h | ↓ | Spot |

*SPI/CPI acima de 1 não são garantia de excelência: exigir diagnóstico de baseline, qualidade e avanço; para score composto limitar recompensa acima de teto aprovado. Não usar disponibilidade de ativos para penalizar KW quando resultado não estiver sob seu controle; classificar atribuição e apresentar separadamente indicadores compartilhados. Não incentivar subnotificação de incidentes. Definir fator de exposição e critérios de registro com SSMA. Não duplicar peso de KPIs inversos (RES02 e PROD01) ou fortemente correlacionados.

### 5.1 Regras de medição

- HH disponível = horas de pessoal efetivamente disponibilizado ao contrato no período segundo calendário aprovado; excluir ausências não disponibilizadas, registrar separadamente. Classificar integralmente em categorias mutuamente exclusivas: produção direta, apoio necessário, impacto/espera, retrabalho, outras horas. HH trabalhado e produtivo devem ter definição corporativa aprovada; HM segue lógica equivalente.
- HH padrão ganho = soma(quantidade aceita × HH padrão unitário da versão vigente); não usar produtividade real como padrão retroativo.
- EVM: PV = valor orçado do trabalho previsto, EV = valor orçado do trabalho realizado aceito, AC = custo real equivalente. Mesma data de corte e escopo.
- PPC usa programação congelada, não reescrever denominador após execução. Registrar cancelamentos e mudanças autorizadas separadamente.
- Margem usa regime e escopo contábil consistentes, inclusive tratamento de indiretos e impostos definido por Controladoria.
- Agregação de taxas = soma(numeradores)/soma(denominadores), nunca média simples de percentuais sem justificativa. Lead time e duração: mediana e P90 conforme distribuição. Moeda com referência temporal e política de conversão documentadas.
- Denominador zero → null + motivo. Valores negativos permitidos apenas quando semântica prevê. Dado faltante → pendência, sem imputação silenciosa. Exibir numerador, denominador, fonte, versão e data de corte.

## 6. Normalização e grupos comparáveis

Filtros de grupo: BU, família de serviço, disciplina, unidade de produção, regime contratual, fase, complexidade, condições de acesso, turno, mecanização, região e janela de referência. Só usar fatores materialmente relevantes e registrados antes da comparação.

Nível 1: conversão de unidades (m, m², t, un), moeda e janela. Nível 2: intensidade por unidade física, HH/HM, exposição ou orçamento equivalente. Nível 3: estratificação por características. Nível 4 (futuro): regressão/ajuste estatístico validado por especialistas, com versão, erro, tamanho amostral e documentação. Não inventar multiplicadores de complexidade; não ajustar por desperdícios que são justamente objeto da avaliação.

Exemplo: comparar m² de pintura de mesma preparação de superfície, sistema de pintura, acesso e condições de execução; não comparar m² de pintura diretamente com tonelada de montagem. Comparações transversais entre BUs devem usar KPIs comuns definidos de forma equivalente ou scores relativos aos respectivos pares, com ressalvas.

Outliers: marcar por regra IQR (abaixo de Q25−1,5×IQR ou acima de Q75+1,5×IQR) para investigação; não excluir automaticamente. Exclusão precisa de motivo, aprovação e trilha. Registrar cobertura do grupo, número de contratos distintos e período. Se grupo insuficiente, ampliar contexto somente por hierarquia de fallback previamente aprovada e rotular a mudança. Nunca mesclar grupos incompatíveis.

## 7. Motor estatístico — especificação implementável

### 7.1 Elegibilidade e quartis

Política KW inicial proposta: mínimo 8 unidades distintas por grupo/KPI; 8–19 = confiança preliminar; ≥20 = referência operacional interna, condicionada à qualidade; <8 = sem quartil publicável. Esses limites são heurísticos, não validação estatística nem regra Solomon. Exibir n, dispersão, cobertura e período. Grupos pequenos ou dominados por um único contexto devem ser revisados.

Orientar o valor para que maior seja melhor: z=x para ↑; z=−x para ↓; para faixa-alvo, z=−distância até a faixa (zero dentro). Calcular percentis P25/P50/P75 com interpolação linear tipo 7: h=(n−1)p, j=floor(h), g=h−j, quantil=z[j]+g×(z[min(j+1,n−1)]−z[j]), vetor crescente, p em [0,1].

Classificação: Q1 se z≥P75; Q2 se P50≤z<P75; Q3 se P25≤z<P50; Q4 se z<P25. Empates recebem mesma classe. Se todos os valores iguais, classificar como 'sem diferenciação', não Q1. Quartis com empates podem ter tamanhos desiguais; sinalizar. Para ↔, valores dentro da faixa são igualmente desejáveis e o benchmark bruto pode não ser único.

Guardar snapshot imutável: grupo, critérios, IDs elegíveis, versões dos KPIs, amostra, percentis, método, referências, data e aprovador. Usar snapshot congelado para acompanhar melhoria longitudinal; apresentar benchmark móvel em visão separada. No MVP, referência interna inclui o próprio contrato no grupo quando elegível; informar esse fato. Permitir comparação leave-one-out como análise de sensibilidade, não misturar resultados.

### 7.2 Gaps

Para ↑, referência Q1 B = P75 dos valores brutos; gap adverso=max(0,B−x). Para ↓, B=P25 bruto; gap=max(0,x−B). Gap percentual = gap/abs(B)×100 quando B≠0 e faz sentido; taxas em pontos percentuais. Para ↔, gap=distância até faixa aprovada. Mostrar desvio favorável separadamente. Referência Q1 = limiar, não média do quartil. Permitir mediana dos melhores como referência aspiracional explicitamente identificada.

### 7.3 Score de desempenho KW (opcional, não Solomon)

Para cada KPI elegível, percentil empírico com empate: score=100×(n_menor+0,5×n_igual)/n no espaço orientado. Para valores externos à amostra, pode resultar em 0 ou 100. Score dimensional = soma(score×peso)/soma(pesos elegíveis). Score geral por dimensões da matriz abaixo. Nunca confundir score com percentual de meta atingido. Não calcular score quando cobertura ponderada <80% dos KPIs aplicáveis ou dimensão obrigatória ausente; mostrar pendências. N/A aprovado não integra denominador; ausência de dado aplicável integra cobertura. Segurança/qualidade críticas bloqueiam classificação executiva de excelência independentemente do score; limites devem ser homologados. Não rotular score como quartil geral sem calcular distribuição própria de scores de pares.

| Dimensão / peso % | Manutenção | Paradas | Spot | CAPEX |
|---|---:|---:|---:|---:|
| Recursos e produtividade | 30 | 30 | 30 | 25 |
| Planejamento e prazo | 20 | 25 | 25 | 25 |
| Custos e margem | 25 | 20 | 25 | 30 |
| Qualidade | 10 | 10 | 10 | 10 |
| SSMA | 15 | 15 | 10 | 10 |

Pesos iniciais propostos; validar por BU. KPIs de confiabilidade entram como dimensão específica ou diagnóstico complementar após homologação. Pesos internos iguais entre indicadores selecionados, salvo configuração aprovada; evitar dupla ponderação. Publicar versão de configuração e preservar resultados históricos.

## 8. Monetização e gestão de oportunidades

| Oportunidade | Fórmula inicial | Condição |
|---|---|---|
| Intensidade HH | max(0, HH/un real − referência) × quantidade elegível × custo evitável HH | volume e mix equivalentes |
| Utilização MO | max(0, utilização alvo − real) × HH disponível × custo evitável HH | usar taxas em fração; capacidade liberada não é automaticamente economia |
| Custo unitário | max(0, custo/un real − referência) × quantidade elegível | não somar com componentes já incluídos |
| Máquina | HM excedente evitável × tarifa evitável HM | separar custo fixo e variável |
| Desmobilização | dias evitáveis × custo marginal diário | comprovar possibilidade de retirada |
| Perda de produção cliente | horas evitáveis × margem de contribuição/h validada pelo cliente | apresentar fora dos ganhos KW |

Aplicar fator de recuperabilidade aprovado [0,1], horizonte e custo de implantação. Potencial bruto × recuperabilidade = benefício realizável estimado; benefício líquido = benefício estimado − custo de implantação (mesmo horizonte). Categorias: redução de custo efetivo, custo evitado, capacidade liberada, receita/margem incremental, benefício ao cliente. Não somar categorias alternativas. Vincular oportunidades ao mesmo pool de custo e identificar sobreposição; apenas oportunidades sem sobreposição ou com rateio aprovado podem compor total. Financeiro valida realização com evidências; estimativa nunca entra como economia realizada.

Exemplo sintético: serviço com 2,0 HH/m², Q1 de 1,6 HH/m², 10.000 m² elegíveis, R$ 45/HH evitável. Potencial 4.000 HH e R$ 180.000; recuperabilidade 60% = R$ 108.000; implantação R$ 20.000 → benefício líquido estimado R$ 88.000. Se horas não forem evitáveis financeiramente, classificar como capacidade liberada.

Plano de ação: ID, KPI, gap, causa validada (5 Porquês/Ishikawa/Pareto), workpack, responsável, prazo, custo, benefício, dependências, evidências, status, baseline, meta e medição pós-ação. Priorizar pelo benefício líquido, viabilidade, risco e urgência; SSMA e obrigações contratuais precedem retorno econômico. Fluxo: identificado → em análise → aprovado → em execução → verificação → encerrado/reaberto.

## 9. Módulos e experiência de uso

1. **Cockpit executivo:** margem, recursos, desempenho por BU, mapa de quartis, oportunidades estimadas/realizadas separadas, tendência e alertas de qualidade.
2. **Benchmark Lab:** seleção KPI/grupo/janela, histograma ou boxplot com limites, posição do contrato, tamanho amostral, comparabilidade e drill-down.
3. **Performance do contrato:** planejado × real × meta × benchmark, curva S quando aplicável, HH/HM, custos, impactos e evolução histórica.
4. **Resource Intelligence:** histograma de recursos planejados/reais, mobilização/desmobilização, previsão de capacidade excedente, motivo e custo evitável. Previsão futura deve mostrar premissas e não ser tratada como realizado.
5. **Gap & Value:** waterfall sem dupla contagem, Pareto, matriz impacto × viabilidade, responsáveis e evidências.
6. **Planos de ação:** workflow, Kanban, prazos e verificação de eficácia.
7. **Data Hub:** importações, mapeamento, validações, erros por linha, origem, aprovação e fechamento.
8. **Administração:** contratos, BUs, grupos, indicadores, pesos, metas, usuários, permissões e snapshots.

Interface corporativa inspirada em ERP/Primavera: tipografia Arial, densidade informacional controlada, tabelas filtráveis, grid leve, navegação lateral, cabeçalho de contexto, verde institucional/dourado/grafite (tokens finais conforme manual KW). Cores semânticas Q1 verde, Q2 verde claro, Q3 âmbar, Q4 vermelho; sempre incluir texto e ícones, não depender de cor. Exportação CSV/XLSX e relatório executivo com referência, fonte, período e versão. Mostrar estado vazio, carregamento, erro, dado não homologado e amostra insuficiente.

## 10. Arquitetura técnica proposta

Frontend React + TypeScript + Vite; TanStack Query; ECharts; Zod; importação XLSX. Backend PostgreSQL/Supabase (Auth, RLS, storage, migrations, funções SQL/RPC para cálculos e API segura). Deploy Vercel, ambientes dev/homolog/prod. Escolhas propostas, sujeitas à TI KW. Manter segredos apenas no servidor; chave service role nunca no frontend. Motor de cálculo no backend, não duplicar regra no browser. Jobs idempotentes para importação e snapshots. Não presumir licenças ou credenciais.

Estrutura sugerida:
```text
src/features/{contracts,data-hub,benchmarks,performance,resources,opportunities,actions,admin}/
src/components/   src/lib/   src/types/
supabase/migrations/   supabase/functions/
tests/{unit,integration,e2e}/   docs/
```

### 10.1 Modelo relacional mínimo

Todas as tabelas têm UUID, tenant_id (quando aplicável), created_at, created_by; tabelas mutáveis incluem updated_at. FK e constraints obrigatórias; valores monetários NUMERIC, não float.

| Tabela | Campos principais |
|---|---|
| business_units | code, name |
| contracts | bu_id, code, client, site, regime, start_date, end_date, status |
| workpacks | contract_id, parent_id, wls_stage, discipline, service_family, unit, baseline_version |
| resource_events | contract_id, workpack_id, resource_type, category, hours, event_date, impact_reason, source_id |
| production_events | workpack_id, event_date, quantity_accepted, unit, standard_version, evidence_id |
| schedule_baselines | contract_id, version, approval_date, planned_start/end, planned_hh/hm, planned_value |
| schedule_commitments | workpack_id, period, frozen_at, planned_qty, completed_at, status |
| mobilization_events | contract_id, resource_group, planned_date, actual_date, type, quantity, rate |
| financial_facts | contract_id, workpack_id, period, cost_pool_id, cost_type, amount, accounting_basis |
| quality_safety_facts | contract_id, period, metric_code, numerator, denominator, evidence_id |
| kpi_definitions | code, version, unit, direction, aggregation, formula_key, applicability, validation_rules |
| kpi_observations | entity_id, kpi_version_id, period_start/end, numerator, denominator, raw_value, normalized_value, status |
| peer_groups | name, criteria_json, statistical_unit, fallback_policy, version |
| benchmark_snapshots | group_id, kpi_version_id, window, n, p25,p50,p75, method, status |
| benchmark_members | snapshot_id, observation_id, oriented_value, exclusion_reason |
| assessments | snapshot_id, observation_id, quartile, percentile_score, gap_abs, gap_rel |
| score_configs | bu_id, version, weights_json, coverage_threshold, gates_json |
| opportunities | assessment_id, cost_pool_id, gross_value, recoverability, implementation_cost, benefit_type, approval_status |
| action_plans | opportunity_id, owner_id, due_date, status, root_cause, target, verification |
| realized_benefits | opportunity_id, period, amount, evidence_id, finance_approval |
| imports / import_rows | source, checksum, external_key, mapping_version, row_status, errors |
| evidence / audit_log | entity_type, entity_id, source_ref, actor, action, before_json, after_json, timestamp |
| memberships | user_id, tenant_id, role, contract_scope |

Índices em tenant/contract/period/KPI; unique em fonte+external_key+version e snapshot+observation; usar FK compostas ou validação equivalente para evitar referência cruzada entre tenants. Fechamento aprovado gera versão imutável; retificação cria nova versão. Evidências ficam em storage privado com URLs temporárias.

### 10.2 Contratos de API (lógicos)

| Método / rota | Função |
|---|---|
| POST /imports | carregar arquivo em staging |
| POST /imports/:id/validate | validar e retornar erros |
| POST /imports/:id/approve | promover dados transacionalmente |
| POST /benchmarks/preview | simular grupo e elegibilidade |
| POST /benchmarks/snapshots | calcular snapshot versionado |
| GET /assessments | filtrar resultados e gaps |
| POST /opportunities | registrar monetização e sobreposição |
| PATCH /actions/:id | atualizar plano com validação de transição |
| POST /benefits/:id/approve | validar realização financeira |

Paginação, filtros, erros estruturados, autenticação, RBAC/RLS em todas as rotas. Não aceitar fórmulas JavaScript/SQL arbitrárias de usuário; usar funções versionadas permitidas e parâmetros tipados. Contrato de importação inclui contract_code, workpack_code, data, metric_code, value ou numerator/denominator, unit, source_ref, external_id; eventos detalhados usam layouts separados. Validar duplicidade, datas, unidades, balanço HH, escopo e consistência entre totais.

## 11. Governança, segurança e responsabilidades

| Papel | Responsabilidade |
|---|---|
| Diretoria/Gerência Executiva | aprovar diretrizes, pilotos, metas e decisões estratégicas |
| Planejamento Corporativo | manter método, catálogo, grupos, critérios e análises |
| Planejamento Operacional | registrar, reconciliar e justificar dados; executar controles |
| Gestão de Contratos | validar escopo, medição, receita e compromissos |
| Excelência Operacional | investigar causas e conduzir melhoria |
| Controladoria | aprovar custos, monetização e benefícios realizados |
| SSMA/Qualidade | homologar critérios e gates obrigatórios |
| TI | acessos, integração, backups, segurança e disponibilidade |

Perfis: administrador técnico, administrador metodológico, gestor executivo, gestor de contrato, analista operacional, validador financeiro, auditor leitura. Segregação entre registro e aprovação; acesso por contrato e menor privilégio. Benchmark entre contratos deve anonimizar pares quando usuário não tem acesso a dados individuais; evitar exposição indireta em grupos pequenos. Dados pessoais mínimos, política de retenção LGPD, logs, backup e teste de restauração. Não usar score para decisões individuais de RH; finalidade é desempenho de processos e contratos.

## 12. Implantação em ondas (roadmap estratégico de 180 dias)

| Onda | Prazo relativo | Entrega | Gate |
|---|---|---|---|
| 1 Diagnosticar | 0–30 dias | inventário de fontes, dicionário inicial, seleção de pilotos, baseline | método e dados mínimos aprovados |
| 2 Desenvolver | 31–60 | MVP, importação, motor de KPIs/quartis, cockpit e auditoria | testes técnicos e reconciliação |
| 3 Pilotar | 61–90 | aplicação em contratos selecionados, gaps, monetização e ações | validação Operação/Controladoria/Corporativo |
| 4 Expandir | 91–180 | expansão por BU, integração KWS, automações, capacitação e revisão | adoção e qualidade sustentadas |

Cada iniciativa deve registrar objetivo, escopo, responsável, entregáveis, prazo, dependências, riscos, indicadores e gate. Não liberar quartis se os pilotos não formarem amostra suficiente: apresentar diagnóstico individual e comparação com baseline/meta até obter pares adequados.

## 13. Critérios de aceite e testes obrigatórios

- Conjunto sintético crescente [10,20,30,40,50,60,70,80]: P25=27,5; P50=45; P75=62,5. Para ↑, 70/80 Q1; 10/20 Q4. Para ↓, 10/20 Q1; 70/80 Q4. Confirmar empates, amostra uniforme, n<8 e fallback.
- Razões agregadas: 1/2 e 9/10 → 10/12=83,333%, não 70%. Denominador zero retorna null; nenhuma divisão inválida.
- Monetização do exemplo de seção 8 retorna R$ 88.000 líquidos estimados; impedir dupla contagem e realização sem aprovação.
- Importação repetida não duplica eventos; rejeições têm explicação por linha; dados inválidos não entram no benchmark.
- Recalcular snapshot com mesmos dados/configuração produz resultado idêntico; alteração de regra não modifica histórico publicado.
- Usuário sem permissão não acessa contrato por URL, API, exportação ou storage; teste RLS com dois tenants.
- Cobertura insuficiente não gera score; falha de gate crítico bloqueia excelência; KPI N/A tratado corretamente.
- Filtros e drill-down reconciliam com fatos e totais; exportação inclui versões e data de corte.
- Testar responsividade desktop/tablet, acessibilidade de contraste, navegação por teclado, estados vazios e erros.
- Meta de performance inicial proposta: P95 < 3 s para consultas de cockpit com volume piloto homologado; definir carga e medir antes de produção.

## 14. Ordem de execução para agente de código

1. Criar migrations, autenticação, RBAC/RLS e seeds exclusivamente sintéticos.
2. Implementar importação staging, validação, reconciliação e aprovação.
3. Implementar catálogo, cálculo determinístico e testes de KPIs.
4. Implementar grupo de pares, snapshots, quartis, gaps e testes.
5. Construir cockpit, contrato e Benchmark Lab com dados persistidos.
6. Implementar recursos, oportunidades, ações e validação financeira.
7. Implementar score opcional, relatórios, integração autorizada e observabilidade.
8. Entregar README com setup, variáveis de ambiente de exemplo sem segredos, migrations, testes, arquitetura, modelo de dados, instruções de deploy e limitações.

Não declarar funcionalidade concluída sem teste. Não substituir backend por mock silencioso. Não criar ranking externo, alegação de certificação Solomon ou ganho econômico não comprovado. Manter configurações metodológicas editáveis com versionamento e aprovação, não hardcoded na interface.

## 15. Referências e decisões pendentes

Referências públicas consultadas em 24/11/2026:
- Solomon Associates — Data Quality, Benchmarking Methodology: https://www.solomoninsight.com/services/data-services/database-methodology
- Solomon Associates — Reliability & Maintenance Benchmarking: https://www.solomoninsight.com/benchmarking/reliability-maintenance
- Solomon Associates — Benchmarking Services: https://www.solomoninsight.com/benchmarking/
- Solomon Associates — FAQ: https://www.solomoninsight.com/about/faq

Contexto interno recuperado de discussões e registros anteriores sobre o Pilar de Planejamento Corporativo KW, WLS, quatro entregas estratégicas e roadmap de 180 dias. Não foi verificada nesta elaboração a íntegra da revisão oficialmente aprovada do plano estratégico; validar esta especificação com a versão vigente antes da implantação.

Pendências de homologação: fontes oficiais e API KWS; catálogo e critérios contábeis; definição de HH/HM; pesos, gates e amostra mínima; grupos por disciplina; política de acesso e anonimização; identidade visual; contratos-piloto; responsáveis e patrocínio. As escolhas estatísticas, tecnológicas e de produto deste documento são propostas KW, não prescrições proprietárias Solomon.
