/* Mapa da planta em Apache ECharts: o desenho e as subáreas formam um mapa SVG; contornos das áreas e nomes são séries sobre ele.
   Conversa com o painel pelas mesmas mensagens do mapa antigo (ready, pick, view ⇄ paint, picked, groups, watchView, fit). */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import * as echarts from 'echarts/core';
import { CustomChart } from 'echarts/charts';
import { GeoComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { assinar, estado } from './mapaStore.js';
echarts.use([CustomChart, GeoComponent, CanvasRenderer]);

const VERDE = '#3f9468', FAMILIA = '"Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif';
let carga = null;
const carregar = () => carga || (carga = fetch('mapa-dados/amp.json?v=2').then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(prepara).catch(e => { carga = null; throw e; }));

/* ponto no contorno da subárea: encontro da horizontal que passa pelo centro do polígono com a borda direita */
function ancora(f) {
  const P = f.p; let A = 0, cx = 0, cy = 0;
  for (let i = 0; i < P.length; i++) { const [x0, y0] = P[i], [x1, y1] = P[(i + 1) % P.length], k = x0 * y1 - x1 * y0; A += k; cx += (x0 + x1) * k; cy += (y0 + y1) * k; }
  const c = Math.abs(A) > 1e-6 ? [cx / (3 * A), cy / (3 * A)] : f.pt;
  const xr = direita(P, c[1]);
  return xr > -Infinity ? [xr, c[1]] : c;
}
function direita(P, y) {
  let xr = -Infinity;
  for (let i = 0; i < P.length; i++) { const [x0, y0] = P[i], [x1, y1] = P[(i + 1) % P.length];
    if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) xr = Math.max(xr, x0 + (y - y0) * (x1 - x0) / (y1 - y0)); }
  return xr;
}
/* ponto do contorno da área à direita, na altura do meio do maior trecho: ali o nome fica preso */
function pontoRotulo(aneis) {
  let maior = null, ar = -1;
  aneis.forEach(r => { const x = r.map(p => p[0]), y = r.map(p => p[1]), a = (Math.max(...x) - Math.min(...x)) * (Math.max(...y) - Math.min(...y)); if (a > ar) { ar = a; maior = r; } });
  const ys = maior.map(p => p[1]), ym = (Math.min(...ys) + Math.max(...ys)) / 2;
  return { xy: [direita(maior, ym), ym], ar };
}

function prepara(d) {
  const subs = d.feats.map(f => `<polygon name="f${f.id}" points="${f.p.map(p => p.join(',')).join(' ')}" fill="#ffffff"/>`).join('');
  echarts.registerMap('amp', { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${d.w} ${d.h}">${d.fundo}${subs}</svg>` });
  d.cat = Object.fromEntries(d.cats.map(c => [c.id, c]));
  d.sec = Object.fromEntries(d.secs.map(s => [s.id, s]));
  d.porId = Object.fromEntries(d.feats.map(f => { f.ax = ancora(f); return [f.id, f]; }));
  return d;
}

/* recorte inicial: a caixa HOME ocupa o quadro; o restante do desenho continua visível em volta */
function enquadra(d, c) {
  const W = c.getWidth(), H = c.getHeight(), h = d.home, k = Math.min(W / h.w, H / h.h);
  return { left: W / 2 - (h.x + h.w / 2) * k, top: H / 2 - (h.y + h.h / 2) * k, width: d.w * k, height: d.h * k };
}

/* cor do preenchimento de uma área (setor) ou subárea: é a mesma usada no contorno, um pouco mais opaca */
function corFundo(d, sid, f) {
  const g = estado.groups, i = sid ? (g?.secs || []).indexOf(sid) : -1, p = f && estado.paint[f.id];
  if (p && p.fill.toLowerCase() !== '#ffffff') return p.fill;   // subárea com cor própria
  return (i >= 0 && g.fills?.[i]) || d.sec[sid]?.col || d.cat[f.c].col;
}
const rgba = (cor, a) => { const n = parseInt(cor.slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };

function opcao(d, c, v) {
  const { paint, picked, groups } = estado, temPintura = Object.keys(paint).length > 0, sel = new Set(picked);
  const regioes = d.feats.map(f => {
    const p = paint[f.id], cor = p ? p.fill : temPintura ? '#bcc0b9' : d.cat[f.c].col;
    let op = sel.has(f.id) ? 1 : p ? (p.op ?? .8) : temPintura ? .18 : .22, borda = '#ffffff';
    if (!v.cont && !sel.has(f.id)) { op = 0; borda = 'rgba(255,255,255,0)'; }   // contornos só ao passar o mouse
    const area = rgba(cor, op);
    return { name: 'f' + f.id, itemStyle: { areaColor: area, color: area, borderColor: borda, borderWidth: 1 },
      emphasis: { itemStyle: { areaColor: rgba(cor, Math.max(.5, op)), color: rgba(cor, Math.max(.5, op)), borderColor: '#ffffff', borderWidth: 1 }, label: { show: false } } };
  });
  const porSetor = {};
  (groups?.groups || []).forEach((ids, i) => { const sid = groups.secs?.[i]; if (sid && d.sectors[sid]) porSetor[sid] = { fill: groups.fills?.[i], destaque: groups.destaque }; });
  const aneis = Object.keys(d.sectors).flatMap(sid => d.sectors[sid].map(r => ({ sid, r })))
    .filter(a => v.setores || porSetor[a.sid]?.fill || porSetor[a.sid]?.destaque);
  /* vetores das subáreas por cima do preenchimento das áreas (com o botão de contornos desligado, só os selecionados) */
  const vetores = d.feats.filter(f => v.cont || sel.has(f.id));
  return {
    animation: false,
    textStyle: { fontFamily: FAMILIA },
    geo: { map: 'amp', roam: true, scaleLimit: { min: .4, max: 20 }, selectedMode: false, regions: regioes, ...enquadra(d, c),
      },
    series: [
      { id: 'contornos', type: 'custom', coordinateSystem: 'geo', geoIndex: 0, silent: true, z: 3, data: aneis.map((_, i) => i),
        renderItem: (params, api) => {
          const a = aneis[params.dataIndex]; if (!a) return null;
          const s = porSetor[a.sid] || {}, points = a.r.map(p => api.coord(p));
          return { type: 'group', children: [
            /* o preenchimento existe sempre (invisível sem cor): o ECharts reaproveita os elementos pela posição */
            { type: 'polygon', shape: { points }, style: { fill: s.fill || '#ffffff', opacity: s.fill ? .8 : 0, stroke: 'none' } },
            /* traço recortado pelo próprio polígono: fica só do lado de dentro e não invade a área vizinha */
            { type: 'polygon', shape: { points }, style: { fill: 'none', stroke: s.fill || d.sec[a.sid].col, lineWidth: s.destaque ? 5.6 : 2.8, opacity: 1, lineJoin: 'round' }, clipPath: { type: 'polygon', shape: { points } } }
          ] };
        } },
      serieDestaque(d, null),
      { id: 'vetores', type: 'custom', coordinateSystem: 'geo', geoIndex: 0, silent: true, z: 4, data: vetores.map((_, i) => i),
        renderItem: (params, api) => {
          const f = vetores[params.dataIndex]; if (!f) return null;
          const p = paint[f.id], marcado = sel.has(f.id);
          return { type: 'polygon', shape: { points: f.p.map(x => api.coord(x)) },
            style: { fill: p ? rgba(p.fill, p.op ?? .8) : 'rgba(255,255,255,.4)', stroke: corFundo(d, f.s, f), lineWidth: marcado ? 2.6 : 1.4, lineJoin: 'round' } };
        } }
    ]
  };
}

const FONTE_AREA = '800 10px ' + FAMILIA, FONTE_SUB = '8px ' + FAMILIA;
const medida = document.createElement('canvas').getContext('2d');
const largura = (t, f) => { medida.font = f; return medida.measureText(t).width; };

/* posiciona os nomes em pixels, sem sobreposição: áreas primeiro (deslocam na vertical), depois as subáreas que couberem */
function arruma(d, c, v) {
  const W = c.getWidth(), H = c.getHeight(), usados = [], itens = [], sel = new Set(estado.picked), g = estado.groups;
  const bate = b => usados.some(u => b[0] < u[2] && b[2] > u[0] && b[1] < u[3] && b[3] > u[1]);
  const px = pt => c.convertToPixel({ geoIndex: 0 }, pt);
  if (v.areas) {
    const L = [];
    (g?.groups || []).forEach((ids, i) => {
      const sid = g.secs?.[i], nome = g.names?.[i]; if (!nome) return;
      if (sid && d.sectors[sid]) L.push({ nome, sid, ...pontoRotulo(d.sectors[sid]) });
      else { const f = ids.map(id => d.porId[id]).filter(Boolean).sort((a, b) => b.ar - a.ar)[0]; if (f) L.push({ nome, ids, xy: [Math.max(...f.p.map(p => p[0])), f.pt[1]], ar: f.ar }); }
    });
    L.sort((a, b) => b.ar - a.ar).forEach(r => {
      const q = px(r.xy); if (!q) return;
      const tw = largura(r.nome, FONTE_AREA) + r.nome.length * .2, w = r.nome.length * 7.4;
      const dy = [0, 18, -18, 36, -36].find(dy => { const x = q[0] + w + 18 > W - 4 ? q[0] - w - 18 : q[0], y = q[1] + dy; return !bate([x, y - 8, x + w + 18, y + 8]); }) || 0;
      const y = q[1] + dy, flip = q[0] + 28 + w > W - 4, b = flip ? [q[0] - 28 - w, y - 8, q[0] - 2, y + 8] : [q[0] + 2, y - 8, q[0] + 28 + w, y + 8];
      if (b[2] < 0 || b[3] < 0 || b[0] > W || b[1] > H || bate(b)) return;
      usados.push(b); itens.push({ tipo: 'area', nome: r.nome, xy: r.xy, dy, w: tw, flip, caixa: b, sid: r.sid, ids: r.ids });
    });
  }
  if (v.nomes) d.feats.slice().sort((a, b) => sel.has(b.id) - sel.has(a.id) || b.ar - a.ar).forEach(f => {
    const q = px(f.ax); if (!q) return;
    const b = [q[0] - 3, q[1] - 5.5, q[0] + 9 + f.n.length * 4.48 + 6, q[1] + 5.5];
    if (b[2] < 0 || b[3] < 0 || b[0] > W || b[1] > H || bate(b)) return;
    usados.push(b); itens.push({ tipo: 'sub', nome: f.n, xy: f.ax, fraco: sel.size > 0 && !sel.has(f.id), caixa: b, id: f.id });
  });
  return itens;
}
function serieRotulos(itens) {
  return { id: 'rotulos', type: 'custom', coordinateSystem: 'geo', geoIndex: 0, silent: true, z: 6, data: itens.map(i => i.xy),
    renderItem: (params, api) => {
      const it = itens[params.dataIndex]; if (!it) return null;
      const [x, y] = api.coord(it.xy);
      if (it.tipo === 'sub') { const opacity = it.fraco ? .22 : 1;
        return { type: 'group', children: [
          { type: 'line', shape: { x1: x, y1: y, x2: x + 8, y2: y }, style: { stroke: '#000', lineWidth: .8, opacity } },
          { type: 'circle', shape: { cx: x, cy: y, r: 2.6 }, style: { fill: '#000', stroke: '#fff', lineWidth: 1, opacity } },
          { type: 'text', style: { x: x + 10, y, text: it.nome, font: FONTE_SUB, fill: '#000', align: 'left', verticalAlign: 'middle', opacity } }
        ] }; }
      const s = it.flip ? -1 : 1, ly = y + it.dy, cor = estado.groups?.verde ? VERDE : '#14212e', tx = x + 19 * s, bx = (it.flip ? tx - it.w : tx) - 4;
      return { type: 'group', children: [
        { type: 'polyline', shape: { points: [[x, y], [x + 7 * s, ly], [x + 15 * s, ly]] }, style: { stroke: cor, lineWidth: 1, fill: 'none', opacity: 1 } },
        { type: 'circle', shape: { cx: x, cy: y, r: 2.6 }, style: { fill: cor, stroke: '#fff', lineWidth: 1, opacity: 1 } },
        { type: 'rect', shape: { x: bx, y: ly - 8.5, width: it.w + 8, height: 17, r: 2 }, style: { fill: '#fff', stroke: VERDE, lineWidth: 1.2, opacity: 1 } },
        { type: 'text', style: { x: bx + 4, y: ly + .5, text: it.nome, font: FONTE_AREA, fill: estado.groups?.verde ? VERDE : '#000', align: 'left', verticalAlign: 'middle', opacity: 1 } }
      ] };
    } };
}
const rotula = (d, c, v) => { c.rotulos = arruma(d, c, v); c.setOption({ series: [serieRotulos(c.rotulos)] }); };

/* ----- o que está sob o ponteiro: rótulo, subárea (com folga para as pequenas) ou área ----- */
const FOLGA = 6;   // pixels
function dentro(P, x, y) {
  let in_ = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) in_ = !in_; }
  return in_;
}
function distancia(P, x, y) {
  let m = Infinity;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [ax, ay] = P[j], [bx, by] = P[i], dx = bx - ax, dy = by - ay;
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))); m = Math.min(m, Math.hypot(x - ax - u * dx, y - ay - u * dy)); }
  return m;
}
const alvoSub = f => ({ chave: 'f' + f.id, ids: [f.id], subs: [f], titulo: f.n });
function alvoArea(d, sid, ids) {
  const subs = sid ? d.feats.filter(f => f.s === sid) : ids.map(id => d.porId[id]).filter(Boolean);
  const g = estado.groups, i = (g?.secs || []).indexOf(sid);
  return { chave: 'a' + (sid || ids.join()), ids: subs.map(f => f.id), sid, subs: sid ? [] : subs, titulo: g?.names?.[i] || d.sec[sid]?.n || subs[0]?.n || 'Área' };
}
function alvoEm(d, c, x, y) {
  const r = (c.rotulos || []).find(it => it.caixa && x >= it.caixa[0] && x <= it.caixa[2] && y >= it.caixa[1] && y <= it.caixa[3]);
  if (r) return r.tipo === 'sub' ? alvoSub(d.porId[r.id]) : alvoArea(d, r.sid, r.ids);
  const px = P => P.map(p => c.convertToPixel({ geoIndex: 0 }, p));
  const sobre = d.feats.map(f => ({ f, P: px(f.p) }));
  const dentroDe = sobre.filter(o => dentro(o.P, x, y)).sort((a, b) => a.f.ar - b.f.ar)[0];   // a menor vence quando há sobreposição
  if (dentroDe) return alvoSub(dentroDe.f);
  const perto = sobre.map(o => ({ f: o.f, m: distancia(o.P, x, y) })).filter(o => o.m <= FOLGA).sort((a, b) => a.m - b.m)[0];
  if (perto) return alvoSub(perto.f);
  const sid = Object.keys(d.sectors).reverse().find(s => d.sectors[s].some(anel => dentro(px(anel), x, y)));   // o desenhado por cima vence
  return sid ? alvoArea(d, sid) : null;
}
function serieDestaque(d, alvo) {
  const aneis = alvo ? (alvo.sid ? d.sectors[alvo.sid] : alvo.subs.map(f => f.p)) : [];
  const cor = !alvo ? '#000000' : alvo.sid ? corFundo(d, alvo.sid) : corFundo(d, alvo.subs[0].s, alvo.subs[0]);
  return { id: 'destaque', type: 'custom', coordinateSystem: 'geo', geoIndex: 0, silent: true, z: 5, data: aneis.map((_, i) => i),
    renderItem: (params, api) => { const a = aneis[params.dataIndex]; if (!a) return null;
      return { type: 'polygon', shape: { points: a.map(p => api.coord(p)) }, style: { fill: rgba(cor, .28), stroke: cor, lineWidth: 3.2, lineJoin: 'round' } }; } };
}
function desenha(d, c, v) { c.setOption(opcao(d, c, v), { replaceMerge: ['series'] }); rotula(d, c, v); }

/* botões ÁREA, SUB, SET e contornos: a escolha fica guardada no aparelho */
const CHAVES = { areas: 'amp_lblA', nomes: 'amp_lbl', setores: 'amp_sec', cont: 'amp_areas' };
const lePref = () => Object.fromEntries(Object.entries(CHAVES).map(([k, c]) => { try { return [k, localStorage.getItem(c) !== '0']; } catch { return [k, true]; } }));

export default function Mapa({ acoes }) {
  const el = useRef(null), chart = useRef(null), dados = useRef(null), ac = useRef(acoes), ver = useRef(null), mexeu = useRef(false), vigia = useRef(false), ajuste = useRef(estado.fit);
  ac.current = acoes;
  const [dica, setDica] = useState(null);
  const [pronto, setPronto] = useState(false), [erro, setErro] = useState(''), [v, setV] = useState(lePref);
  ver.current = v;
  const versao = useRef(0);
  const msg = useSyncExternalStore(f => assinar(() => { versao.current++; f(); }), () => versao.current);

  const relata = () => {   // janela visível → filtro
    const c = chart.current, d = dados.current; if (!estado.watch || !c || !c.getWidth()) return;
    const a = c.convertFromPixel({ geoIndex: 0 }, [0, 0]), b = c.convertFromPixel({ geoIndex: 0 }, [c.getWidth(), c.getHeight()]);
    ac.current.view(d.feats.filter(f => f.pt[0] >= a[0] && f.pt[0] <= b[0] && f.pt[1] >= a[1] && f.pt[1] <= b[1]).map(f => f.id));
  };
  const inteiro = () => { const c = chart.current; if (!c) return; mexeu.current = false; c.clear(); desenha(dados.current, c, ver.current); relata(); };

  useEffect(() => {
    let vivo = true, relogio = 0, ro = null, inicio = null;
    carregar().then(d => {
      if (!vivo) return;
      dados.current = d;
      const c = echarts.init(el.current); chart.current = c; el.current.grafico = c;
      const longe = e => inicio && Math.hypot(e.offsetX - inicio[0], e.offsetY - inicio[1]) > 4;   // arrastar não é clicar
      c.getZr().on('mousedown', e => { inicio = [e.offsetX, e.offsetY]; });
      let sob = null;
      const aponta = (alvo, e) => {
        if ((alvo?.chave || '') !== (sob?.chave || '')) { sob = alvo; c.setOption({ series: [serieDestaque(d, alvo)] }); }
        if (alvo) c.getZr().setCursorStyle('pointer');
        setDica(alvo ? { x: e.offsetX, y: e.offsetY, titulo: alvo.titulo, info: alvo.sid ? '' : estado.tips[alvo.ids[0]] || d.cat[alvo.subs[0].c].n } : null);
      };
      c.getZr().on('mousemove', e => aponta(inicio && e.event.buttons ? null : alvoEm(d, c, e.offsetX, e.offsetY), e));
      c.getZr().on('globalout', () => aponta(null));
      c.getZr().on('click', e => { if (longe(e)) return; const alvo = alvoEm(d, c, e.offsetX, e.offsetY); ac.current.pick(alvo ? alvo.ids : null); });
      c.on('georoam', () => { mexeu.current = true; clearTimeout(relogio); relogio = setTimeout(() => { rotula(d, c, ver.current); relata(); }, 120); });
      desenha(d, c, ver.current);
      ro = new ResizeObserver(() => { if (el.current?.clientWidth && el.current.clientHeight) { c.resize(); desenha(d, c, ver.current); } }); ro.observe(el.current);
      setPronto(true);
      ac.current.ready({ home: d.home, feats: d.feats.map(f => ({ id: f.id, n: f.n, c: f.c, s: f.s })), cats: d.cats, secs: d.secs });
    }).catch(e => { if (!vivo) return; setErro('Não foi possível carregar o mapa (' + e.message + ').'); ac.current.falha(); });
    return () => { vivo = false; clearTimeout(relogio); ro?.disconnect(); chart.current?.dispose(); };
  }, []);

  useEffect(() => {
    if (!pronto) return;
    if (ajuste.current !== estado.fit) { ajuste.current = estado.fit; inteiro(); }
    else desenha(dados.current, chart.current, v);
    if (vigia.current !== estado.watch) { vigia.current = estado.watch; relata(); }
  }, [pronto, msg, v]);

  const zoom = k => { const c = chart.current; if (!c) return; c.dispatchAction({ type: 'geoRoam', geoIndex: 0, zoom: k, originX: c.getWidth() / 2, originY: c.getHeight() / 2 }); mexeu.current = true; rotula(dados.current, c, v); relata(); };
  const alterna = k => { const n = { ...v, [k]: !v[k] }; try { localStorage.setItem(CHAVES[k], n[k] ? '1' : '0'); } catch { /* sem armazenamento */ } setV(n); };
  const chave = (k, texto, titulo) => <button type="button" title={titulo} aria-label={titulo} aria-pressed={v[k]} onClick={() => alterna(k)}>{texto}</button>;
  const acao = (texto, titulo, f) => <button type="button" title={titulo} aria-label={titulo} onClick={f}>{texto}</button>;
  const icone = d => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d={d} /></svg>;
  return <div className="mp">
    <div className="mp-g" ref={el} role="img" aria-label="Mapa geral da planta" />
    {dica && <div className="mp-dica" role="status" style={{ left: dica.x, top: dica.y }}><b>{dica.titulo}</b>{dica.info && <span>{dica.info}</span>}<small>Clique para filtrar</small></div>}
    {!pronto && <div className="mp-aviso">{erro || 'Carregando o mapa…'}</div>}
    <svg className="mp-rosa" viewBox="0 0 100 108" aria-hidden="true"><g fill="none" stroke="#6b6b6b" strokeWidth=".9"><circle cx="50" cy="54" r="31" /><circle cx="50" cy="54" r="29" /><circle cx="50" cy="54" r="22" /></g><polygon points="50,20 54.5,49.5 84,54 54.5,58.5 50,88 45.5,58.5 16,54 45.5,49.5" fill="#4a4a4a" /><polygon transform="rotate(45 50 54)" points="50,31 53,51 73,54 53,57 50,77 47,57 27,54 47,51" fill="#9a9a9a" /><g><text x="50" y="12">N</text><text x="50" y="106">S</text><text x="8" y="57.5">W</text><text x="92" y="57.5">E</text></g></svg>
    <div className="mp-tb">
      <div>{acao('+', 'Ampliar', () => zoom(1 / .6))}{acao('−', 'Reduzir', () => zoom(.6))}{acao(icone('M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'), 'Ver mapa inteiro', () => { ac.current.pick(null); inteiro(); })}</div>
      <div>{chave('areas', 'ÁREA', 'Ligar / desligar a legenda das áreas')}{chave('nomes', 'SUB', 'Ligar / desligar a legenda das subáreas')}{chave('setores', 'SET', 'Mostrar / ocultar o contorno das áreas')}{chave('cont', icone('M4 7l5-3 6 3 5-3v13l-5 3-6-3-5 3z'), 'Contornos das subáreas: todos / só ao passar o mouse')}</div>
    </div>
  </div>;
}
