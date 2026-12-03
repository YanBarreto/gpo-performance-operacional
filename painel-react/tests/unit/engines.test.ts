import { describe, expect, it } from 'vitest';
import { buildIndex, descendants } from '../../src/engines/hierarchy/hierarchy.engine';
import { indent, insert, move, outdent, remove, shift } from '../../src/engines/hierarchy/hierarchy.operations';
import { numberTree } from '../../src/engines/wbs/wbs.numbering';
import { validateTree } from '../../src/engines/wbs/wbs.validation';
import { flatten } from '../../src/engines/wbs/wbs.engine';
import { rollup } from '../../src/engines/rollup/rollup.engine';
import type { Result, TreeNode, TreeRules } from '../../src/types/tree.types';

const livre: TreeRules = { canBeChild: () => null };
const n = (id: string, parentId: string | null, sortOrder: number, extra: Record<string, string> = {}): TreeNode => ({ id, parentId, sortOrder, name: id, type: 'task', fields: extra });
const base = () => [n('P', null, 1), n('A', 'P', 1), n('A1', 'A', 1), n('A2', 'A', 2), n('B', 'P', 2), n('C', 'P', 3)];
const val = <T,>(r: Result<T>): T => { if (!r.ok) throw new Error(r.error); return r.value; };
const wbs = (nodes: TreeNode[]) => { const m = numberTree(buildIndex(nodes)); return Object.fromEntries([...m].map(([id, v]) => [id, v.wbs])); };

describe('numeração EAP', () => {
  it('numera todos os níveis pela estrutura', () => {
    expect(wbs(base())).toEqual({ P: '1', A: '1.1', A1: '1.1.1', A2: '1.1.2', B: '1.2', C: '1.3' });
  });
  it('linha de agrupamento não consome número', () => {
    const g: TreeNode = { ...n('G', null, 0), virtual: true };
    expect(wbs([...base(), g, n('X', 'G', 0)])).toMatchObject({ G: '', X: '1', P: '1' });
  });
});

describe('indent e outdent', () => {
  it('rebaixar leva os descendentes e renumera', () => {
    const r = val(indent(base(), ['B'], livre));
    expect(wbs(r)).toMatchObject({ A: '1.1', B: '1.1.3', C: '1.2' });
  });
  it('rebaixar tarefa-resumo preserva as subtarefas', () => {
    const r = val(indent(val(shift(base(), ['B'], -1)), ['A'], livre));
    expect(wbs(r)).toMatchObject({ B: '1.1', A: '1.1.1', A1: '1.1.1.1', A2: '1.1.1.2' });
  });
  it('vários selecionados rebaixam juntos, na ordem', () => {
    expect(wbs(val(indent(base(), ['B', 'C'], livre)))).toMatchObject({ B: '1.1.3', C: '1.1.4' });
  });
  it('elevar coloca logo depois do antigo pai', () => {
    expect(wbs(val(outdent(base(), ['A1'], livre)))).toMatchObject({ A: '1.1', A1: '1.2', B: '1.3', A2: '1.1.1' });
  });
  it('recusa o primeiro item e a raiz', () => {
    expect(indent(base(), ['A'], livre).ok).toBe(false);
    expect(outdent(base(), ['P'], livre).ok).toBe(false);
  });
});

describe('integridade', () => {
  it('não permite ser filho de si mesmo nem de descendente', () => {
    expect(move(base(), ['A'], 'A', null, livre).ok).toBe(false);
    expect(move(base(), ['P'], 'A1', null, livre).ok).toBe(false);
  });
  it('respeita as regras do módulo', () => {
    const r = move(base(), ['B'], 'A', null, { canBeChild: () => 'não pode' });
    expect(r).toEqual({ ok: false, error: 'não pode' });
  });
  it('ciclo gravado não faz registro sumir e é apontado na auditoria', () => {
    const doente = [n('X', 'Y', 1), n('Y', 'X', 1)];
    expect(flatten(buildIndex(doente), numberTree(buildIndex(doente)), { isOpen: () => true }).length).toBe(2);
    expect(validateTree(doente).some(i => i.message === 'Referência circular.')).toBe(true);
  });
  it('excluir remove o ramo inteiro', () => {
    expect(val(remove(base(), ['A'])).nodes.map(x => x.id)).toEqual(['P', 'B', 'C']);
  });
  it('inserir depois de um irmão grava a ordem', () => {
    expect(wbs(val(insert(base(), [n('N', 'P', 0)], livre, 'A')))).toMatchObject({ A: '1.1', N: '1.2', B: '1.3' });
  });
  it('mover só altera os nós afetados', () => {
    const antes = base(), depois = val(shift(antes, ['C'], -1));
    expect(depois.filter(x => !antes.includes(x)).map(x => x.id).sort()).toEqual(['B', 'C']);
  });
});

describe('filtro preserva o contexto', () => {
  it('mostra o achado, os ancestrais e os descendentes', () => {
    const ix = buildIndex([...base(), n('Z', null, 2)]);
    const rows = flatten(ix, numberTree(ix), { isOpen: () => false, match: x => x.id === 'A' });
    expect(rows.map(r => r.node.id)).toEqual(['P', 'A']);
    const abertos = flatten(ix, numberTree(ix), { isOpen: () => true, match: x => x.id === 'A' });
    expect(abertos.map(r => r.node.id)).toEqual(['P', 'A', 'A1', 'A2']);
  });
});

describe('consolidação', () => {
  const nodes = [n('P', null, 1), n('A', 'P', 1), n('A1', 'A', 1, { hh: '10', peso: '3', av: '100', ini: '5', fim: '9' }), n('A2', 'A', 2, { hh: '30', peso: '1', av: '0', ini: '2', fim: '4' }), n('B', 'P', 2, { hh: '', peso: '0', av: '50' })];
  const num = (k: string) => (x: TreeNode) => x.fields[k] ? Number(x.fields[k]) : null;
  const r = rollup(buildIndex(nodes), {
    hh: { kind: 'sum', value: num('hh') }, inicio: { kind: 'min', value: num('ini') }, termino: { kind: 'max', value: num('fim') },
    avanco: { kind: 'weighted', value: num('av'), weight: num('peso') }, itens: { kind: 'descendants' },
  });
  it('soma, menor início e maior término recursivos', () => {
    expect(r.get('P')).toMatchObject({ hh: 40, inicio: 2, termino: 9, itens: 4 });
  });
  it('avanço ponderado pelo peso, ignorando peso zero e sem média simples', () => {
    expect(r.get('A')!.avanco).toBe(75);
    expect(r.get('P')!.avanco).toBe(75);
  });
  it('sem dados fica vazio, não zero', () => {
    expect(r.get('B')).toMatchObject({ hh: null, avanco: null });
  });
});

describe('volume', () => {
  it('12.000 registros: índice, numeração, consolidação, movimento e filtro', () => {
    const big: TreeNode[] = [n('R', null, 1)];
    for (let a = 0; a < 40; a++) { big.push(n('a' + a, 'R', a + 1)); for (let i = 0; i < 299; i++) big.push(n(`i${a}-${i}`, i % 10 ? `i${a}-${i - (i % 10)}` : 'a' + a, i + 1)); }
    expect(big.length).toBeGreaterThan(11900);
    const t = performance.now();
    const ix = buildIndex(big), num = numberTree(ix);
    rollup(ix, { itens: { kind: 'descendants' } });
    flatten(ix, num, { isOpen: () => true, match: x => x.id.endsWith('7') });
    val(move(big, ['a5'], 'R', 'a0', livre));
    const ms = performance.now() - t;
    console.log(`volume: ${big.length} nós em ${ms.toFixed(0)} ms`);
    expect(descendants(ix, 'R').length).toBe(big.length - 1);
    expect(ms).toBeLessThan(2000);
  });
  it('profundidade de 5.000 níveis sem estourar a pilha', () => {
    const deep = Array.from({ length: 5000 }, (_, i) => n('d' + i, i ? 'd' + (i - 1) : null, 1));
    const ix = buildIndex(deep);
    expect(rollup(ix, { itens: { kind: 'descendants' } }).get('d0')!.itens).toBe(4999);
    expect(numberTree(ix).get('d4999')!.level).toBe(5000);
  });
});
