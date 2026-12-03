import { describe, expect, it } from 'vitest';
import { newId, toNodes, toOps } from '../../src/modules/cadastro/cadastro.adapter';
import { mergeRows, readRows } from '../../src/modules/cadastro/cadastro.excel';
import { cadastroRules } from '../../src/modules/cadastro/cadastro.rules';
import type { CadastroData } from '../../src/modules/cadastro/cadastro.types';
import { indent, insert, move, outdent, remove, shift, update } from '../../src/engines/hierarchy/hierarchy.operations';
import { invert, replay } from '../../src/services/tree.service';
import type { Doc, DocOp, Result, TreeNode } from '../../src/types/tree.types';

const dados = (): CadastroData => ({
  clientes: [{ id: 'cli:a', nome: 'Cliente A' }],
  areas: [{ id: 'area:forno', nome: 'FORNO', grupo: 'G' }, { id: 'area:sinter', nome: 'SINTER' }],
  subareas: [{ id: 's1', areaId: 'area:forno', tipo: 'Ativo', nome: 'Soprador' }, { id: 's2', areaId: 'area:forno', tipo: 'Equipamento', nome: 'Motor' }],
  contratos: [], rotinas: [{ id: 'rot:area:forno', areaId: 'area:forno', etapas: [] }], impactos: [{ id: 'i1', atalhoAreas: ['area:sinter'] }], apontamentos: [],
});
const ponte = { clienteDaArea: (a: Doc) => String(a.clienteId || 'cli:a'), novaRotina: (id: string) => ({ id: 'rot:' + id, areaId: id, etapas: [] }) };
const val = <T,>(r: Result<T>): T => { if (!r.ok) throw new Error(r.error); return r.value; };
const ops = (d: CadastroData, f: (n: TreeNode[]) => Result<TreeNode[]>) => { const b = toNodes(d, ponte); return toOps(d, b, val(f(b)), ponte); };
const gravar = (d: CadastroData, list: DocOp[]) => { const c = structuredClone(d) as unknown as Record<string, Doc[]>; for (const o of list) { c[o.store] = c[o.store].filter(x => x.id !== o.id); if (o.after) c[o.store].push(o.after); } return c as unknown as CadastroData; };

describe('cadastro', () => {
  it('não grava nada quando nada muda', () => {
    expect(val(ops(dados(), n => ({ ok: true, value: n })))).toEqual([]);
  });
  it('rebaixar um ativo grava o pai e mantém a área (o app de campo continua listando)', () => {
    const r = val(ops(dados(), n => indent(n, ['s1'], cadastroRules)));
    // ordem por nome: Motor vem antes de Soprador
    expect(r.find(o => o.id === 's1')!.after).toMatchObject({ areaId: 'area:forno', paiId: 's2' });
  });
  it('elevar até a área limpa o pai; elevar além disso é recusado', () => {
    const d = gravar(dados(), val(ops(dados(), n => indent(n, ['s1'], cadastroRules))));
    const volta = val(ops(d, n => outdent(n, ['s1'], cadastroRules)));
    expect(volta.find(o => o.id === 's1')!.after!.paiId).toBe('');
    expect(outdent(toNodes(dados(), ponte), ['s1'], cadastroRules).ok).toBe(false);
    expect(indent(toNodes(dados(), ponte), ['area:sinter'], cadastroRules).ok).toBe(false);
  });
  it('mover ramo para outra área atualiza a área de todos os descendentes', () => {
    const d = gravar(dados(), val(ops(dados(), n => indent(n, ['s1'], cadastroRules))));
    const r = val(ops(d, n => move(n, ['s2'], 'area:sinter', null, cadastroRules)));
    expect(r.filter(o => o.store === 'subareas').map(o => o.after!.areaId)).toEqual(['area:sinter', 'area:sinter']);
  });
  it('ativo com apontamento não muda de área nem é excluído', () => {
    const d = { ...dados(), apontamentos: [{ id: 'p', areaId: 'area:forno', subareaId: 's1', clienteId: 'cli:a' }] };
    expect(ops(d, n => move(n, ['s1'], 'area:sinter', null, cadastroRules)).ok).toBe(false);
    expect(ops(d, n => { const x = remove(n, ['area:forno']); return x.ok ? { ok: true, value: x.value.nodes } : x; }).ok).toBe(false);
  });
  it('reordenar grava a ordem', () => {
    const r = val(ops(dados(), n => shift(n, ['area:sinter'], -1)));
    expect(Object.fromEntries(r.map(o => [o.id, o.after!.ordem]))).toEqual({ 'area:sinter': 1, 'area:forno': 2 });
  });
  it('nome repetido é recusado', () => {
    expect(ops(dados(), n => update(n, 'area:sinter', { name: 'forno' })).ok).toBe(false);
    expect(ops(dados(), n => update(n, 's2', { name: 'Soprador' })).ok).toBe(false);
  });
  it('área nova nasce com rotina; excluir leva rotina e limpa atalhos', () => {
    const base = { parentId: 'cli:a', sortOrder: 0, name: 'Pátio Novo', type: 'area', fields: {} };
    const criar = val(ops(dados(), n => insert(n, [{ ...base, id: newId(base, n) }], cadastroRules)));
    expect(criar.map(o => o.store + ' ' + o.id)).toEqual(['areas area:patio-novo', 'rotinas rot:area:patio-novo']);
    const apagar = val(ops(dados(), n => { const x = remove(n, ['area:sinter']); return x.ok ? { ok: true, value: x.value.nodes } : x; }));
    expect(apagar.find(o => o.store === 'impactos')!.after!.atalhoAreas).toEqual([]);
  });
  it('ao criar o segundo cliente as áreas sem o campo ficam gravadas no primeiro', () => {
    const base = { parentId: null, sortOrder: 0, name: 'Cliente B', type: 'cliente', fields: {} };
    const r = val(ops(dados(), n => insert(n, [{ ...base, id: newId(base, n) }], cadastroRules)));
    expect(r.filter(o => o.store === 'areas').map(o => o.after!.clienteId)).toEqual(['cli:a', 'cli:a']);
  });
  it('desfazer volta ao estado anterior e recusa se alguém alterou no meio', () => {
    const d0 = dados(), feito = val(ops(d0, n => update(n, 's1', { name: 'Soprador 2' })));
    const d1 = gravar(d0, feito);
    const ler = (d: CadastroData) => (s: string, id: string) => (d as unknown as Record<string, Doc[]>)[s].find(x => x.id === id) ?? null;
    let d2 = d1;
    expect(replay(invert(feito), ler(d1), o => { d2 = gravar(d1, o); }).ok).toBe(true);
    expect(d2.subareas.find(x => x.id === 's1')!.nome).toBe('Soprador');
    const outro = gravar(d1, [{ store: 'subareas', id: 's1', before: null, after: { ...feito[0].after!, nome: 'Outro' } }]);
    expect(replay(invert(feito), ler(outro), () => {}).ok).toBe(false);
  });
  it('importa planilha mesclando por nome, sem excluir', () => {
    const lida = val(readRows([['EAP', 'Nome', 'Tipo', 'Unidade ou grupo'], ['1', 'Cliente A', 'Cliente', ''], ['1.1', 'forno', 'Área', 'Novo grupo'], ['1.1.1', 'Soprador', 'Ativo', ''], ['1.1.1.1', 'Rolamento', 'Equipamento', ''], ['x', 'ruim', '', '']]));
    expect(lida.invalid).toBe(1);
    const r = val(mergeRows(toNodes(dados(), ponte), lida.list));
    expect(r).toMatchObject({ created: 1, updated: 1, skipped: 0 });
    expect(r.nodes.find(x => x.name === 'Rolamento')).toMatchObject({ parentId: 's1', type: 'Equipamento' });
  });
});
