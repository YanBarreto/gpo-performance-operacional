/* GPO · Hh (homem-hora), líder e produção das etapas de execução. Cálculo único do painel e do app de campo.
   Atividade da execução (em etapa.atividades): { id, atividadeId, nome, unidade, ini, fim, pessoas, qtd }.
   Produtividade = quantidade executada ÷ Hh da atividade (unidade por Hh). Testes: node tests/producao.test.mjs */
(function (raiz) {
  'use strict';
  const UNIDADES = ['m²', 'm³', 'm', 'kg', 't', 'un', 'junta', 'pç'];
  /* Hora de Processo: tudo o que apoia o serviço sem ser produção (situações 02 a 10). Pessoal e ocioso ficam de fora. */
  const PROCESSO = ['02', '03', '04', '05', '06', '07', '08', '09', '10'];

  const toMin = s => { const m = /^(\d{1,2}):(\d{2})/.exec(s || ''); return m ? +m[1] * 60 + +m[2] : null; };
  const dur = (a, b) => { const x = toMin(a), y = toMin(b); if (x == null || y == null) return null; let d = y - x; if (d < 0) d += 1440; return d; };
  const ehExecucao = e => !!e && (e.tipo ? e.tipo === 'execucao' : e.base === '01');
  const horaProcesso = byCod => PROCESSO.reduce((t, c) => t + (byCod[c] || 0), 0);
  const pessoasDe = (ap, x) => +x.pessoas || +ap.efetivo || 0;
  /* pessoa-minutos da atividade */
  const pmAtividade = (ap, x) => (dur(x.ini, x.fim) || 0) * pessoasDe(ap, x);
  const produtividade = (qtd, pm) => pm > 0 && +qtd > 0 ? +qtd / (pm / 60) : null;

  /* pendências das atividades de uma etapa (texto); lista vazia = pode salvar */
  function pendencias(ap, et) {
    const L = et.atividades || [], out = [], ef = +ap.efetivo || 0;
    for (const x of L) {
      const n = x.nome || 'Atividade';
      if (!(dur(x.ini, x.fim) > 0)) out.push(n + ': informe início e término.');
      if (!(+x.qtd > 0)) out.push(n + ': informe a produção executada' + (x.unidade ? ' (' + x.unidade + ')' : '') + '.');
      const real = dur(et.realIni, et.realFim), desde = dur(et.realIni, x.ini);
      if (real != null && dur(x.ini, x.fim) > 0 && desde + dur(x.ini, x.fim) > real) out.push(n + ': está fora do horário da etapa (' + et.realIni + '–' + et.realFim + ').');
      if (+x.pessoas > ef) out.push(n + ': há mais pessoas (' + x.pessoas + ') que o efetivo (' + ef + ').');
    }
    if (L.length && !out.length) {
      const real = dur(et.realIni, et.realFim);
      if (real == null) out.push('Informe o horário real da etapa antes de lançar atividades.');
      else if (L.reduce((t, x) => t + pmAtividade(ap, x), 0) > real * ef) out.push('As atividades somam mais Hh que a etapa. Ajuste os horários ou as pessoas.');
    }
    return out;
  }

  /* totais em pessoa-minutos. calc = calcEtapa de quem chama (painel ou app), para o Hh bater com os indicadores. */
  function resumo(aps, calc) {
    const r = { total: 0, porEtapa: {}, porArea: {}, porFuncao: {}, porLider: {}, producao: {} };
    const soma = (m, k, v) => { if (v) m[k] = (m[k] || 0) + v; };
    for (const ap of aps) {
      let doAp = 0;
      for (const et of ap.etapas || []) {
        const pm = calc(ap, et).slices.reduce((t, s) => t + s.pm, 0);
        soma(r.porEtapa, et.nome, pm); doAp += pm;
        for (const x of et.atividades || []) {
          const m = pmAtividade(ap, x); if (!m || !(+x.qtd > 0)) continue;
          const k = (ap.disciplinaId || '') + '|' + (x.atividadeId || x.nome) + '|' + (x.unidade || '');
          const p = r.producao[k] || (r.producao[k] = { disciplinaId: ap.disciplinaId || '', nome: x.nome, unidade: x.unidade || '', qtd: 0, pm: 0 });
          p.qtd += +x.qtd; p.pm += m;
        }
      }
      if (!doAp) continue;
      r.total += doAp;
      soma(r.porArea, ap.areaId || '', doAp);
      soma(r.porLider, ap.liderId || '', doAp);
      const ef = Math.max(1, +ap.efetivo || 0), cada = doAp / ef;
      let alocado = 0;
      if (ap.liderId) { soma(r.porFuncao, 'Líder', cada); alocado++; }
      for (const f of ap.equipe || []) { soma(r.porFuncao, f.nome, cada * f.qtd); alocado += +f.qtd || 0; }
      if (ef > alocado) soma(r.porFuncao, 'Sem função', cada * (ef - alocado));
    }
    return r;
  }

  const api = { UNIDADES, PROCESSO, ehExecucao, horaProcesso, pmAtividade, produtividade, pendencias, resumo };
  if (typeof module === 'object' && module.exports) module.exports = api; else raiz.Producao = api;
})(typeof window === 'object' ? window : globalThis);
