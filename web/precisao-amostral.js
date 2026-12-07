/* RN-GPO-001 · Indicador de Precisão Amostral (v1.0)
   Módulo único usado pelo painel (web/index.html) e pelo app de campo (web/campo/index.html).
   Mede a precisão estatística NOMINAL das proporções nas 12 situações Solomon. Não é acurácia nem produtividade. */
(function (G) {
  'use strict';
  const PARAMS = Object.freeze({ confiancaPct: 95, z: 1.96, proporcao: 0.5, erroAlvoPP: 2, metaAcuraciaPct: 98 });
  const SITUACOES = Object.freeze(['01','02','03','04','05','06','07','08','09','10','11','12']);
  const NOTA = 'Margem de erro nominal sob hipótese de observações aleatórias e independentes. Não mede acurácia das classificações nem garante representatividade.';
  const FAIXAS = [[1,'Excelente','#166534'], [2,'Satisfatória','#65A30D'], [3,'Moderada','#CA8A04'], [5,'Insuficiente','#EA580C'], [Infinity,'Crítica','#DC2626']];
  const SEM_DADOS = ['Sem dados', '#9CA3AF'];

  const inteiro = x => Number.isSafeInteger(x) && x >= 0;
  /* a folga de 1e-9 evita que o arredondamento binário transforme 2.401 em 2.402 */
  const amostraMinima = (alvoPP = PARAMS.erroAlvoPP, z = PARAMS.z) => Math.ceil(z * z * 0.25 / Math.pow(alvoPP / 100, 2) - 1e-9);
  const classificar = e => e === null ? SEM_DADOS : (f => [f[1], f[2]])(FAIXAS.find(f => e <= f[0] + 1e-12));

  function calcularPrecisaoAmostral(n, corretas = 0, auditadas = 0, opcoes = {}) {
    if (![n, corretas, auditadas].every(inteiro) || corretas > auditadas || auditadas > n) throw new Error('Contagens inválidas');
    const deff = opcoes.deff == null ? null : +opcoes.deff;   // só informar com estimativa de efeito de desenho validada
    if (deff !== null && !(deff > 0 && isFinite(deff))) throw new Error('DEFF inválido');
    const nEf = deff === null ? n : n / deff;
    const nMin = amostraMinima();
    const erro = nEf > 0 ? PARAMS.z * 50 / Math.sqrt(nEf) : null;
    const [status, cor] = classificar(erro);
    return { n, nEfetivo: nEf, deff, confiancaNominal: PARAMS.confiancaPct, margemErroPP: erro, amostraMinima: nMin,
      suficienciaPct: Math.min(100, 100 * nEf / nMin), status, cor,
      acuraciaAuditadaPct: auditadas > 0 ? 100 * corretas / auditadas : null, representatividade: 'Não validada' };
  }

  /* intervalo de confiança de Wilson, em percentual */
  function wilson(p, n, z = PARAMS.z) {
    if (!(n > 0) || !(p >= 0 && p <= 1)) return null;
    const d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
    return [Math.max(0, (c - h) * 100), Math.min(100, (c + h) * 100)];
  }

  /* exclui registros cancelados e repetidos (mesma chave) antes de contar */
  function validos(lista, chave = x => x.id) {
    const vistos = new Set();
    return (lista || []).filter(x => { if (!x || x.cancelado || x.excluido) return false; const k = chave(x); if (k == null) return true; if (vistos.has(k)) return false; vistos.add(k); return true; });
  }

  /* porCodigo: { '01': quantidade, ... } já filtrado. Só as 12 situações contam; "não classificado" fica fora.
     As contagens são somadas antes do cálculo (nunca média de percentuais). Equivalentes fracionários do app: n arredondado para baixo. */
  function analisar(porCodigo, opcoes = {}) {
    const q = c => Math.max(0, +(porCodigo || {})[c] || 0);
    const total = SITUACOES.reduce((t, c) => t + q(c), 0);
    const fora = Object.keys(porCodigo || {}).filter(c => !SITUACOES.includes(c)).reduce((t, c) => t + q(c), 0);
    const n = Math.floor(total + 1e-6);
    const res = calcularPrecisaoAmostral(n, opcoes.corretas || 0, opcoes.auditadas || 0, opcoes);
    const linhas = SITUACOES.map(cod => {
      const p = n > 0 ? q(cod) / total : null;
      return { cod, k: q(cod), p, erroPP: p === null ? null : PARAMS.z * Math.sqrt(p * (1 - p) / res.nEfetivo) * 100, wilson: p === null ? null : wilson(p, res.nEfetivo) };
    });
    return Object.assign(res, { total, foraDoCalculo: fora, linhas });
  }

  const num = (v, c = 2) => v.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
  const int = v => Math.round(v).toLocaleString('pt-BR');
  const txtMargem = r => r.margemErroPP === null ? 'Sem dados' : '± ' + num(r.margemErroPP) + ' p.p.';
  const txtISA = r => (r.suficienciaPct >= 100 ? '100' : num(Math.floor(r.suficienciaPct * 100) / 100)) + '%';
  const txtAcuracia = r => r.acuraciaAuditadaPct === null ? 'Não auditada' : num(r.acuraciaAuditadaPct) + '%';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]));

  /* posição na régua: cinco faixas de mesma largura, da pior (esquerda) para a melhor (direita) */
  function posicao(e) {
    const t = e <= 1 ? 4 + (1 - e) : e <= 2 ? 3 + (2 - e) : e <= 3 ? 2 + (3 - e) : e <= 5 ? 1 + (5 - e) / 2 : Math.max(0, 1 - (e - 5) / 20);
    return Math.min(98.8, Math.max(1.2, t * 20));
  }
  /* o que falta, em coletas, para a meta ou para a faixa seguinte */
  function proximoPasso(r) {
    const falta = alvo => Math.ceil(amostraMinima(alvo) * (r.deff || 1)) - r.n;
    const meta = PARAMS.erroAlvoPP;
    if (!r.n) return 'Registre ' + int(r.amostraMinima) + ' coletas para atingir a meta de ± ' + meta + ' p.p.';
    if (falta(meta) > 0) return 'Faltam ' + int(falta(meta)) + ' coletas para a meta de ± ' + meta + ' p.p.';
    if (r.status !== 'Excelente' && falta(1) > 0) return 'Meta atingida. Faltam ' + int(falta(1)) + ' coletas para Excelente (± 1 p.p.).';
    return 'Meta de ± ' + meta + ' p.p. atingida.';
  }
  function regua(r) {
    const faixas = [['Crítica','#DC2626','> 5'], ['Insuficiente','#EA580C','3 a 5'], ['Moderada','#CA8A04','2 a 3'], ['Satisfatória','#65A30D','1 a 2'], ['Excelente','#166534','até 1']];
    return `<div class="pa-regua" role="img" aria-label="Faixas de margem em pontos percentuais. Situação atual: ${r.status}.">
      <div class="pa-fx">${faixas.map(f => `<span style="--c:${f[1]}"${f[0] === r.status ? ' class="at"' : ''} title="${f[0]}: ${f[2]} p.p."><i></i><small>${f[2]}</small></span>`).join('')}</div>
      ${r.margemErroPP === null ? '' : `<b class="pa-pino" style="left:${posicao(r.margemErroPP)}%"></b>`}</div>`;
  }
  function situacoes(r, nomes) {
    const com = r.linhas.filter(l => l.k > 0), sem = r.linhas.filter(l => !(l.k > 0));
    if (!com.length) return '';
    const teto = Math.max(...com.map(l => l.wilson[1])), x = v => (100 * v / teto).toFixed(2) + '%';
    return `<ul>${com.map(l => `<li><span class="pa-nm"><b>${l.cod}</b> ${esc(nomes[l.cod] || '')}</span>
      <span class="pa-ic" aria-hidden="true"><i style="width:${x(l.p * 100)}"></i><u style="left:${x(l.wilson[0])};width:${x(l.wilson[1] - l.wilson[0])}"></u></span>
      <span class="pa-v"><b>${num(l.p * 100)}%</b>${l.p > 0 && l.p < 1 ? ' ± ' + num(l.erroPP) : ''}</span><small>${l.k.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} coletas, intervalo de Wilson de ${num(l.wilson[0])}% a ${num(l.wilson[1])}%</small></li>`).join('')}</ul>
      <p class="pa-nota">Barra: proporção observada. Traço escuro: intervalo de Wilson.${sem.length ? ` Sem registro: ${sem.map(l => l.cod).join(', ')}. Isso não prova que seja zero: cada uma pode chegar a ${num(sem[0].wilson[1])}%.` : ''}</p>`;
  }
  const botao = (k, texto) => `<button type="button" class="pa-btn" data-pa="${k}" aria-expanded="${!!aberto[k]}">${texto}</button>`;

  /* card do indicador. o: { nomes: {cod: nome}, origem: texto, aviso: texto longo, curto: aviso em uma linha, acoes: html } */
  function card(r, o = {}) {
    const tem = r.linhas.some(l => l.k > 0) && !o.painel;   // no painel, a precisão por situação já está na tabela de distribuição
    return `<section class="pa${o.painel ? ' pa-p' : ''}" style="--pa-cor:${r.cor}" aria-label="Precisão Amostral">
  <h3><button type="button" class="pa-cab" aria-expanded="${!recolhido}"><span class="pa-tit">Precisão Amostral</span><span class="pa-res"><b>${txtMargem(r)}</b>${r.margemErroPP === null ? '' : `<span class="pa-st"><i></i>${r.status}</span>`}</span><span class="pa-acao"><span class="a">Recolher</span><span class="f">Expandir</span></span></button></h3>
  <div class="pa-tudo"${recolhido ? ' hidden' : ''}>
  <div class="pa-corpo">
    <div class="pa-main" title="${NOTA}"><div class="pa-val"><b${r.margemErroPP === null ? ' class="vazio"' : ''}>${txtMargem(r)}</b>${r.margemErroPP === null ? '' : `<span class="pa-st"><i></i>${r.status}</span>`}</div>
      <small>Margem de erro global, confiança nominal de ${r.confiancaNominal}%</small></div>
    <div class="pa-meio">${regua(r)}<p class="pa-passo">${proximoPasso(r)}</p></div>
    <div class="pa-isa"><div class="pa-l"><span>Suficiência amostral</span><b>${txtISA(r)}</b></div>
      <div class="pa-bar" role="progressbar" aria-label="Suficiência amostral" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(r.suficienciaPct)}"><i style="width:${r.suficienciaPct}%"></i></div>
      <small>${int(r.n)} coletas válidas de ${int(r.amostraMinima)} (mínimo)</small></div>
  </div>
  ${o.curto ? `<p class="pa-av">${esc(o.curto)}</p>` : ''}
  <div class="pa-base"><dl class="pa-aud"><div><dt>Acurácia auditada</dt><dd>${txtAcuracia(r)}</dd></div><div><dt>Representatividade</dt><dd>${r.representatividade}</dd></div></dl>
  <div class="pa-pe">${tem ? botao('sit', 'Por situação') : ''}${botao('nota', 'Como ler')}${o.painel ? '' : o.acoes || ''}</div></div>
  ${tem ? `<div class="pa-d" data-de="sit"${aberto.sit ? '' : ' hidden'}>${situacoes(r, o.nomes || {})}</div>` : ''}
  <div class="pa-d" data-de="nota"${aberto.nota ? '' : ' hidden'}><p class="pa-nota">${NOTA}</p>${o.origem ? `<p class="pa-nota">${esc(o.origem)}</p>` : ''}${o.aviso ? `<p class="pa-nota">${esc(o.aviso)}</p>` : ''}<p class="pa-nota">A suficiência mede só a quantidade de coletas em relação à meta. O total de coletas válidas é arredondado para baixo.</p>${o.painel && o.acoes ? `<p class="pa-nota pa-exp">${o.acoes}</p>` : ''}</div>
  </div>
</section>`;
  }

  /* linhas para exportação (CSV com ; e vírgula decimal) */
  function csv(r, o = {}) {
    const nomes = o.nomes || {}, n2 = v => v === null ? '' : v.toFixed(2).replace('.', ',');
    const cel = v => { let s = String(v == null ? '' : v); if (/^[=+@\t\r]/.test(s) || /^-(?!\d)/.test(s)) s = "'" + s; return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const L = [['Indicador', 'Precisão Amostral (RN-GPO-001)'], ['Filtros', o.filtros || 'nenhum'], ['Origem das coletas', o.origem || ''], ['Observação', o.aviso || ''],
      ['Coletas válidas (n)', r.n], ['Amostra mínima', r.amostraMinima], ['Confiança nominal (%)', r.confiancaNominal], ['Margem de erro global (p.p.)', r.margemErroPP === null ? 'Sem dados' : n2(r.margemErroPP)],
      ['Status', r.status], ['Suficiência amostral (%)', n2(Math.floor(r.suficienciaPct * 100) / 100)], ['Acurácia auditada (%)', r.acuraciaAuditadaPct === null ? 'Não auditada' : n2(r.acuraciaAuditadaPct)],
      ['Representatividade', r.representatividade], ['Nota', NOTA], [],
      ['Situação', 'Nome', 'Observações', 'Proporção (%)', 'Margem nominal (p.p.)', 'Wilson inferior (%)', 'Wilson superior (%)']];
    r.linhas.forEach(l => L.push([l.cod, nomes[l.cod] || '', n2(l.k), l.p === null ? '' : n2(l.p * 100), n2(l.erroPP), l.wilson ? n2(l.wilson[0]) : '', l.wilson ? n2(l.wilson[1]) : '']));
    return '﻿' + L.map(x => x.map(cel).join(';')).join('\r\n');
  }

  const aberto = {}, CHAVE = 'gpo_precisao_recolhida';
  let recolhido = false;
  try { recolhido = G.localStorage.getItem(CHAVE) === '1'; } catch (e) { /* sem armazenamento: começa aberto */ }
  if (G.document) {
    /* recolhe ou expande o card inteiro; a escolha fica guardada no aparelho */
    G.document.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('.pa-cab'); if (!b) return;
      const d = b.closest('.pa').querySelector('.pa-tudo');
      recolhido = !d.hidden; d.hidden = recolhido; b.setAttribute('aria-expanded', String(!recolhido));
      try { G.localStorage.setItem(CHAVE, recolhido ? '1' : '0'); } catch (x) { /* só não guarda */ }
    });
    /* abre e fecha os detalhes; o estado vale mesmo quando a tela é redesenhada */
    G.document.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('.pa-btn[data-pa]'); if (!b) return;
      const k = b.dataset.pa, d = b.closest('.pa').querySelector('.pa-d[data-de="' + k + '"]');
      aberto[k] = d.hidden; d.hidden = !aberto[k]; b.setAttribute('aria-expanded', String(aberto[k]));
    });
    const st = G.document.createElement('style');
    st.textContent = `.pa{flex:none;background:#fff;color:#1f231f;border:1px solid #d9dcd6;border-radius:8px;margin-bottom:12px;overflow:hidden;container-type:inline-size;text-align:left}
.pa small{display:block;font-size:12px;line-height:17px;color:#4f534d}.pa h3{margin:0;font-size:inherit;line-height:inherit}
.pa-cab{display:flex;align-items:center;flex-wrap:wrap;gap:4px 14px;width:100%;min-height:46px;padding:6px 14px;background:none;border:0;color:#1f231f;font:inherit;text-align:left;cursor:pointer}.pa-cab:hover{background:#f6f7f5}.pa-cab:focus-visible{outline:3px solid #faac3d;outline-offset:-3px}
.pa-tit{font-size:14px;font-weight:700;color:#183e2a}.pa-res{display:inline-flex;align-items:center;gap:8px;font-size:16px;font-variant-numeric:tabular-nums}.pa-cab[aria-expanded=true] .pa-res{display:none}
.pa-acao{display:inline-flex;align-items:center;gap:8px;margin-left:auto;font-size:13px;font-weight:700;color:#1f5036}.pa-acao::after{content:'';width:6px;height:6px;margin-top:3px;border:solid currentColor;border-width:0 2px 2px 0;transform:rotate(-135deg)}.pa-acao .f,.pa-cab[aria-expanded=false] .pa-acao .a{display:none}.pa-cab[aria-expanded=false] .pa-acao .f{display:inline}.pa-cab[aria-expanded=false] .pa-acao::after{margin-top:-3px;transform:rotate(45deg)}
.pa-tudo{border-top:1px solid #e8eae6}.pa-tudo[hidden]{display:none}
@media(max-width:380px){.pa-acao{font-size:0}}
.pa-corpo{display:grid;grid-template-columns:1fr;gap:12px;padding:12px 14px}
.pa-val{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.pa-val>b{font-size:30px;line-height:38px;font-variant-numeric:tabular-nums;white-space:nowrap}.pa-val>b.vazio{font-size:22px;color:#4f534d}
.pa-st{display:inline-flex;align-items:center;gap:6px;padding:2px 10px;border:1.5px solid var(--pa-cor);border-radius:999px;font-size:13px;font-weight:700;line-height:18px}.pa-st i{width:9px;height:9px;border-radius:50%;background:var(--pa-cor)}
.pa-regua{position:relative;padding-top:9px}.pa-fx{display:grid;grid-template-columns:repeat(5,1fr);gap:2px}.pa-fx span{min-width:0;text-align:center}.pa-fx i{display:block;height:10px;background:var(--c);opacity:.28}.pa-fx span:first-child i{border-radius:5px 0 0 5px}.pa-fx span:last-child i{border-radius:0 5px 5px 0}.pa-fx .at i{opacity:1}.pa-fx small{margin-top:3px;font-size:11px;white-space:nowrap}.pa-fx .at small{font-weight:700;color:#1f231f}
.pa-pino{position:absolute;top:0;width:0;height:0;margin-left:-6px;border:6px solid transparent;border-top:8px solid #1f231f;border-bottom:0}
.pa-passo{margin:6px 0 0;font-size:13px;line-height:18px;font-weight:700;color:#1f5036}
.pa-l{display:flex;justify-content:space-between;gap:8px;font-size:13px;line-height:18px}.pa-l b{font-variant-numeric:tabular-nums}
.pa-bar{height:10px;margin:5px 0;background:#e8eae6;border-radius:5px;overflow:hidden}.pa-bar i{display:block;height:100%;background:#276342}
.pa-base{display:flex;flex-direction:column;border-top:1px solid #e8eae6}.pa-aud{display:flex;flex-wrap:wrap;gap:2px 22px;margin:0;padding:8px 14px;background:#f6f7f5;font-size:13px;line-height:19px}.pa-aud>div{display:flex;gap:6px}.pa-aud dt{color:#4f534d}.pa-aud dd{margin:0;font-weight:700}
.pa-av{margin:0;padding:7px 14px;background:#fff7ea;border-top:1px solid #feebcb;font-size:12px;line-height:17px;color:#6b3f0d}
.pa-pe{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 14px}.pa-pe>.btn{margin:0 0 0 auto;min-height:44px}
.pa-btn{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 14px;background:#fff;border:1px solid #bcc0b9;border-radius:6px;color:#1f5036;font:inherit;font-size:13px;font-weight:700;cursor:pointer}
.pa-btn::after{content:'';width:6px;height:6px;margin-top:-3px;border:solid currentColor;border-width:0 2px 2px 0;transform:rotate(45deg)}.pa-btn[aria-expanded=true]{background:#eef6f1;border-color:#276342}.pa-btn[aria-expanded=true]::after{margin-top:3px;transform:rotate(-135deg)}.pa-btn:focus-visible{outline:3px solid #faac3d;outline-offset:1px}
.pa-d{padding:4px 14px 10px;border-top:1px solid #e8eae6}.pa-d[hidden]{display:none}.pa-nota{margin:6px 0 0;font-size:12px;line-height:17px;color:#4f534d}
.pa-d ul{margin:0;padding:0;list-style:none}.pa-d li{display:grid;grid-template-columns:1fr auto;gap:3px 12px;align-items:center;padding:7px 0;border-bottom:1px solid #e8eae6;font-size:13px;line-height:18px}.pa-nm{min-width:0}.pa-v{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.pa-d li small{order:1}.pa-ic{order:1;position:relative;grid-column:1/-1;height:10px;background:#eef0ec;border-radius:2px;overflow:hidden}.pa-ic i{position:absolute;inset:0 auto 0 0;background:#a8cdb8}.pa-ic u{position:absolute;top:3px;height:4px;min-width:3px;background:#112c1e}.pa-d li small{grid-column:1/-1}
@container (min-width:640px){.pa-d li{grid-template-columns:minmax(190px,1.1fr) minmax(120px,1fr) 110px}.pa-ic{order:0;grid-column:auto}.pa-d li small{margin-top:-2px}}
@container (min-width:760px){.pa-base{flex-direction:row;align-items:center;justify-content:space-between;background:#f6f7f5}.pa-pe>.btn{margin:0}.pa-corpo{grid-template-columns:minmax(270px,1fr) minmax(270px,1.2fr) minmax(170px,.75fr);align-items:center;gap:20px;padding:12px 16px}.pa-isa{border-left:1px solid #d9dcd6;padding-left:20px}}
@container (min-width:760px){.pa-p .pa-isa{padding-left:24px}}
.pa-p{margin-bottom:0;border-color:#d3d8d0;border-radius:6px}
.pa-p .pa-cab{min-height:36px;padding:4px 14px;background:#f1f5f1}.pa-p .pa-cab:hover{background:#e8efe9}.pa-p .pa-cab:focus-visible{outline:2px solid #276342;outline-offset:-2px}
.pa-p .pa-tit{font-size:13px;letter-spacing:.01em}.pa-p .pa-acao{font-size:12px;font-weight:600}
.pa-p .pa-tudo{border-top:1px solid #d3d8d0}
.pa-p .pa-corpo{padding:14px 18px}
.pa-p .pa-val>b{font-size:28px;line-height:34px;letter-spacing:-.01em}.pa-p .pa-main small{margin-top:2px;font-size:11.5px;color:#5a5f58}
.pa-p .pa-st{padding:1px 9px;font-size:12px}
.pa-p .pa-regua{padding-top:10px}.pa-p .pa-fx{gap:3px}.pa-p .pa-fx i{height:8px;opacity:.3}.pa-p .pa-fx .at i{opacity:1}.pa-p .pa-fx small{font-size:10.5px;color:#6b7069}
.pa-p .pa-passo{margin-top:5px;font-size:12px;font-weight:600}
.pa-p .pa-l{font-size:12px;color:#4f534d}.pa-p .pa-l b{font-size:14px;color:#1f231f}.pa-p .pa-bar{height:8px;margin:6px 0 4px}.pa-p .pa-isa small{font-size:11.5px;color:#5a5f58}
.pa-p .pa-base{background:#fafbf9}.pa-p .pa-aud{padding:6px 18px;background:none;font-size:12px;line-height:18px;gap:2px 18px}.pa-p .pa-aud dt{color:#6b7069}.pa-p .pa-aud dd{font-weight:600;color:#4f534d}
.pa-p .pa-pe{gap:6px;padding:6px 18px}.pa-p .pa-btn,.pa-p .pa-pe>.btn{min-height:28px;padding:0 11px;font-size:12px;border-radius:4px}.pa-p .pa-pe>.btn{margin:0 0 0 4px}
.pa-p .pa-btn{border-color:#d3d8d0;font-weight:600}
@container (max-width:759px){.pa-p .pa-pe>.btn{margin:0 0 0 auto}}
`;
    G.document.head.appendChild(st);
  }

  G.PrecisaoAmostral = { PARAMS, SITUACOES, NOTA, amostraMinima, classificar, calcularPrecisaoAmostral, wilson, validos, analisar, card, csv, txtMargem, txtISA, txtAcuracia };
})(typeof window !== 'undefined' ? window : globalThis);
