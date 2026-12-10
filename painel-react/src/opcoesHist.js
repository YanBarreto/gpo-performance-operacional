/* Opções do ECharts que reproduzem os modelos do Histórico (mesmas cores e traços do design system). */
import { pct, num } from './opcoes.js';
const VERDE = '#276342', TEXTO = '#183e2a', TINTA = '#201e1e', GRADE = '#d9dcd6', EIXO = '#4f534d';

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

/* ---------- evolução: um só gráfico no tempo, do ano ao minuto ---------- */
const COR_TEND = '#1d5fa8';
const DIA = 86400000, MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const dd = v => String(v).padStart(2, '0');
export const instanteDia = (iso, minutos = 720) => Date.parse(iso + 'T00:00:00Z') + minutos * 60000;   // datas em UTC, para o eixo não depender do fuso
const quando = v => { const x = new Date(v); return dd(x.getUTCDate()) + '/' + dd(x.getUTCMonth() + 1) + '/' + x.getUTCFullYear(); };

/* semana ISO de um instante */
const semanaISO = v => { const x = new Date(v); x.setUTCDate(x.getUTCDate() + 3 - (x.getUTCDay() + 6) % 7);
  return 1 + Math.round(((x - Date.UTC(x.getUTCFullYear(), 0, 4)) / DIA - 3 + (new Date(Date.UTC(x.getUTCFullYear(), 0, 4)).getUTCDay() + 6) % 7) / 7); };
const HORA = 3600000, MIN = 60000;
const passoFixo = (ms, base = 0) => ({ ini: v => Math.floor((v - base) / ms) * ms + base, prox: v => v + ms });
const UNIDADES = {
  Ano: { ini: v => Date.UTC(new Date(v).getUTCFullYear(), 0, 1), prox: v => Date.UTC(new Date(v).getUTCFullYear() + 1, 0, 1), rot: v => String(new Date(v).getUTCFullYear()) },
  Mês: { ini: v => Date.UTC(new Date(v).getUTCFullYear(), new Date(v).getUTCMonth(), 1), prox: v => Date.UTC(new Date(v).getUTCFullYear(), new Date(v).getUTCMonth() + 1, 1), rot: v => MESES[new Date(v).getUTCMonth()] },
  Semana: { ...passoFixo(7 * DIA, 4 * DIA), rot: v => String(semanaISO(v)) },   // 05/01/1970 foi uma segunda-feira
  Dia: { ...passoFixo(DIA), rot: v => dd(new Date(v).getUTCDate()) }
};
/* do mais fino ao mais amplo, conforme o tamanho do trecho visível */
export function niveisTempo(a, b) {
  const trecho = b - a;
  const hora = n => ({ nome: 'Hora', ...passoFixo(n * HORA), rot: v => dd(new Date(v).getUTCHours()) + 'h' });
  const minuto = n => ({ nome: 'Minuto', ...passoFixo(n * MIN), rot: v => dd(new Date(v).getUTCMinutes()) });
  const u = nome => ({ nome, ...UNIDADES[nome] });
  const L = trecho > 45 * DIA ? [u('Semana'), u('Mês'), u('Ano')]
    : trecho > 4 * DIA ? [u('Dia'), u('Semana'), u('Mês'), u('Ano')]
    : trecho > 1.5 * DIA ? [hora(6), u('Dia'), u('Mês'), u('Ano')]
    : trecho > 3 * HORA ? [hora(1), u('Dia'), u('Mês'), u('Ano')]
    : [minuto(trecho > HORA ? 15 : trecho > 20 * MIN ? 5 : 1), hora(1), u('Dia'), u('Mês')];
  return L.map(n => { const cels = []; for (let x = n.ini(a); x < b; x = n.prox(x)) cels.push({ ini: x, fim: n.prox(x), t: n.rot(x) }); return { nome: n.nome, cels }; });
}
/* linhas verticais: quanto mais alto o nível que começa ali, mais forte */
function gradeVertical(a, b, min, max) {
  const forca = { 3: [.22, .5, .95], 4: [.16, .34, .6, .95] }, linhas = new Map();
  const folga = b - a, niveis = niveisTempo(Math.max(min, a - folga), Math.min(max, b + folga)), atuais = niveisTempo(a, b);
  atuais.forEach((n, i) => { const todos = niveis.find(x => x.nome === n.nome) || n; todos.cels.forEach(c => { if (c.ini > min && c.ini < max) linhas.set(c.ini, forca[atuais.length][i]); }); });
  return [...linhas].map(([x, op]) => ({ xAxis: x, label: { show: false }, lineStyle: { color: '#4f534d', type: 'solid', width: op > .8 ? 1.3 : 1, opacity: op } }));
}

/* ponta da linha pulsando: o último dado, como leitura em andamento */
const pontaViva = (valor, cor) => ({ id: 'ponta', type: 'effectScatter', silent: true, z: 8, symbolSize: 5, showEffectOn: 'render', clip: false,
  label: { show: true, position: 'right', distance: 16, color: cor, fontSize: 13, fontWeight: 700, textBorderColor: '#fff', textBorderWidth: 4, formatter: p => pct(p.value[1]) },
  rippleEffect: { brushType: 'stroke', color: '#c62828', scale: 8, period: 1.8, number: 3 }, itemStyle: { color: VERDE, opacity: 1, borderColor: VERDE, borderWidth: 1 }, data: [valor] });

/* cor do rótulo pela relação com a meta: até 50% dela vermelho; abaixo de 90% laranja; daí para cima, o verde da linha */
export const corMeta = (v, ref) => v <= ref * .5 + 1e-9 ? '#c62828' : v < ref * .9 - 1e-9 ? '#e8710a' : VERDE;

/* vis: séries ligadas na legenda; janela: trecho visível; detalhe: { dia: pontos de 30 em 30 min } quando o zoom está perto (senão null) */
export function evolucaoOpc(d, vis, janela, detalhe) {
  const L = d.itens, tend = tendencia(L), dias = d.dias || [], todos = d.diasTodos || [], fino = !!detalhe;
  const pontoDia = x => ({ value: [instanteDia(x.dia), x.w], dia: x.dia, q: x.q, label: { color: corMeta(x.w, d.ref) } });
  const comLacunas = lista => lista.flatMap((x, i) => i && instanteDia(x.dia) - instanteDia(lista[i - 1].dia) > 3.5 * DIA ? [{ value: [instanteDia(x.dia) - DIA / 2, null] }, pontoDia(x)] : [pontoDia(x)]);
  const finos = fino ? Object.keys(detalhe).sort().filter(k => detalhe[k].length) : [];
  const medidos = finos.flatMap(k => detalhe[k].map(p => ({ value: [instanteDia(k, p.m), p.w], dia: k, m: p.m, q: p.q, label: { color: corMeta(p.w, d.ref) } })));
  const pontos = medidos.flatMap((p, i) => i && p.value[0] - medidos[i - 1].value[0] > 60 * 60000 ? [{ value: [p.value[0] - 60000, null] }, p] : [p]);   // sem registro: a linha cheia quebra
const max = 1;   // eixo Y sempre de 0 a 100%
  const series = [{ id: 'grade', type: 'line', symbol: 'none', silent: true, z: 0, data: [[janela.min, null]], markLine: { silent: true, symbol: 'none', animation: false, data: gradeVertical(janela.a, janela.b, janela.min, janela.max) } }];
  if (!fino) {
    if (vis.todos && todos.length > 1) series.push({ id: 'todos', type: 'line', showSymbol: false, z: 2, lineStyle: { color: '#aab1a8', width: 1.2 }, itemStyle: { color: '#aab1a8' }, data: comLacunas(todos).map(p => ({ ...p, todos: true })) });
    if (vis.dia) series.push(
      { id: 'dia-lig', type: 'line', showSymbol: false, silent: true, z: 2.5, lineStyle: { color: VERDE, width: 1.2, type: [2, 3], opacity: .8 }, data: dias.map(x => [instanteDia(x.dia), x.w]) },
      { id: 'dia', type: 'line', symbol: 'circle', z: 3, showSymbol: true, symbolSize: v => janela.b - janela.a <= 100 * DIA ? 4 : v[1] != null && v[1] >= d.ref - 1e-9 ? 5 : 0, lineStyle: { color: VERDE, width: 1.5 }, itemStyle: { color: VERDE }, labelLayout: { hideOverlap: true },
        label: { show: true, position: 'top', fontSize: 10, color: '#1f231f', textBorderColor: '#fff', textBorderWidth: 3, formatter: p => p.value[1] == null || p.value[0] === instanteDia(dias[dias.length - 1].dia) || (janela.b - janela.a > 300 * DIA && p.value[1] < d.ref - 1e-9) ? '' : num(p.value[1] * 100, 0) + '%' }, data: comLacunas(dias) });
    if (tend && vis.tend) {
      const jan4 = Date.UTC(+d.anoRef, 0, 4), seg1 = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DIA;
      const ponto = i => [seg1 + (i * 7 + 3) * DIA, Math.min(max, Math.max(0, tend.a0 + tend.b * i))];
      const rotuloTend = { show: true, position: 'top', align: 'right', distance: 6, color: COR_TEND, fontSize: 11, fontWeight: 700, backgroundColor: '#fff', borderColor: COR_TEND, borderWidth: 1, borderRadius: 4, padding: [3, 6], formatter: (tend.b >= 0 ? '▲ +' : '▼ ') + num(tend.b * 100, 2) + ' p.p./sem' };
      series.push({ id: 'tend', type: 'line', symbol: 'circle', symbolSize: 0, silent: true, z: 4, lineStyle: { color: COR_TEND, width: 2, type: [10, 5] }, data: [ponto(tend.i0), { value: ponto(tend.i1), symbolSize: 1, label: rotuloTend }] });
    }
  } else if (pontos.length) {
    series.push({ id: 'min-lig', type: 'line', showSymbol: false, silent: true, z: 2.5, lineStyle: { color: VERDE, width: 1.2, type: [2, 3], opacity: .8 }, data: medidos.map(p => p.value) });
    series.push({ id: 'min', type: 'line', symbol: 'circle', symbolSize: 6, showSymbol: true, z: 3, lineStyle: { color: VERDE, width: 2 }, itemStyle: { color: VERDE }, areaStyle: { color: VERDE, opacity: .07 },
      labelLayout: { hideOverlap: true }, label: { show: true, position: 'top', fontSize: 11, color: '#1f231f', textBorderColor: '#fff', textBorderWidth: 3, formatter: p => p.value[1] == null || p.data === medidos[medidos.length - 1] || p.value[0] === medidos[medidos.length - 1].value[0] ? '' : num(p.value[1] * 100, 0) + '%' }, data: pontos });
  }
  const fim = fino ? pontos[pontos.length - 1] : vis.dia && dias.length ? pontoDia(dias[dias.length - 1]) : null;
  /* a ponta só aparece se o último dado está no trecho visível; colada na borda direita, o valor sobe para cima do ponto */
  const folgaPonta = fim ? (janela.b - fim.value[0]) / (janela.b - janela.a) : -1;
  if (fim && fim.value[0] >= janela.a && folgaPonta >= .008) {
    const ponta = pontaViva(fim.value, corMeta(fim.value[1], d.ref));
    if (folgaPonta < .065) ponta.label = { ...ponta.label, position: 'top', distance: 14 };
    series.push(ponta);
  }

  const zoom = { filterMode: 'none', minValueSpan: 10 * 60000, startValue: janela.a, endValue: janela.b };
  const option = {
    useUTC: true,
    grid: { left: 48, right: 8, top: 34, bottom: 4, show: true, borderColor: EIXO, borderWidth: 1.2 },
    dataZoom: [{ type: 'inside', ...zoom }, { type: 'slider', ...zoom, height: 10, top: 4, brushSelect: false, moveHandleSize: 0, left: 48, right: 8, showDetail: false, showDataShadow: false, borderColor: '#d9dcd6', fillerColor: 'rgba(39,99,66,.16)' }],
    /* rótulos e grade do eixo X são os níveis (Ano, Mês, Semana, Dia, Hora, Minuto), desenhados à parte */
    xAxis: { type: 'time', min: janela.min, max: janela.max, minInterval: 60000, axisLine: { lineStyle: { color: EIXO, width: 1.2 } }, axisTick: { show: false }, splitLine: { show: false }, axisLabel: { show: false } },
    yAxis: { type: 'value', min: 0, max, interval: .1,
      axisLabel: { color: v => corMeta(+v, d.ref), fontSize: 11, fontWeight: 700, formatter: v => num(v * 100, 0) + '%' }, axisLine: { show: true, lineStyle: { color: EIXO, width: 1.2 } }, splitLine: { lineStyle: { color: ['#dfe2dc', '#eff1ed'] } } },
    tooltip: { trigger: 'item', confine: true, formatter: p => { const x = p.data || {};
      if (!x.dia) return '';
      return (x.todos ? 'Sem filtro · ' : '') + quando(instanteDia(x.dia)) + (x.m == null ? '' : ' ' + dd(Math.floor(x.m / 60)) + ':' + dd(x.m % 60)) + ': Hora Específica ' + pct(x.value[1]) + ' · ' + num(x.q, x.q % 1 ? 1 : 0) + ' coletas'; } },
    series
  };
  return { option, tend };
}
