/* Opções do ECharts que reproduzem os modelos do Histórico (mesmas cores e traços do design system). */
import { pct, num } from './opcoes.js';
const VERDE = '#276342', AMBAR = '#c07412', AZUL = '#0000FF', TEXTO = '#183e2a', TINTA = '#201e1e', GRADE = '#d9dcd6', EIXO = '#4f534d';

export function roscaItem(d, item) {
  const g = ['P', 'S', 'N', 'X'].filter(k => item.g[k] > 0);
  return {
    animation: false,
    title: { text: pct(item.wt), left: 'center', top: 'center', textStyle: { fontSize: 11, fontWeight: 400, color: TINTA } },
    tooltip: { formatter: p => item.nome + '\n' + p.name + ': ' + pct(p.value) },
    series: [{ type: 'pie', radius: [24, 38], center: ['50%', '50%'], startAngle: 90, avoidLabelOverlap: true,
      label: { fontSize: 11, color: TINTA, formatter: p => p.value < 0.005 ? '<1%' : num(p.value * 100, 0) + '%' },
      labelLine: { length: 3, length2: 2 }, emphasis: { scale: false },
      data: g.map(k => ({ name: d.nomesGrupo[k], value: item.g[k], itemStyle: { color: d.cores[k] } })) }]
  };
}

/* régua da precisão (mesmas cinco faixas do cartão de precisão): da pior (esquerda) à melhor (direita); o pino marca a margem da situação */
const FAIXAS = ['#DC2626', '#EA580C', '#CA8A04', '#65A30D', '#166534'];
const faixaDe = e => e <= 1 ? 4 : e <= 2 ? 3 : e <= 3 ? 2 : e <= 5 ? 1 : 0;
const posRegua = e => { const t = e <= 1 ? 4 + (1 - e) : e <= 2 ? 3 + (2 - e) : e <= 3 ? 2 + (3 - e) : e <= 5 ? 1 + (5 - e) / 2 : Math.max(0, 1 - (e - 5) / 20); return Math.min(.988, Math.max(.012, t / 5)); };

export const nomeSituacao = r => r.fam ? r.fam + ' · ' + r.det : r.det;

/* distribuição por situação: mesma estrutura mesclada da tabela (grupo e família ocupando várias linhas),
   desenhada no ECharts; as células vêm de uma série "custom" e as barras de uma série de barras */
const LINHA = 26, CAB = 28, BORDA = '#cfd3ca';
/* regra de cores das tabelas: cabeçalho verde 700 com filete âmbar, grupo verde 100, família verde 50 */
const TB = { cab: '#1f5036', filete: '#faac3d', grupo: '#d3e9db', familia: '#eef6f1', linha: 'rgba(255,255,255,.22)', titulo: '#183e2a' };
export const alturaDistribuicao = d => d.dist.length * LINHA + CAB + 2;
export function distribuicaoOpc(d, estreito, medio = false) {   // medio: largura intermediária (estreito + colunas de coletas e precisão compactas)
  const R = d.dist, mx = 1;   // eixo fixo em 0–100%
  const cg = estreito ? 8 : 116, cf = estreito ? 60 : 176, cd = estreito ? 104 : 150, cv = estreito ? (medio ? 76 : 0) : 104, cp = estreito ? (medio ? 126 : 0) : 184;   // cp: coluna de precisão amostral (± p.p.)
  const junto = (i, k) => i > 0 && R[i - 1].g === R[i].g && (!k || R[i - 1].fam === R[i].fam);
  const vao = (i, k) => { let n = 1; while (i + n < R.length && junto(i + n, k)) n++; return n; };
  const curto = t => t.startsWith('COM') ? 'COM ferr.' : t.startsWith('SEM') ? 'SEM ferr.' : t.replace('Aguardando', 'Aguard.');
  const familia = t => estreito ? (t.includes('Fora') ? 'Fora do local' : 'No local') : t;
  function celulas(params, api) {
    const k = params.dataIndex, r = R[k], cs = params.coordSys, h = cs.height / R.length, y = cs.y + k * h;
    const x0 = 0.5, xf = x0 + cg, xd = xf + cf, xb = cs.x - 8, xv = cs.x + cs.width + (estreito ? 46 : 52);
    const itens = [];
    const caixa = (x, yy, w, hh, fundo = 'none') => itens.push({ type: 'rect', shape: { x, y: yy, width: w, height: hh }, style: { fill: fundo, stroke: BORDA, lineWidth: 1 } });
    const texto = (t, x, yy, w, extra = {}) => itens.push({ type: 'text', style: { text: t, x, y: yy, width: w, overflow: 'break', fill: TINTA, fontSize: 11, lineHeight: 13, verticalAlign: 'middle', ...extra } });
    if (k === 0) {   // linha de cabeçalho, desenhada acima da primeira linha
      const topo = cs.y - CAB, fim = cv ? xv + cv + cp - 1.5 : xv;
      itens.push({ type: 'rect', shape: { x: x0, y: topo, width: fim - x0, height: CAB - 3 }, style: { fill: TB.cab } });
      itens.push({ type: 'rect', shape: { x: x0, y: topo + CAB - 3, width: fim - x0, height: 3 }, style: { fill: TB.filete } });
      const cols = estreito ? [[x0, xb - x0, 'Situação'], [xb, xv - xb, 'Participação'], ...(medio ? [[xv, cv - 1.5, 'Coletas', 'right'], [xv + cv, cp - 1.5, 'Precisão', 'right']] : [])]
        : [[x0, cg, 'Grupo'], [xf, xb - xf, 'Situação'], [xb, xv - xb, 'Participação'], [xv, cv - 1.5, 'Coletas', 'right'], [xv + cv, cp - 1.5, 'Precisão', 'right']];
      cols.forEach(([x, w, t, al], i) => {
        if (i) itens.push({ type: 'rect', shape: { x, y: topo, width: 1, height: CAB - 3 }, style: { fill: TB.linha } });
        texto(t, al ? x + w - 9 : x + (i ? 7 : 12), topo + (CAB - 3) / 2, w - 12, { fill: '#fff', fontWeight: 700, overflow: 'truncate', align: al || 'left' });
      });
    }
    if (!junto(k, false)) {
      const n = vao(k, false);
      caixa(x0, y, cg, h * n, TB.grupo);
      itens.push({ type: 'rect', shape: { x: x0, y, width: estreito ? cg : 5, height: h * n }, style: { fill: d.cores[r.g] } });
      if (!estreito) texto(d.nomesGrupo[r.g], x0 + 12, y + h * n / 2, cg - 16, { fill: TB.titulo, fontWeight: 700 });
    }
    if (r.fam) {
      if (!junto(k, true)) { const n = vao(k, true); caixa(xf, y, cf, h * n, TB.familia); texto(familia(r.fam), xf + 7, y + h * n / 2, cf - 12); }
    }
    const x = r.fam ? xd : xf, w = r.fam ? cd : cf + cd;
    caixa(x, y, w, h);
    texto('{c|' + r.cod + '} ' + (estreito ? curto(r.det) : r.det), x + 7, y + h / 2, w - 10, { overflow: 'truncate', rich: { c: { fontWeight: 700, fontSize: 11, fill: TINTA } } });
    caixa(xb, y, xv - xb, h);
    if (cv) { caixa(xv, y, cv - 1.5, h); texto(num(r.v, 0) + (medio ? '' : ' coletas'), xv + cv - 9, y + h / 2, cv - 12, { align: 'right', overflow: 'truncate' });
      caixa(xv + cv, y, cp - 1.5, h);
      texto(r.e == null ? '–' : '± ' + num(r.e, 2) + (medio ? '' : ' p.p.'), xv + cv + (medio ? 42 : 72), y + h / 2, medio ? 38 : 64, { align: 'right', overflow: 'truncate' });
      if (r.e != null) {   // régua: cinco faixas (a atual em cor cheia) e o pino na posição da margem
        const rx = xv + cv + (medio ? 50 : 82), sw = medio ? 12 : 18, gap = 2, at = faixaDe(r.e), ry = y + h / 2 + 2, larg = 5 * sw + 4 * gap, px = rx + posRegua(r.e) * larg;
        FAIXAS.forEach((c, i) => itens.push({ type: 'rect', shape: { x: rx + i * (sw + gap), y: ry, width: sw, height: 6, r: i === 0 ? [3, 0, 0, 3] : i === 4 ? [0, 3, 3, 0] : 0 }, style: { fill: c, opacity: i === at ? 1 : .28 } }));
        itens.push({ type: 'polygon', shape: { points: [[px - 4, ry - 7], [px + 4, ry - 7], [px, ry - 1]] }, style: { fill: TINTA } });
      }
    }
    return { type: 'group', children: itens };
  }
  const esquerda = cg + cf + cd + 0.5;
  return {
    animationDuration: 250,
    grid: { left: esquerda + 8, right: (estreito ? 46 : 52) + cv + cp, top: CAB + 1, bottom: 1, outerBoundsMode: 'none' },
    xAxis: { type: 'value', max: mx, show: false },
    yAxis: { type: 'category', inverse: true, data: R.map(r => r.cod), show: false },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: p => { const r = R[p[0].dataIndex];
      return r.cod + ' ' + nomeSituacao(r) + '\n' + d.nomesGrupo[r.g] + '\n' + pct(r.p) + ' · ' + num(r.v, 0) + ' coletas' + (r.e == null ? '' : ' · precisão ± ' + num(r.e, 2) + ' p.p.' + (r.w ? ' (IC 95%: ' + pct(r.w[0]) + ' a ' + pct(r.w[1]) + ')' : '')); } },
    series: [
      { type: 'custom', renderItem: celulas, data: R.map((r, k) => [0, k]), encode: { x: 0, y: 1 }, clip: false, silent: true, z: 1 },
      { type: 'bar', barWidth: 13, z: 3, showBackground: true, backgroundStyle: { color: '#eceee9', borderRadius: 2 },
        data: R.map(r => ({ value: r.p, itemStyle: { color: d.cores[r.g], borderRadius: 2 } })) },
      /* precisão amostral: traço do intervalo de confiança (Wilson, 95%) sobre a barra e o percentual logo após ele */
      { type: 'custom', z: 5, silent: true, clip: false, data: R.map((r, k) => [r.p, k]), encode: { x: 0, y: 1 }, renderItem: (params, api) => {
        const r = R[params.dataIndex], k = params.dataIndex, y = api.coord([0, k])[1], itens = [];
        const lo = r.w ? api.coord([Math.max(0, r.w[0]), k])[0] : null, hi = r.w ? api.coord([Math.min(1, r.w[1]), k])[0] : api.coord([r.p, k])[0];
        if (r.w) {
          const ln = (x1, y1, x2, y2) => itens.push({ type: 'line', shape: { x1, y1, x2, y2 }, style: { stroke: TINTA, lineWidth: 1.4 } });
          ln(lo, y, hi, y); ln(lo, y - 4, lo, y + 4); ln(hi, y - 4, hi, y + 4);
        }
        itens.push({ type: 'text', style: { text: pct(r.p), x: hi + 7, y, fill: TINTA, fontSize: 11, verticalAlign: 'middle' } });
        return { type: 'group', children: itens };
      } }
    ]
  };
}

/* regressão linear por mínimos quadrados sobre as semanas com dados */
function tendencia(itens) {
  const P = itens.map((it, i) => it.w != null ? [i, it.w] : null).filter(Boolean), n = P.length;
  if (n < 3 || !itens.some(i => i.mv != null)) return null;
  const mx = P.reduce((a, p) => a + p[0], 0) / n, my = P.reduce((a, p) => a + p[1], 0) / n;
  const sxx = P.reduce((a, p) => a + (p[0] - mx) ** 2, 0), sxy = P.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0), syy = P.reduce((a, p) => a + (p[1] - my) ** 2, 0);
  if (!sxx) return null;
  const b = sxy / sxx;
  return { b, a0: my - b * mx, r2: syy > 0 ? sxy * sxy / (sxx * syy) : 0, i0: P[0][0], i1: P[n - 1][0] };
}

/* vis: quais séries aparecem (botões da legenda); a grade, os meses e a referência ficam sempre */
export function evolucaoHist(d, vis = { dia: true, mes: true, tend: true, todos: true }) {
  const L = d.itens, n = L.length, tend = tendencia(L);
  const vals = (d.dias.length > 1 ? d.dias.map(x => x.w).concat((d.diasTodos || []).map(x => x.w)) : L.flatMap(i => [i.w, i.mv])).filter(v => v != null);   // com série diária, a escala vertical acompanha os dias
  let min = 0, max = Math.max(0.01, d.ref, ...vals, ...d.dias.map(x => x.w));
  if (d.dias.length > 1 && vals.length > 1) {   // eixo vertical ajustado aos dados
    min = 0;   // o eixo vertical sempre parte do zero, com ou sem filtro
    max = Math.min(1, Math.ceil((Math.max(...vals, d.ref) + 0.04) * 20) / 20);
    if (max - min < 0.1) max = min + 0.1;
  }
  const naLinha = i => { let a = i - 1, b = i + 1; while (a >= 0 && L[a].w == null) a--; while (b < n && L[b].w == null) b++;
    if (a < 0 && b >= n) return min; if (a < 0) return L[b].w; if (b >= n) return L[a].w; return L[a].w + (L[b].w - L[a].w) * (i - a) / (b - a); };
  const mensal = Array(n).fill(null);
  for (let i = 0; i < n;) { let j = i; while (j + 1 < n && L[j + 1].mk === L[i].mk) j++; if (L[i].mv != null) mensal[Math.round((i + j) / 2)] = L[i].mv; i = j + 1; }
  const primeira = L.findIndex(i => i.w != null);   // semanas anteriores ao primeiro dado não são lacuna
  const prender = v => Math.min(max, Math.max(min, v));

  const series = [
    /* com filtro: a série sem filtro fica esmaecida ao fundo (nada some), e a filtrada em destaque por cima */
    ...(vis.todos && d.dias.length > 1 && d.diasTodos && d.diasTodos.length > 1 ? [{ id: 'todos', type: 'line', xAxisIndex: 1, symbol: 'circle', symbolSize: 3, showSymbol: false, clip: true, z: 2, lineStyle: { color: '#aab1a8', width: 1.2, opacity: .7 }, itemStyle: { color: '#aab1a8' },
      data: d.diasTodos.map(x => ({ value: [x.pos, x.w], t: x.t, dia: x.dia, q: x.q, todos: true })) }] : []),
    /* só a linha por dia (e a tendência); sem dados diários, cai para a linha semanal para o gráfico não ficar vazio */
    ...(d.dias.length > 1 ? [{ id: 'dia-lig', type: 'line', xAxisIndex: 1, showSymbol: false, silent: true, clip: true, z: 2.5, lineStyle: { color: VERDE, width: vis.dia ? 1.2 : 0, type: [2, 3], opacity: .8 }, tooltip: { show: false },
      data: d.dias.map(x => [x.pos, x.w]) }] : []),   // pontilhada por baixo: liga os dias com dados por cima das lacunas, onde a linha cheia quebra
    d.dias.length > 1
      ? { id: 'dia', type: 'line', xAxisIndex: 1, symbol: 'circle', symbolSize: 3, showSymbol: false, clip: true, z: 3, silent: !vis.dia, lineStyle: { color: VERDE, width: vis.dia ? 1.4 : 0 }, itemStyle: { color: VERDE },
          data: d.dias.flatMap((x, i) => { const pt = { value: [x.pos, x.w], t: x.t, dia: x.dia, q: x.q }; return i && x.pos - d.dias[i - 1].pos > 0.5 ? [{ value: [x.pos - 0.01, null] }, pt] : [pt]; }),   // intervalo sem dados maior que uma semana: a linha quebra em vez de ligar os pontos
          markLine: { silent: true, symbol: 'none', animation: false,
            data: [...L.map((_, i) => ({ xAxis: i, label: { show: false }, lineStyle: { color: '#e9ebe6', type: 'solid', width: 1, opacity: 1 } })),   // semanas: só uma textura de fundo
              /* divisórias dos meses: caem nos mesmos pontos da linha Mês, de modo que o rótulo fica centralizado entre duas linhas */
              ...L.flatMap((it, i) => i && it.mk !== L[i - 1].mk ? [{ xAxis: i - 0.5, label: { show: false }, lineStyle: { color: '#9aa196', type: 'solid', width: 1.2, opacity: 1 } }] : []),
              { yAxis: d.ref, lineStyle: { color: '#000', width: 1.2, type: [6, 4], opacity: 1 }, label: { show: true, position: 'insideEndTop', color: '#000', formatter: 'ref. ' + num(d.ref * 100, 0) + '%' } }] } }
      : { id: 'sem', type: 'line', connectNulls: true, symbol: 'circle', symbolSize: 4, z: 3, silent: !vis.dia, lineStyle: { color: VERDE, width: vis.dia ? 2 : 0 }, itemStyle: { color: VERDE, opacity: vis.dia ? 1 : 0 }, data: L.map(i => i.w),
          markLine: { silent: true, symbol: 'none', lineStyle: { color: '#000', width: 1.4, type: [6, 4] }, label: { position: 'insideEndTop', color: '#000', formatter: 'ref. ' + num(d.ref * 100, 0) + '%' }, data: [{ yAxis: d.ref }] } }
  ];
  /* média do mês: pontos no centro das semanas de cada mês, ligados em tracejado, com o valor */
  if (vis.mes && mensal.some(v => v != null)) series.push({ id: 'mes', type: 'line', connectNulls: true, symbol: 'circle', symbolSize: 2, z: 4, lineStyle: { width: 0 }, itemStyle: { color: 'rgba(0,0,0,0)', borderWidth: 0 },   // só o rótulo (o rótulo precisa de um símbolo invisível) do valor, sem linha
    label: { show: true, position: 'top', color: AMBAR, fontSize: 11, fontWeight: 600, textBorderColor: '#fff', textBorderWidth: 3, formatter: p => num(p.value * 100, 0) + '%' }, data: mensal });
  if (tend && vis.tend) series.push({ id: 'tend', type: 'line', xAxisIndex: 1, symbol: 'none', z: 4, lineStyle: { color: AZUL, width: 1.5, type: 'dotted' },
    data: [[tend.i0, prender(tend.a0 + tend.b * tend.i0)], [tend.i1, prender(tend.a0 + tend.b * tend.i1)]] }, { id: 'tendTxt', type: 'scatter', xAxisIndex: 1, symbolSize: 1, silent: true, z: 5, itemStyle: { color: 'transparent' },
    label: { show: true, position: tend.i1 < n - 7 ? 'right' : 'top', color: AZUL, fontSize: 11, textBorderColor: '#fff', textBorderWidth: 3, formatter: (tend.b >= 0 ? '+' : '') + num(tend.b * 100, 2) + ' p.p./sem' },
    data: [[tend.i1, prender(tend.a0 + tend.b * tend.i1)]] });

  const option = {
    grid: { left: 66, right: 18, top: 22, bottom: 4 },
    xAxis: [
      { type: 'category', data: L.map(i => i.lab), axisLine: { lineStyle: { color: EIXO, width: 1.2 } }, axisTick: { show: false },
        splitLine: { show: false }, axisLabel: { show: false } },   // os níveis do eixo (Dia, Semana, Mês, Ano) são desenhados em HTML abaixo do gráfico
      { type: 'value', min: -0.5, max: n - 0.5, show: false }
    ],
    yAxis: { type: 'value', min, max, interval: .05, name: 'Horas Produtivas (%)', nameLocation: 'middle', nameGap: 42, nameTextStyle: { color: EIXO, fontSize: 11 },   // marcas a cada 5 p.p., com o valor em cada linha da grade
      axisLabel: { show: true, color: '#6b7069', fontSize: 10, margin: 6, formatter: v => num(v * 100, 0) + '%' }, axisTick: { show: true, length: 3, lineStyle: { color: '#9aa196' } },
      /* mesma grade de 5 em 5 p.p., mas alternando linhas de 10 p.p. (mais firmes) e de 5 p.p. (quase invisíveis) */
      axisLine: { show: true, lineStyle: { color: EIXO, width: 1.2 } }, splitLine: { lineStyle: { color: ['#dfe2dc', '#eff1ed'], width: 1 } } },
    tooltip: { trigger: 'item', confine: true,
      formatter: p => { if (p.seriesId === 'mes') { const m = L[p.dataIndex]; return (m.mt || 'Média do mês') + ': ' + pct(p.value); } const x = p.data; if (x && x.dia) return (x.todos ? 'Sem filtro · ' : '') + x.t + '/' + x.dia.slice(0, 4) + ': Horas Produtivas ' + pct(x.value[1]) + ' · ' + num(x.q, 0) + ' coletas';
        const it = L[p.dataIndex]; return it ? it.t + ': ' + (it.w == null ? 'sem dados' : pct(it.w)) : ''; } },
    series
  };
  return { option, tend };
}
