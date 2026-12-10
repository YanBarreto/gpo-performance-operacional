/* Histórico de observações: mesmos modelos e design system do painel (classes de web/index.html),
   montados em React; evolução e roscas desenhadas com Apache ECharts. */
import { useEffect, useMemo, useRef, useState } from 'react';
import Chart from './Chart.jsx';
import { alturaDistribuicao, distribuicaoOpc, corMeta, evolucaoOpc, instanteDia, niveisTempo, nomeSituacao, roscaItem } from './opcoesHist.js';
import { pct, num } from './opcoes.js';

function Capitulo({ n, titulo, children }) {
  return <section className="ch"><div className="ch-h"><span className="ch-n">{n}</span><div><h3>{titulo}</h3></div></div>{children}</section>;
}
function Legenda({ d }) {
  return <div className="legend">{['P', 'S', 'N', 'X'].map(g => <span key={g}><b style={{ background: d.cores[g] }} />{d.grupos[g]}</span>)}</div>;
}
function Kpi({ tipo = '', l, v, c }) {
  return <div className={'kpi ' + tipo}><div className="l">{l}</div><div className="v">{v}</div><div className="c">{c}</div></div>;
}

/* distribuição por situação: barras em ECharts, na ordem do método e coloridas por grupo */
function Distribuicao({ d }) {
  const caixa = useRef(null), [larg, setLarg] = useState(900), [todas, setTodas] = useState(false);
  useEffect(() => {
    const ro = new ResizeObserver(e => setLarg(e[0].contentRect.width));
    ro.observe(caixa.current); return () => ro.disconnect();
  }, []);
  const zeradas = d.dist.filter(r => !r.v).length;
  const vis = useMemo(() => todas || zeradas === d.dist.length ? d : { ...d, dist: d.dist.filter(r => r.v) }, [d, todas, zeradas]);
  const estreito = larg < 840, medio = larg >= 560 && larg < 840;
  const option = useMemo(() => distribuicaoOpc(vis, estreito, medio), [vis, estreito, medio]);
  const totais = ['P', 'S', 'N', 'X'].map(g => ({ g, p: d.dist.filter(r => r.g === g).reduce((a, r) => a + r.p, 0) })).filter(t => t.g !== 'X' || t.p > 0);
  return <div ref={caixa}>
    <div className="legend">{totais.map(t => <span key={t.g}><b style={{ background: d.cores[t.g] }} />{d.grupos[t.g]} <strong>{pct(t.p)}</strong></span>)}</div>
    <Chart option={option} height={alturaDistribuicao(vis)} label={'Distribuição por situação: ' + vis.dist.map(r => r.cod + ' ' + nomeSituacao(r) + ' ' + pct(r.p)).join('; ')} />
    {zeradas > 0 && zeradas < d.dist.length && <button type="button" className="btn s" aria-pressed={todas} onClick={() => setTodas(!todas)} style={{ marginTop: 8 }}>{todas ? 'Ocultar situações sem registro' : 'Mostrar situações sem registro (' + zeradas + ')'}</button>}
  </div>;
}

/* quartis pela posição no ranking (Q1 = 25% melhores), como no benchmarking Solomon; o potencial é o ganho no total se as demais igualassem a média do Q1 */
const QUARTIS = [['Q1', '25% melhores', 'Referência de performance'], ['Q2', '25% seguintes', 'Desempenho competitivo'], ['Q3', '25% seguintes', 'Oportunidade de melhoria'], ['Q4', '25% inferiores', 'Prioridade de intervenção']];
function quartisRanking(itens, ref) {
  const n = itens.length;
  if (n < 4) return null;
  const qs = itens.map((_, k) => Math.min(3, Math.floor(k * 4 / n)));
  const q1 = itens.filter((_, k) => qs[k] === 0), b1 = q1.reduce((a, i) => a + i.base, 0), m1 = b1 ? q1.reduce((a, i) => a + i.wt * i.base, 0) / b1 : null;
  const tot = itens.reduce((a, i) => a + i.base, 0), atual = tot ? itens.reduce((a, i) => a + i.wt * i.base, 0) / tot : null;
  if (m1 == null || atual == null) return null;
  const ganho = itens.reduce((a, i, k) => a + (qs[k] ? Math.max(0, m1 - i.wt) * i.base : 0), 0) / tot;
  return { qs, m1, atual, depois: atual + ganho };
}
function Ranking({ d, itens, nome }) {
  if (!itens.length) return <div className="empty">Sem dados para este filtro.</div>;
  const mx = 1, Q = quartisRanking(itens, d.ref);   // eixo fixo em 0–100%
  return <>
    <div className="rk-leg"><span className="rk-refk" />Referência {num(d.ref * 100, 0)}%<span className="rk-qh">Coletas</span></div>
    <div className="rk">{itens.map((i, n) => <div className={'rk-r' + (Q ? ' c-q' : '')} key={i.nome}><span className="rk-p">{n + 1}</span>{Q && <span className="rk-qt" title={QUARTIS[Q.qs[n]].join(' · ')}><b className={'q' + (Q.qs[n] + 1)}>{QUARTIS[Q.qs[n]][0]}</b></span>}<span className="rk-n" title={i.nome}>{i.nome}</span>
      <div className="rk-c"><div className="rk-t"><i style={{ width: i.wt / mx * 100 + '%', background: i.cor }} /><span className="rk-v" style={{ left: `calc(${i.wt / mx * 100}% + 6px)` }}>{pct(i.wt)}</span><b className="rk-ref" style={{ left: d.ref / mx * 100 + '%' }} /></div></div><span className="rk-q" title="Quantidade de coletas">{num(i.base, 0)}</span></div>)}</div>
    {Q && <p className="rk-nota"><span className="rk-qs"><strong title="Quartis pela posição no ranking: cada faixa reúne 25% dos itens">Quartis</strong>{QUARTIS.map((x, k) => <span key={x[0]} title={x[1] + ' · ' + x[2]}><b className={'q' + (k + 1)}>{x[0]}</b>{x[2].toLowerCase()}</span>)}</span>
      {Q.m1 - Q.atual > 0.0005 ? <>Se {nome === 'área' ? 'as áreas fora do Q1 chegassem' : 'os itens fora do Q1 chegassem'} à média do Q1 ({pct(Q.m1)}), a Hora Específica total subiria de {pct(Q.atual)} para {pct(Q.depois)}.</> : null}</p>}
  </>;
}

function Rosca({ d, item, pos }) {
  const option = useMemo(() => roscaItem(d, item), [d, item]);
  return <div className="dn" title={`${item.nome} · Horas Prod. ${pct(item.wt)} · Util ${pct(item.util)}`}>
    <Chart option={option} height={132} label={`${item.nome}: Hora Específica ${pct(item.wt)}`} />
    <span className="dn-n">{item.nome}</span>{pos > 0 && <b className="dn-p" title={`Posição ${pos} no ranking`}>{pos}</b>}
  </div>;
}
function Roscas({ d, itens, todos }) {
  if (!todos.length) return <div className="empty">Sem dados para este filtro.</div>;
  return <div className="donuts">{todos.map((i, n) => <Rosca key={i.nome} d={d} item={i} pos={n < itens.length ? n + 1 : 0} />)}</div>;
}

/* resumo dos dias com dados: o que a linha diária mostra a olho, em números (só indicadores que o gráfico não traz) */
function ResumoDias({ d }) {
  const r = useMemo(() => {
    const L = (d.dias || []).filter(x => x.w != null);
    if (L.length < 3) return null;
    const med = L.reduce((a, x) => a + x.w, 0) / L.length, dp = Math.sqrt(L.reduce((a, x) => a + (x.w - med) ** 2, 0) / (L.length - 1));
    /* mediana dos 25% melhores e dos 25% piores dias (mesmo critério de quartis dos rankings) */
    const ord = L.map(x => x.w).sort((a, b) => a - b), q = Math.max(1, Math.round(ord.length / 4));
    const mediana = v => v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
    const faixa = v => ({ med: mediana(v), de: v[0], ate: v[v.length - 1], dias: v.length });
    return { n: L.length, acima: L.filter(x => x.w >= d.ref - 1e-9).length, melhores: faixa(ord.slice(-q)), piores: faixa(ord.slice(0, q)), dp, cv: med ? dp / med : null };
  }, [d]);
  if (!r) return null;
  /* mesmos cartões dos indicadores do topo da página (faixa, com o principal em destaque) */
  const C = ({ tipo = '', l, v, c, t }) => <div className={'kpi ' + tipo} title={t}><div className="l">{l}</div><div className="v">{v}</div><div className="c">{c}</div></div>;
  return <div className="grid k faixa hr-res" role="group" aria-label="Resumo dos dias com dados">
    <C tipo="key" l={'Dias na referência (≥ ' + num(d.ref * 100, 0) + '%)'} v={pct(r.acima / r.n)} c={r.acima + ' de ' + r.n + ' dias com dados'} t="Dias cuja Hora Específica ficou igual ou acima da referência" />
    <C l="Mediana dos melhores dias" v={pct(r.melhores.med)} c={r.melhores.dias + ' dias (25% melhores) · ' + pct(r.melhores.de) + ' a ' + pct(r.melhores.ate)} t="Valor do meio da Hora Específica entre os 25% melhores dias: metade deles fica acima e metade abaixo" />
    <C tipo="N" l="Mediana dos piores dias" v={pct(r.piores.med)} c={r.piores.dias + ' dias (25% piores) · ' + pct(r.piores.de) + ' a ' + pct(r.piores.ate)} t="Valor do meio da Hora Específica entre os 25% piores dias: metade deles fica acima e metade abaixo" />
    <C tipo="S" l="Variação entre dias" v={'± ' + num(r.dp * 100, 1) + ' p.p.'} c={r.cv == null ? 'desvio-padrão diário' : 'desvio-padrão diário · ' + pct(r.cv) + ' da média'} t="Desvio-padrão dos valores diários e a sua proporção em relação à média dos dias (coeficiente de variação)" />
  </div>;
}
/* eixo X em níveis, acompanhando o zoom (as margens são as do gráfico: 48 e 8) */
function Niveis({ a, b }) {
  const pos = v => (Math.min(b, Math.max(a, v)) - a) / (b - a) * 100;
  return <div className="hr-niveis">{niveisTempo(a, b).map(n => <div className="hr-nivel" key={n.nome}><span>{n.nome}</span><div>{n.cels.map(c => {
    const e = pos(c.ini), l = pos(c.fim) - e;
    return <i key={c.ini} style={{ left: e + '%', width: l + '%' }} title={n.nome + ' ' + c.t}>{l > (c.t.length > 2 ? 3 : c.t.length > 1 ? 1.2 : .7) ? c.t : ''}</i>;
  })}</div></div>)}</div>;
}
const SERIES = { dia: true, tend: true, todos: true };
const DIA = 86400000, PERTO = 14 * DIA;   // até 14 dias visíveis, o gráfico mostra os registros do dia (hora e minuto)
function Evolucao({ d }) {
  const vis = SERIES;   // todas as séries sempre visíveis
  const dias = d.dias || [], ultimo = dias.length ? dias[dias.length - 1].dia : null;
  const limites = { min: Date.UTC(+d.anoRef, 0, 1), max: Date.UTC(+d.anoRef, 11, 31, 23, 59) };
  const [janela, setJanela] = useState(null), [det, setDet] = useState({}), espera = useRef(null);
  const a = janela ? Math.max(janela.a, limites.min) : limites.min, b = janela ? Math.min(janela.b, limites.max) : limites.max;
  const fino = b - a <= PERTO;
  const visiveis = fino ? dias.map(x => x.dia).filter(k => instanteDia(k, 1440) >= a && instanteDia(k, 0) <= b) : [];
  const chaveDias = visiveis.join();
  useEffect(() => {
    if (!chaveDias) return;
    let vale = true;
    const lista = chaveDias.split(',');
    Promise.all(lista.map(k => d.horasDoDia(k).catch(() => []))).then(r => vale && setDet(Object.fromEntries(lista.map((k, i) => [k, r[i]]))));
    return () => { vale = false; };
  }, [d, chaveDias]);
  useEffect(() => () => clearTimeout(espera.current), []);
  const aoZoom = (x, y) => { clearTimeout(espera.current); espera.current = setTimeout(() => setJanela({ a: x, b: y }), 180); };
  const detalhe = fino ? Object.fromEntries(visiveis.filter(k => det[k]).map(k => [k, det[k]])) : null;
    const { option } = useMemo(() => evolucaoOpc(d, vis, { a, b, ...limites }, detalhe), [d, a, b, JSON.stringify(detalhe)]);
  if (!d.itens.length) return <div className="empty">Sem dados para este filtro.</div>;
  const ir = (x, y) => { clearTimeout(espera.current); setJanela(x == null ? null : { a: x, b: y }); };
  const noFim = n => ir(instanteDia(ultimo, 1440) - n * DIA, instanteDia(ultimo, 1440) + n * DIA * .07);   // folga à direita para o valor da ponta
  const cobre = (x, y) => Math.abs(a - x) < 60000 && Math.abs(b - y) < 60000, fimDia = ultimo ? instanteDia(ultimo, 1440) : 0;
  const atalhos = [['Ano', () => ir(null), cobre(limites.min, limites.max)], ['Mês', () => noFim(31), cobre(Math.max(limites.min, fimDia - 31 * DIA), Math.min(limites.max, fimDia + 31 * DIA * .07))],
    ['Semana', () => noFim(7), cobre(fimDia - 7 * DIA, Math.min(limites.max, fimDia + 7 * DIA * .07))], ['Dia', () => ir(instanteDia(ultimo, 7 * 60), instanteDia(ultimo, 18 * 60)), !!ultimo && cobre(instanteDia(ultimo, 7 * 60), instanteDia(ultimo, 18 * 60))]];
  return <div className="lchart">
    <ResumoDias d={d} />
    <div className="hr-barra">
      {ultimo && <label className="hr-per">Período<select className="hr-sel" value={atalhos.find(x => x[2])?.[0] || ''} onChange={e => atalhos.find(x => x[0] === e.target.value)?.[1]()}>
        {!atalhos.some(x => x[2]) && <option value="" disabled>Zoom livre</option>}{atalhos.map(([n]) => <option key={n} value={n}>{n}</option>)}</select></label>}
    </div>
    <Chart option={option} height={320} onZoom={aoZoom} label="Evolução da Hora Específica, do ano até os minutos" />
    <Niveis a={a} b={b} />
    <p className="hr-dica">{fino ? 'Registros por horário (de 30 em 30 minutos). Aproxime mais para ver o eixo minuto a minuto.' : 'Role o mouse sobre o gráfico, ou arraste a barra acima dele, para aproximar: de perto aparecem os registros por horário e os minutos.'}</p>
  </div>;
}

/* uma dimensão (área, disciplina): ranking e composição lado a lado, juntos; com um único item a dimensão vira uma linha */
function Dimensao({ d, nome, r }) {
  const titulo = nome.charAt(0).toUpperCase() + nome.slice(1);
  return <div className="ch-g ch-rd">
    <div><h3 className="sub">Ranking por {nome} (Hora Específica)</h3><div className="card"><Ranking d={d} itens={r.ranking} nome={nome} /></div></div>
    <div><h3 className="sub">Composição do tempo por {nome}</h3><div className="card"><Legenda d={d} /><Roscas d={d} itens={r.ranking} todos={r.roscas} /></div></div>
  </div>;
}

export default function Historico({ d }) {
  const k = d.kpi, dev = k.wt - d.ref;
  const bloco = (titulo, primeiro) => <h3 className="sub" style={primeiro ? undefined : { marginTop: 'var(--space-3)' }}>{titulo}</h3>;
  return <>
    <div className="grid k faixa">
      <Kpi tipo="key" l="Hora Específica" v={pct(k.wt)} c={<>Referência {num(d.ref * 100, 0)}% · <span className={dev >= 0 ? 'ok' : 'bad'}>{dev >= 0 ? '+' : ''}{num(dev * 100)} p.p.</span></>} />
      <Kpi l="Utilização (01+02)" v={pct(k.util)} c="Trabalhando + planejando" />
      <Kpi tipo="S" l="Hora de Processo (02–10)" v={pct(k.proc)} c={num(k.nProc, 0) + ' coletas'} />
      <Kpi tipo="N" l="Não produtivo (11–12)" v={pct(k.np)} c={num(k.n, 0) + ' coletas'} />
      <Kpi l="Coletas" v={num(k.base, 0)} c={<span title={k.origem}>{k.periodo}</span>} />
    </div>
    <Capitulo n="1" titulo="Para onde vai o tempo">
      <h3 className="sub">Distribuição por situação (método Solomon)</h3><div className="card"><Distribuicao d={d} /></div>
    </Capitulo>
    <Capitulo n="2" titulo="Como evoluiu">
      <h3 className="sub">Hora Específica no tempo: do ano ao minuto</h3><div className="card"><Evolucao d={d} /></div>
    </Capitulo>
    <Capitulo n="3" titulo="Onde está o resultado">
      <Dimensao d={d} nome="área" r={d.areas} />
      <Dimensao d={d} nome="disciplina" r={d.disciplinas} />
    </Capitulo>
  </>;
}
