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
export function distribuicaoOpc(d, estreito) {
  const R = d.dist, mx = 1;   // eixo fixo em 0–100%
  const cg = estreito ? 8 : 116, cf = estreito ? 60 : 176, cd = estreito ? 104 : 150, cv = estreito ? 0 : 104, cp = estreito ? 0 : 184;   // cp: coluna de precisão amostral (± p.p.)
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
      const cols = estreito ? [[x0, xb - x0, 'Situação'], [xb, xv - xb, 'Participação']]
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
    if (cv) { caixa(xv, y, cv - 1.5, h); texto(num(r.v, 0) + ' coletas', xv + cv - 9, y + h / 2, cv - 12, { align: 'right', overflow: 'truncate' });
      caixa(xv + cv, y, cp - 1.5, h);
      texto(r.e == null ? '–' : '± ' + num(r.e, 2) + ' p.p.', xv + cv + 72, y + h / 2, 64, { align: 'right', overflow: 'truncate' });
      if (r.e != null) {   // régua: cinco faixas (a atual em cor cheia) e o pino na posição da margem
        const rx = xv + cv + 82, sw = 18, gap = 2, at = faixaDe(r.e), ry = y + h / 2 + 2, larg = 5 * sw + 4 * gap, px = rx + posRegua(r.e) * larg;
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

/* coletas por dia (soma de QTDE), em linha: o mesmo recorte da série diária da evolução */
export function coletasDiaOpc(d) {
  const L = d.dias.slice().sort((a, b) => a.dia < b.dia ? -1 : 1), mes = new Set();
  L.forEach((x, i) => { if (!i || x.dia.slice(0, 7) !== L[i - 1].dia.slice(0, 7)) mes.add(i); });
  const MES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  return {
    animation: false,
    grid: { left: 54, right: 18, top: 14, bottom: 26 },
    xAxis: { type: 'category', data: L.map(x => x.dia), boundaryGap: false, axisLine: { lineStyle: { color: EIXO, width: 2 } }, axisTick: { show: false },
      axisLabel: { interval: i => mes.has(i), color: TEXTO, fontSize: 11, formatter: v => MES[+v.slice(5, 7) - 1] + '/' + v.slice(2, 4) }, splitLine: { show: true, interval: i => mes.has(i), lineStyle: { color: GRADE } } },
    yAxis: { type: 'value', min: 0, axisLabel: { color: TEXTO, fontSize: 11, formatter: v => num(v, 0) }, axisLine: { show: true, lineStyle: { color: EIXO, width: 2 } }, splitLine: { lineStyle: { color: GRADE } } },
    tooltip: { trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: GRADE } }, formatter: ps => { const x = L[ps[0].dataIndex]; return x.t + '/' + x.dia.slice(0, 4) + ': ' + num(x.q, 0) + ' coletas · Horas Produtivas ' + pct(x.w); } },
    series: [{ type: 'line', symbol: 'none', lineStyle: { color: VERDE, width: 2 }, areaStyle: { color: 'rgba(39,99,66,.10)' }, data: L.map(x => x.q) }]
  };
}

export function evolucaoHist(d) {
  const L = d.itens, n = L.length, tend = tendencia(L);
  const vals = L.flatMap(i => [i.w, i.mv]).filter(v => v != null);
  let min = 0, max = Math.max(0.01, d.ref, ...vals, ...d.dias.map(x => x.w));
  if (d.dias.length > 1 && vals.length > 1) {   // eixo vertical ajustado aos dados
    min = Math.max(0, Math.floor((Math.min(...vals, d.ref) - 0.04) * 20) / 20);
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
    { id: 'sem', type: 'line', connectNulls: true, symbol: 'circle', symbolSize: 4, z: 3, lineStyle: { color: VERDE, width: 2 }, itemStyle: { color: VERDE },
      data: L.map(i => i.w),
      markLine: { silent: true, symbol: 'none', lineStyle: { color: AMBAR, width: 1.4, type: 'solid' }, label: { position: 'insideStartTop', color: AMBAR, formatter: 'ref. ' + num(d.ref * 100, 0) + '%' }, data: [{ yAxis: d.ref }] } },
    { id: 'dia', type: 'line', xAxisIndex: 1, symbol: 'none', silent: true, clip: true, z: 2, lineStyle: { color: 'rgba(39,99,66,.6)', width: 1 }, data: d.dias.length > 1 ? d.dias.map(x => [x.pos, x.w]) : [],
      markLine: { silent: true, symbol: 'none', animation: false, label: { show: false }, lineStyle: { color: GRADE, type: 'solid', width: 1, opacity: .7 }, data: L.map((_, i) => ({ xAxis: i })) } },   // grade vertical no centro de cada semana
    { id: 'mes', type: 'line', connectNulls: true, symbol: 'circle', symbolSize: 4, z: 4, lineStyle: { color: AMBAR, width: 1.4, type: [6, 4] }, itemStyle: { color: AMBAR },
      label: { show: true, position: 'top', color: AMBAR, fontSize: 11, textBorderColor: '#fff', textBorderWidth: 3, formatter: p => num(p.value * 100, 0) + '%' }, data: mensal },
    { id: 'vazio', type: 'scatter', symbolSize: 1, z: 5, itemStyle: { color: 'transparent' }, label: { show: true, position: 'top', color: '#6b7069', fontSize: 11, formatter: 'x' },
      data: L.map((it, i) => it.w == null && !it.fut && i > primeira ? naLinha(i) : null) }
  ];
  if (tend) series.push({ id: 'tend', type: 'line', xAxisIndex: 1, symbol: 'none', z: 4, lineStyle: { color: AZUL, width: 1.5, type: 'dotted' },
    data: [[tend.i0, prender(tend.a0 + tend.b * tend.i0)], [tend.i1, prender(tend.a0 + tend.b * tend.i1)]] }, { id: 'tendTxt', type: 'scatter', xAxisIndex: 1, symbolSize: 1, silent: true, z: 5, itemStyle: { color: 'transparent' },
    label: { show: true, position: tend.i1 < n - 7 ? 'right' : 'top', color: AZUL, fontSize: 11, textBorderColor: '#fff', textBorderWidth: 3, formatter: (tend.b >= 0 ? '+' : '') + num(tend.b * 100, 2) + ' p.p./sem' },
    data: [[tend.i1, prender(tend.a0 + tend.b * tend.i1)]] });

  const option = {
    grid: { left: 66, right: 18, top: 22, bottom: 4 },
    xAxis: [
      { type: 'category', data: L.map(i => i.lab), axisLine: { lineStyle: { color: EIXO, width: 2 } }, axisTick: { show: false },
        splitLine: { show: false }, axisLabel: { show: false } },   // os níveis do eixo (Dia, Semana, Mês, Ano) são desenhados em HTML abaixo do gráfico
      { type: 'value', min: -0.5, max: n - 0.5, show: false }
    ],
    yAxis: { type: 'value', min, max, interval: (max - min) / 4, name: 'Horas Produtivas (%)', nameLocation: 'middle', nameGap: 24, nameTextStyle: { color: EIXO, fontSize: 11 },
      axisLabel: { show: false }, axisLine: { show: true, lineStyle: { color: EIXO, width: 2 } }, splitLine: { lineStyle: { color: GRADE } } },
    tooltip: { trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: GRADE } },
      formatter: ps => { const p = Array.isArray(ps) ? ps[0] : ps, it = L[p.dataIndex]; if (!it) return ''; return it.t + ': ' + (it.w == null ? 'sem dados' : pct(it.w)) + (it.mv != null ? '\n' + it.mt + ': ' + pct(it.mv) : ''); } },
    series
  };
  return { option, tend };
}
