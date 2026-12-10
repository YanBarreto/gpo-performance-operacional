// node tests/producao.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const P = createRequire(import.meta.url)('../web/producao.js');

const calc = (ap, et) => ({ slices: et.realIni ? [{ pm: 60 * +ap.efetivo }] : [] });
const ativ = { nome: 'Montagem', unidade: 'm³', atividadeId: 'a1', ini: '08:00', fim: '09:00', pessoas: 4, qtd: 12 };
const ap = { areaId: 'ar', disciplinaId: 'd', liderId: 'l', efetivo: 5, equipe: [{ nome: 'Montador', qtd: 4 }],
  etapas: [{ nome: 'Execução', tipo: 'execucao', realIni: '08:00', realFim: '09:00', atividades: [ativ] }] };

const r = P.resumo([ap], calc);
assert.equal(r.total, 300);                                   // 5 pessoas × 60 min (líder incluso)
assert.deepEqual(r.porFuncao, { 'Líder': 60, Montador: 240 });
assert.equal(r.porEtapa['Execução'], 300);
assert.equal(r.porLider.l, 300);
const [p] = Object.values(r.producao);
assert.equal(P.produtividade(p.qtd, p.pm), 3);                // 12 m³ ÷ 4 Hh

assert.deepEqual(P.pendencias(ap, ap.etapas[0]), []);
assert.match(P.pendencias(ap, { realIni: '08:00', realFim: '09:00', atividades: [{ ...ativ, qtd: '' }] })[0], /produção/);
assert.match(P.pendencias(ap, { realIni: '08:00', realFim: '09:00', atividades: [ativ, ativ] })[0], /mais Hh/);
const et = a => ({ realIni: '08:00', realFim: '10:00', atividades: [{ ...ativ, ...a }] });
assert.match(P.pendencias(ap, et({ ini: '05:00', fim: '06:00' }))[0], /fora do horário/);
assert.match(P.pendencias(ap, et({ ini: '09:30', fim: '10:30' }))[0], /fora do horário/);
assert.deepEqual(P.pendencias(ap, et({ ini: '09:00', fim: '10:00' })), []);
assert.deepEqual(P.pendencias(ap, { realIni: '22:00', realFim: '02:00', atividades: [{ ...ativ, ini: '23:00', fim: '01:00' }] }), []);   // vira a meia-noite
assert.equal(P.horaProcesso({ '01': 10, '02': 1, '10': 2, '11': 5 }), 3);
assert.equal(P.ehExecucao({ tipo: '', base: '01' }), true);
assert.equal(P.ehExecucao({ tipo: 'pessoal', base: '11' }), false);
console.log('producao: OK');
