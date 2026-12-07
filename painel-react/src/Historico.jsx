/* Histórico de observações: mesmos modelos e design system do painel (classes de web/index.html),
   montados em React; evolução e roscas desenhadas com Apache ECharts. */
import { useEffect, useMemo, useRef, useState } from 'react';
import Chart from './Chart.jsx';
import { alturaDistribuicao, distribuicaoOpc, evolucaoHist, nomeSituacao, roscaItem } from './opcoesHist.js';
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
function Ranking({ d, itens }) {
  if (!itens.length) return <div className="empty">Sem dados para este filtro.</div>;
  const mx = 1, Q = quartisRanking(itens, d.ref);   // eixo fixo em 0–100%
  return <>
    <div className="rk-leg"><span className="rk-refk" />Referência {num(d.ref * 100, 0)}%<span className="rk-qh">Coletas</span></div>
    <div className="rk">{itens.map((i, n) => <div className={'rk-r' + (Q ? ' c-q' : '')} key={i.nome}><span className="rk-p">{n + 1}</span>{Q && <span className="rk-qt" title={QUARTIS[Q.qs[n]].join(' · ')}><b className={'q' + (Q.qs[n] + 1)}>{QUARTIS[Q.qs[n]][0]}</b></span>}<span className="rk-n" title={i.nome}>{i.nome}</span>
      <div className="rk-c"><div className="rk-t"><i style={{ width: i.wt / mx * 100 + '%', background: i.cor }} /><span className="rk-v" style={{ left: `calc(${i.wt / mx * 100}% + 6px)` }}>{pct(i.wt)}</span><b className="rk-ref" style={{ left: d.ref / mx * 100 + '%' }} /></div></div><span className="rk-q" title="Quantidade de coletas">{num(i.base, 0)}</span></div>)}</div>
    {Q && <p className="rk-nota"><span className="rk-qs"><strong>Quartis</strong>{QUARTIS.map((x, k) => <span key={x[0]} title={x[1] + ' · ' + x[2]}><b className={'q' + (k + 1)}>{x[0]}</b>{x[2].toLowerCase()}</span>)}</span>
      {Q.m1 - Q.atual > 0.0005 ? <>Se as demais igualassem a média do Q1 ({pct(Q.m1)}), o total iria de {pct(Q.atual)} para {pct(Q.depois)}.</> : null}</p>}
  </>;
}

function Rosca({ d, item, pos }) {
  const option = useMemo(() => roscaItem(d, item), [d, item]);
  return <div className="dn" title={`${item.nome} · Horas Prod. ${pct(item.wt)} · Util ${pct(item.util)}`}>
    <Chart option={option} height={132} label={`${item.nome}: Horas Produtivas ${pct(item.wt)}`} />
    <span className="dn-n">{item.nome}</span>{pos > 0 && <b className="dn-p" title={`Posição ${pos} no ranking`}>{pos}</b>}
  </div>;
}
function Roscas({ d, itens, todos }) {
  if (!todos.length) return <div className="empty">Sem dados para este filtro.</div>;
  return <div className="donuts">{todos.map((i, n) => <Rosca key={i.nome} d={d} item={i} pos={n < itens.length ? n + 1 : 0} />)}</div>;
}

/* níveis Mês e Ano do eixo X, em células abaixo do gráfico */
/* nível Dia: sete marcas por semana (segunda a domingo); a marca fica verde quando o dia tem observações e o número é o da segunda-feira */
function diasDaSemana(ano, sem) {
  const j4 = Date.UTC(+ano, 0, 4), dow = new Date(j4).getUTCDay() || 7, seg = j4 - (dow - 1) * 864e5 + (+sem - 1) * 7 * 864e5;
  return Array.from({ length: 7 }, (_, i) => new Date(seg + i * 864e5));
}
function NivelDia({ itens, ano, dias }) {
  const com = new Set((dias || []).map(x => x.dia));
  return <div className="hr-nivel hr-dia"><span>Dia</span><div>{itens.map((it, i) => { const ds = diasDaSemana(ano, i + 1);
    return <i key={i} title={'Semana ' + it.lab + ': segunda ' + ds[0].toISOString().slice(8, 10) + '/' + ds[0].toISOString().slice(5, 7)}>
      <em>{ds[0].getUTCDate()}</em><u>{ds.map((x, k) => <s key={k} className={com.has(x.toISOString().slice(0, 10)) ? 'on' : ''} />)}</u></i>; })}</div></div>;
}
function Niveis({ itens, nomes, ano, dias }) {
  const niveis = (itens[0]?.g || []).map((_, lv) => {
    const L = [];
    itens.forEach(it => { const k = it.g.slice(lv).join('|'), u = L[L.length - 1]; if (u && u.k === k) u.n++; else L.push({ k, t: it.g[lv], n: 1 }); });
    return L;
  });
  return <div className="hr-niveis">{ano ? <NivelDia itens={itens} ano={ano} dias={dias} /> : null}
    <div className="hr-nivel"><span>{nomes[0]}</span><div>{itens.map((it, i) => <i key={i} style={{ flex: 1 }} title={it.t}>{it.lab}</i>)}</div></div>{niveis.map((L, lv) => <div className="hr-nivel" key={lv}><span>{nomes[lv + 1]}</span><div>{L.map(c => <i key={c.k} style={{ flex: c.n }}>{c.t}</i>)}</div></div>)}</div>;
}
function Bt({ k, cls, vis, setVis, children }) {
  return <button type="button" className="lc-b" aria-pressed={vis[k]} title={vis[k] ? 'Ocultar série' : 'Exibir série'} onClick={() => setVis(v => ({ ...v, [k]: !v[k] }))}><i className={cls} />{children}</button>;
}
/* resumo dos dias com dados: o que a linha diária mostra a olho, em números (só indicadores que o gráfico não traz) */
function ResumoDias({ d }) {
  const r = useMemo(() => {
    const L = (d.dias || []).filter(x => x.w != null);
    if (L.length < 3) return null;
    const med = L.reduce((a, x) => a + x.w, 0) / L.length, dp = Math.sqrt(L.reduce((a, x) => a + (x.w - med) ** 2, 0) / (L.length - 1));
    const max = L.reduce((a, x) => x.w > a.w ? x : a), min = L.reduce((a, x) => x.w < a.w ? x : a);
    return { n: L.length, acima: L.filter(x => x.w >= d.ref - 1e-9).length, max, min, dp, cv: med ? dp / med : null };
  }, [d]);
  if (!r) return null;
  const dt = x => x.dia.slice(8, 10) + '/' + x.dia.slice(5, 7) + '/' + x.dia.slice(0, 4);
  const C = ({ l, v, c, t }) => <div title={t}><span>{l}</span><b>{v}</b><small>{c}</small></div>;
  return <div className="hr-res" role="group" aria-label="Resumo dos dias com dados">
    <C l={'Dias na referência (≥ ' + num(d.ref * 100, 0) + '%)'} v={pct(r.acima / r.n)} c={r.acima + ' de ' + r.n + ' dias com dados'} t="Dias cuja Horas Produtivas ficou igual ou acima da referência" />
    <C l="Melhor dia" v={pct(r.max.w)} c={dt(r.max) + ' · ' + num(r.max.q, 0) + ' coletas'} t="Dia com maior Horas Produtivas; poucas coletas no dia deixam o valor instável" />
    <C l="Pior dia" v={pct(r.min.w)} c={dt(r.min) + ' · ' + num(r.min.q, 0) + ' coletas'} t="Dia com menor Horas Produtivas; poucas coletas no dia deixam o valor instável" />
    <C l="Variação entre dias" v={'± ' + num(r.dp * 100, 1) + ' p.p.'} c={r.cv == null ? 'desvio-padrão' : 'desvio-padrão · CV ' + pct(r.cv)} t="Desvio-padrão dos valores diários; CV = desvio ÷ média dos dias" />
  </div>;
}
function Evolucao({ d }) {
  const [vis, setVis] = useState({ dia: true, mes: true, tend: true, todos: true });
  const { option, tend } = useMemo(() => evolucaoHist(d, vis), [d, vis]);
  if (!d.itens.length) return <div className="empty">Sem dados para este filtro.</div>;
  const filtrado = d.diasTodos && d.diasTodos.length > 1, temMes = d.itens.some(i => i.mv != null);
  return <div className="lchart">
    <div className="lc-leg" role="group" aria-label="Séries do gráfico">
      <Bt vis={vis} setVis={setVis} k="dia" cls="lg-w">{d.dias.length > 1 ? (filtrado ? 'Diário (filtro)' : 'Diário') : 'Semanal'}</Bt>
      {filtrado && <Bt vis={vis} setVis={setVis} k="todos" cls="lg-f">Diário sem filtro</Bt>}
      {temMes && <Bt vis={vis} setVis={setVis} k="mes" cls="lg-m">Média do mês</Bt>}
      {tend && <Bt vis={vis} setVis={setVis} k="tend" cls="lg-t">Tendência ({tend.b >= 0 ? '+' : ''}{num(tend.b * 100, 2)} p.p./semana · R² {num(tend.r2, 2)})</Bt>}</div>
    <Chart option={option} height={226} label="Evolução das Horas Produtivas" />
    <Niveis itens={d.itens} nomes={['Semana', 'Mês', 'Ano']} ano={d.anoRef} dias={d.dias} />
    <ResumoDias d={d} />
  </div>;
}

/* uma dimensão (área, disciplina): ranking e composição lado a lado, juntos; com um único item a dimensão vira uma linha */
function Dimensao({ d, nome, r }) {
  const titulo = nome.charAt(0).toUpperCase() + nome.slice(1);
  if (r.roscas.length === 1 && r.ranking.length === 1) {
    const i = r.ranking[0];
    return <p className="dim-un"><b>{titulo} única:</b> {i.nome} · Horas Produtivas {pct(i.wt)} · {num(i.base, 0)} coletas</p>;
  }
  return <div className="ch-g ch-rd">
    <div><h3 className="sub">Ranking por {nome} (Horas Produtivas)</h3><div className="card"><Ranking d={d} itens={r.ranking} /></div></div>
    <div><h3 className="sub">Composição do tempo por {nome}</h3><div className="card"><Legenda d={d} /><Roscas d={d} itens={r.ranking} todos={r.roscas} /></div></div>
  </div>;
}

export default function Historico({ d }) {
  const k = d.kpi, dev = k.wt - d.ref;
  const bloco = (titulo, primeiro) => <h3 className="sub" style={primeiro ? undefined : { marginTop: 'var(--space-3)' }}>{titulo}</h3>;
  return <>
    <div className="grid k faixa">
      <Kpi tipo="key" l="Horas Produtivas" v={pct(k.wt)} c={<>Meta {num(d.ref * 100, 0)}% · <span className={dev >= 0 ? 'ok' : 'bad'}>{dev >= 0 ? '+' : ''}{num(dev * 100)} p.p.</span></>} />
      <Kpi l="Utilização (01+02)" v={pct(k.util)} c="Trabalhando + planejando" />
      <Kpi tipo="S" l="Suplementar (03–10)" v={pct(k.sup)} c={num(k.s, 0) + ' coletas'} />
      <Kpi tipo="N" l="Não produtivo (11–12)" v={pct(k.np)} c={num(k.n, 0) + ' coletas'} />
      <Kpi l="Coletas" v={num(k.base, 0)} c={<span title={k.origem}>{k.periodo}</span>} />
    </div>
    <Capitulo n="1" titulo="Para onde vai o tempo">
      <h3 className="sub">Distribuição por situação (método Solomon)</h3><div className="card"><Distribuicao d={d} /></div>
      {d.abaixoKpi ? <div style={{ marginTop: 'var(--space-3)' }} dangerouslySetInnerHTML={{ __html: d.abaixoKpi }} /> : null}
    </Capitulo>
    <Capitulo n="2" titulo="Como evoluiu">
      <h3 className="sub">Horas Produtivas por dia e tendência</h3><div className="card"><Evolucao d={d} /></div>
    </Capitulo>
    <Capitulo n="3" titulo="Onde está o resultado">
      <Dimensao d={d} nome="área" r={d.areas} />
      <Dimensao d={d} nome="disciplina" r={d.disciplinas} />
    </Capitulo>
  </>;
}
