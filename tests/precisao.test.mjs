// Testes de aceitação da RN-GPO-001 (seção 8). Uso: node tests/precisao.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = {};
vm.runInNewContext(fs.readFileSync(new URL('../web/precisao-amostral.js', import.meta.url), 'utf8'), ctx);
const P = ctx.PrecisaoAmostral;
let ok = 0;
const teste = (nome, fn) => { fn(); ok++; console.log('ok  ' + nome); };

teste('amostra mínima nominal = 2.401', () => assert.equal(P.amostraMinima(), 2401));

for (const [n, margem, isa, status] of [[0, null, '0,00%', 'Sem dados'], [100, '9,80', '4,16%', 'Crítica'], [2401, '2,00', '100%', 'Satisfatória'], [9604, '1,00', '100%', 'Excelente'], [47644, '0,45', '100%', 'Excelente']])
  teste(`${n} coletas`, () => {
    const r = P.calcularPrecisaoAmostral(n);
    assert.equal(r.margemErroPP === null ? null : r.margemErroPP.toFixed(2).replace('.', ','), margem);
    assert.equal(P.txtISA(r), isa); assert.equal(r.status, status);
    assert.ok(!/NaN|Infinity/.test(P.card(P.analisar({ '01': n }))));
  });

teste('faixas usam o valor sem arredondar', () => {
  const s = e => P.classificar(e)[0];
  assert.deepEqual([1, 1.001, 2, 2.001, 3, 3.001, 5, 5.001].map(s), ['Excelente', 'Satisfatória', 'Satisfatória', 'Moderada', 'Moderada', 'Insuficiente', 'Insuficiente', 'Crítica']);
});

teste('acurácia auditada: 485 de 500 = 97%; sem auditoria = nulo', () => {
  assert.equal(P.calcularPrecisaoAmostral(1000, 485, 500).acuraciaAuditadaPct, 97);
  const r = P.calcularPrecisaoAmostral(1000);
  assert.equal(r.acuraciaAuditadaPct, null); assert.equal(P.txtAcuracia(r), 'Não auditada');
});

teste('rejeita contagens inválidas', () => {
  for (const a of [[-1], [1.5], [NaN], [10, 6, 5], [10, 0, 11], [10, -1, 5]]) assert.throws(() => P.calcularPrecisaoAmostral(...a), /Contagens inválidas/);
});

teste('exclui duplicados e cancelados', () => assert.equal(P.validos([{ id: 1 }, { id: 1 }, { id: 2 }, { id: 3, cancelado: true }]).length, 2));

teste('filtros alterados: consolida contagens, sem média de margens', () => {
  const a = P.analisar({ '01': 100 }), b = P.analisar({ '11': 2301 }), t = P.analisar({ '01': 100, '11': 2301 });
  assert.equal(t.n, 2401); assert.ok(Math.abs(t.margemErroPP - 2) < 1e-9);
  assert.notEqual(t.margemErroPP, (a.margemErroPP + b.margemErroPP) / 2);
});

teste('só as 12 situações contam; fração do app arredonda para baixo', () => {
  const r = P.analisar({ '01': 10.6, '02': 0.6, NC: 50 });
  assert.equal(r.n, 11); assert.equal(r.foraDoCalculo, 50); assert.equal(r.linhas.length, 12);
});

teste('proporções extremas: Wilson não vira certeza', () => {
  const r = P.analisar({ '01': 30 }), um = r.linhas[0], zero = r.linhas[1];
  assert.equal(um.erroPP, 0); assert.ok(um.wilson[0] < 90 && um.wilson[1] > 99.99);
  assert.ok(zero.wilson[0] < 1e-9 && zero.wilson[1] > 10);
});

teste('DEFF reduz a amostra efetiva', () => {
  const r = P.calcularPrecisaoAmostral(4802, 0, 0, { deff: 2 });
  assert.equal(r.nEfetivo, 2401); assert.ok(Math.abs(r.margemErroPP - 2) < 1e-9);
});

console.log(`\n${ok} testes passaram.`);
