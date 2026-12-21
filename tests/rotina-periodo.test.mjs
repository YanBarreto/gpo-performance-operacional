// Rotina por área: alterar etapas e aplicar a um período retroativo (web/index.html).
// Extrai rotMudancas/rotAplicarPeriodo do painel e roda com dados de exemplo.
import fs from 'node:fs';
import assert from 'node:assert/strict';

const html = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const ini = html.indexOf('const ROT_CAMPOS'), fim = html.indexOf('function vRotinas');
assert.ok(ini > 0 && fim > ini, 'funções da rotina não encontradas em web/index.html');
const mk = () => {
  const UI = { rotBase: {} }, persistidos = [];
  const etapa = (extra = {}) => ({ etapaId: 'e1', nome: 'DDS', planIni: '07:30', planFim: '07:45', tipo: 'planejamento', base: '02', remunerado: true, ...extra });
  const S = { apontamentos: [
    { id: 'a1', areaId: 'A', data: '2026-12-01', etapas: [etapa({ realIni: '07:30', realFim: '07:50', impactos: [{ minutos: 3 }] })] },
    { id: 'a2', areaId: 'A', data: '2026-11-01', etapas: [etapa()] },
    { id: 'a3', areaId: 'B', data: '2026-12-01', etapas: [etapa()] },
    { id: 'a4', areaId: 'A', data: '2026-12-02', etapas: [etapa({ etapaId: undefined })] }] };
  const persist = (n, o) => persistidos.push(o.id);
  const f = new Function('UI', 'S', 'persist', `${html.slice(ini, fim)}; return { rotMudancas, rotAplicarPeriodo };`)(UI, S, persist);
  return { UI, S, persistidos, ...f };
};
const rot = () => ({ areaId: 'A', etapas: [{ id: 'e1', nome: 'DDS', ini: '07:30', fim: '07:45', tipo: 'planejamento', base: '02', remunerado: true }] });
let n = 0; const ok = (nome, fn) => { fn(); n++; console.log('ok  ' + nome); };

ok('sem alteração não há mudanças', () => {
  const { UI, rotMudancas } = mk(); const r = rot(); UI.rotBase.A = JSON.parse(JSON.stringify(r.etapas));
  assert.equal(rotMudancas(r).length, 0);
});
ok('detecta só os campos alterados; etapa nova é ignorada', () => {
  const { UI, rotMudancas } = mk(); const r = rot(); UI.rotBase.A = JSON.parse(JSON.stringify(r.etapas));
  r.etapas[0].fim = '08:00'; r.etapas[0].remunerado = false; r.etapas.push({ id: 'novo', nome: 'X', ini: '', fim: '' });
  assert.deepEqual(rotMudancas(r), [{ id: 'e1', nomeAntes: 'DDS', campos: { fim: '08:00', remunerado: false } }]);
});
ok('aplica só à área e ao período; preserva horário real e impactos', () => {
  const m = mk(); const r = rot(); m.UI.rotBase.A = JSON.parse(JSON.stringify(r.etapas));
  r.etapas[0].fim = '08:00'; r.etapas[0].tipo = 'execucao'; r.etapas[0].base = '01';
  const q = m.rotAplicarPeriodo('A', '2026-12-01', '2026-12-31', m.rotMudancas(r));
  assert.equal(q, 2); assert.deepEqual(m.persistidos.sort(), ['a1', 'a4']);
  const e = m.S.apontamentos[0].etapas[0];
  assert.deepEqual([e.planFim, e.tipo, e.base, e.planIni], ['08:00', 'execucao', '01', '07:30']);
  assert.deepEqual([e.realIni, e.realFim, e.impactos.length], ['07:30', '07:50', 1]);
  assert.equal(m.S.apontamentos[1].etapas[0].planFim, '07:45');   // fora do período
  assert.equal(m.S.apontamentos[2].etapas[0].planFim, '07:45');   // outra área
  assert.equal(m.S.apontamentos[3].etapas[0].planFim, '08:00');   // sem etapaId: casa pelo nome antigo
});
ok('reaplicar sem mudança não regrava nada', () => {
  const m = mk(); const r = rot(); m.UI.rotBase.A = JSON.parse(JSON.stringify(r.etapas));
  assert.equal(m.rotAplicarPeriodo('A', '2026-01-01', '2026-12-31', []), 0); assert.equal(m.persistidos.length, 0);
});
console.log(n + ' testes passaram.');
