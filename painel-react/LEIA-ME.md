# Painel de resultados (React + Apache ECharts)

Código-fonte do **Painel de resultados** (base única: planilha + lançamentos) e do **mapa da planta** em ECharts (lateral do Painel e dos Apontamentos). Se os dados do mapa não carregarem, o painel usa `web/mapa_performance.html`, que também é a fonte do desenho. O restante do painel continua em `web/index.html`.

    node extrair-mapa.mjs   # só quando web/mapa_performance.html mudar: recria web/mapa-dados/amp.json

    npm install      # uma vez
    npm run build    # gera web/painel-react/painel.js e painel.css

Depois de gerar, aumente o `?v=` das duas referências a `painel-react/` em `web/index.html` (evita cópia antiga no navegador).
Os dados chegam prontos de `dadosHistorico()` em `web/index.html`; filtros e regras de cálculo ficam lá.
A pasta `node_modules/` não precisa ir para o Nextcloud nem para o GitHub: exclua-a da sincronização.
