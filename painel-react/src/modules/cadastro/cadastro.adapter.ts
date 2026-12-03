import { buildIndex, ancestors } from '../../engines/hierarchy/hierarchy.engine';
import { plain } from '../../engines/wbs/wbs.engine';
import { sameDoc } from '../../services/tree.service';
import { nameSchema } from '../../schemas/node.schema';
import { fail, ok, type Doc, type DocOp, type Result, type TreeNode } from '../../types/tree.types';
import { isItem, SEM_CLIENTE } from './cadastro.rules';
import type { CadastroBridge, CadastroData } from './cadastro.types';

const str = (v: unknown) => typeof v === 'string' ? v : '';
export const slug = (s: string) => plain(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const storeOf = (type: string) => type === 'cliente' ? 'clientes' : type === 'area' ? 'areas' : 'subareas';

type Bridge = Pick<CadastroBridge, 'clienteDaArea' | 'novaRotina'>;

/** registros do cadastro → nós da árvore (parent_id e sort_order derivam de clienteId, areaId, paiId e ordem) */
export function toNodes(data: CadastroData, bridge: Bridge): TreeNode[] {
  const clientes = new Set(data.clientes.map(c => c.id));
  const areas = new Set(data.areas.map(a => a.id));
  const subs = new Map(data.subareas.map(s => [s.id, s]));
  const nodes: TreeNode[] = data.clientes.map(c => ({ id: c.id, parentId: null, sortOrder: Number(c.ordem) || 0, name: str(c.nome), type: 'cliente', fields: {} }));
  let orphan = false;
  for (const a of data.areas) {
    const dono = bridge.clienteDaArea(a);
    if (!clientes.has(dono)) orphan = true;
    nodes.push({ id: a.id, parentId: clientes.has(dono) ? dono : SEM_CLIENTE, sortOrder: Number(a.ordem) || 0, name: str(a.nome), type: 'area', fields: { grupo: str(a.grupo) } });
  }
  if (orphan) nodes.push({ id: SEM_CLIENTE, parentId: null, sortOrder: 0, name: 'Áreas sem cliente definido', type: 'grupo', fields: {}, virtual: true });
  for (const s of data.subareas) {
    const pai = subs.get(str(s.paiId));
    const parentId = pai && pai.areaId === s.areaId ? pai.id : areas.has(str(s.areaId)) ? str(s.areaId) : null;
    nodes.push({ id: s.id, parentId, sortOrder: Number(s.ordem) || 0, name: str(s.nome), type: str(s.tipo) || 'Subárea', fields: {} });
  }
  return nodes;
}

/** quantos apontamentos citam o registro diretamente */
export function usage(data: CadastroData) {
  const count = new Map<string, number>();
  const add = (id: string) => count.set(id, (count.get(id) ?? 0) + 1);
  const subs = new Set(data.subareas.map(s => s.id));
  const areaCliente = new Map<string, string>();
  for (const a of data.areas) areaCliente.set(a.id, str(a.clienteId));
  for (const a of data.apontamentos) {
    const sub = str(a.subareaId), area = str(a.areaId);
    if (subs.has(sub)) add(sub);
    else if (areaCliente.has(area)) add(area);
    else if (str(a.clienteId)) add(str(a.clienteId));
  }
  return count;
}

const areaOf = (ix: ReturnType<typeof buildIndex>, id: string) => ancestors(ix, id).find(a => a.type === 'area')?.id ?? '';

/** valida a mudança e devolve só os registros que precisam ser gravados ou apagados */
export function toOps(data: CadastroData, before: TreeNode[], after: TreeNode[], bridge: Bridge): Result<DocOp[]> {
  const ixB = buildIndex(before), ixA = buildIndex(after);
  const docs = new Map<string, Doc>([...data.clientes, ...data.areas, ...data.subareas].map(d => [d.id, d]));
  const ops: DocOp[] = [];
  const put = (store: string, id: string, prev: Doc | null, next: Doc) => { if (!sameDoc(prev, next)) ops.push({ store, id, before: prev, after: next }); };
  const newClient = after.some(n => n.type === 'cliente' && !ixB.byId.has(n.id));
  const removed = before.filter(n => !n.virtual && !ixA.byId.has(n.id));

  if (removed.length) {
    const gone = new Set(removed.map(n => n.id));
    for (const a of data.apontamentos) {
      const hit = [a.subareaId, a.areaId, a.clienteId].map(str).find(id => gone.has(id));
      if (hit) return fail(`“${ixB.byId.get(hit)!.name}” tem apontamentos e não pode ser excluído.`);
    }
    const ctr = data.contratos.find(c => gone.has(str(c.clienteId)));
    if (ctr) return fail(`“${ixB.byId.get(str(ctr.clienteId))!.name}” tem contrato cadastrado e não pode ser excluído.`);
  }

  for (const node of after) {
    if (node.virtual) continue;
    const old = ixB.byId.get(node.id);
    const doc = docs.get(node.id) ?? null;
    const moved = !!old && old.parentId !== node.parentId;
    const renamed = !old || old.name !== node.name;
    const touched = !old || moved || renamed || old.sortOrder !== node.sortOrder || old.type !== node.type || JSON.stringify(old.fields) !== JSON.stringify(node.fields);
    const areaId = isItem(node.type) ? areaOf(ixA, node.id) : '';
    const areaChanged = !!old && isItem(node.type) && areaId !== areaOf(ixB, node.id);
    const adopt = node.type === 'area' && newClient && !!doc && !doc.clienteId && node.parentId !== SEM_CLIENTE;
    if (!touched && !areaChanged && !adopt) continue;

    if (renamed || moved || areaChanged) {
      const name = nameSchema.safeParse(node.name);
      if (!name.success) return fail(name.error.issues[0].message);
      const clash = after.find(x => x.id !== node.id && !x.virtual && slug(x.name) === slug(node.name) &&
        (node.type === 'cliente' ? x.type === 'cliente' : node.type === 'area' ? x.type === 'area' : isItem(x.type) && areaOf(ixA, x.id) === areaId));
      if (clash) return fail(node.type === 'cliente' ? 'Já existe um cliente com este nome.' : node.type === 'area' ? 'Já existe uma área com este nome.' : `Já existe “${node.name}” nesta área.`);
    }
    if (areaChanged && data.apontamentos.some(a => str(a.subareaId) === node.id))
      return fail(`“${node.name}” tem apontamentos e não pode mudar de área.`);
    if (node.type === 'area' && moved && data.apontamentos.some(a => str(a.areaId) === node.id && str(a.clienteId) && str(a.clienteId) !== node.parentId))
      return fail(`A área “${node.name}” tem apontamentos de outro cliente e não pode mudar de cliente.`);

    const next: Doc = { ...(doc ?? { id: node.id }), nome: node.name.trim() };
    if (node.sortOrder) next.ordem = node.sortOrder;
    if (node.type === 'area') {
      next.grupo = node.fields.grupo ?? '';
      next.clienteId = node.parentId === SEM_CLIENTE ? '' : node.parentId ?? '';
    } else if (isItem(node.type)) {
      next.tipo = node.type;
      if (!areaId) return fail('Subáreas, ativos e equipamentos precisam estar dentro de uma área.');
      next.areaId = areaId;
      const parent = ixA.byId.get(node.parentId ?? '');
      const paiId = parent && isItem(parent.type) ? parent.id : '';
      if (paiId || doc?.paiId) next.paiId = paiId;
    }
    put(storeOf(node.type), node.id, doc, next);
    if (!old && node.type === 'area') put('rotinas', 'rot:' + node.id, data.rotinas.find(r => r.id === 'rot:' + node.id) ?? null, bridge.novaRotina(node.id));
  }

  for (const node of [...removed].reverse()) {
    ops.push({ store: storeOf(node.type), id: node.id, before: docs.get(node.id)!, after: null });
    if (node.type === 'area') for (const r of data.rotinas.filter(r => r.areaId === node.id)) ops.push({ store: 'rotinas', id: r.id, before: r, after: null });
  }
  const goneAreas = new Set(removed.filter(n => n.type === 'area').map(n => n.id));
  if (goneAreas.size) for (const i of data.impactos) {
    const list = Array.isArray(i.atalhoAreas) ? i.atalhoAreas as string[] : [];
    if (list.some(x => goneAreas.has(x))) put('impactos', i.id, i, { ...i, atalhoAreas: list.filter(x => !goneAreas.has(x)) });
  }
  return ok(ops);
}

/** identificador determinístico (o mesmo nome gera o mesmo id em qualquer computador), sem colidir com um já usado */
export function newId(node: Omit<TreeNode, 'id'>, nodes: TreeNode[]): string {
  const ix = buildIndex(nodes);
  const parent = node.parentId ? ix.byId.get(node.parentId) : null;
  const area = parent?.type === 'area' ? parent.id : parent ? areaOf(ix, parent.id) : '';
  const base = node.type === 'cliente' ? 'cli:' + slug(node.name) : node.type === 'area' ? 'area:' + slug(node.name) : 'sub:' + slug(area + '-' + node.name);
  let id = base;
  for (let i = 2; ix.byId.has(id); i++) id = base + '-' + i;
  return id;
}
