import { Pencil } from 'lucide-react';
import { ancestors, buildIndex } from '../../engines/hierarchy/hierarchy.engine';
import { move } from '../../engines/hierarchy/hierarchy.operations';
import type { TreeModule } from '../../services/tree.module';
import { ok, type Doc, type TreeNode } from '../../types/tree.types';
import { newId, toNodes, toOps, usage } from './cadastro.adapter';
import { CABECALHO, mergeRows, readRows } from './cadastro.excel';
import { cadastroRules, isItem, TIPOS_ITEM } from './cadastro.rules';
import type { CadastroBridge, CadastroData } from './cadastro.types';

const label = (type: string) => type === 'cliente' ? 'Cliente' : type === 'area' ? 'Área' : type === 'grupo' ? '' : type;
const routine = (d: CadastroData, areaId: string) => d.rotinas.find(r => r.areaId === areaId);
const contracts = (d: CadastroData, clienteId: string) => d.contratos.filter(c => c.clienteId === clienteId);
const covered = (d: CadastroData, area: TreeNode) => {
  const list = contracts(d, area.parentId ?? '');
  return !list.length || list.some(c => !Array.isArray(c.areaIds) || !(c.areaIds as string[]).length || (c.areaIds as string[]).includes(area.id));
};
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const TOM: Record<string, string> = { 'No mapa': 'ok', 'Planta enviada': 'ok', 'Mapa padrão (Pecém)': 'ok', 'Fora do mapa': 'warn', 'Sem planta': 'warn' };

/* todas as colunas de dados têm a mesma largura; a do nome ocupa o que sobrar */
const LARGURA = 128;

export function cadastroModule(bridge: CadastroBridge): TreeModule<CadastroData> {
  const status = (d: CadastroData, n: TreeNode) => {
    if (n.type === 'cliente') return bridge.planta(d.clientes.find(x => x.id === n.id) as Doc) || 'Sem planta';
    if (n.type === 'area') return bridge.plantaArea(d.clientes.find(x => x.id === n.parentId) ?? null, n.name);
    return '';
  };
  const info = (d: CadastroData, n: TreeNode) => {
    if (n.type === 'cliente') return plural(contracts(d, n.id).length, 'contrato', 'contratos');
    if (n.type === 'area') { const r = routine(d, n.id); return r ? 'Rotina: ' + plural((r.etapas as unknown[]).length, 'etapa', 'etapas') : 'Sem rotina'; }
    return '';
  };
  return {
    id: 'cadastro',
    label: 'Clientes, áreas, subáreas e ativos',
    repository: { read: bridge.read, apply: bridge.apply },
    rules: cadastroRules,
    rollups: {},
    rollupsFor(data) {
      const direct = usage(data);
      return { itens: { kind: 'descendants' }, apontamentos: { kind: 'sum', value: n => direct.get(n.id) ?? 0 } };
    },
    columns: [
      { id: 'nome', header: 'Cliente, área e ativo', width: 220, text: c => c.row.node.name,
        editor: n => n.virtual ? null : { value: n.name }, patch: (_, v) => ({ name: v }) },
      { id: 'tipo', header: 'Tipo', width: LARGURA, text: c => label(c.row.node.type),
        editor: n => !n.virtual && isItem(n.type) ? { value: n.type, options: TIPOS_ITEM } : null, patch: (_, v) => ({ type: v }) },
      { id: 'grupo', header: 'Unidade ou grupo', width: LARGURA, text: c => c.row.node.fields.grupo ?? '',
        editor: n => n.type === 'area' ? { value: n.fields.grupo ?? '' } : null, patch: (n, v) => ({ fields: { ...n.fields, grupo: v } }) },
      { id: 'planta', header: 'Status da planta', width: LARGURA, text: c => status(c.data, c.row.node),
        render: c => {
          const n = c.row.node, texto = status(c.data, n);
          if (!texto) return '';
          return <span className="kwt-info"><span className={'kwt-status ' + (TOM[texto] ?? '')} title={texto}>{texto.replace(' (Pecém)', '')}</span>
            {n.type === 'cliente' && <button type="button" tabIndex={-1} className="kwt-link kwt-lapis" data-kwt="ficha" title="Editar ficha e planta" aria-label={'Editar planta de ' + n.name} onClick={e => { e.stopPropagation(); bridge.abrirFicha(n.id); }}><Pencil size={13} /></button>}</span>;
        } },
      { id: 'info', header: 'Informações', width: LARGURA, text: c => info(c.data, c.row.node),
        render: c => {
          const n = c.row.node;
          if (n.type === 'area') return <button type="button" tabIndex={-1} className="kwt-link" data-kwt="rotina" onClick={e => { e.stopPropagation(); bridge.abrirRotina(n.id); }}>{routine(c.data, n.id) ? info(c.data, n) : 'Criar rotina'}</button>;
          return info(c.data, n);
        } },
      { id: 'itens', header: 'Itens abaixo', width: LARGURA, numeric: true, text: c => c.values.itens ? String(c.values.itens) : '–' },
      { id: 'apontamentos', header: 'Apontamentos', width: LARGURA, numeric: true, text: c => c.values.apontamentos ? String(c.values.apontamentos) : '–' },
    ],
    toNodes: data => toNodes(data, bridge),
    toOps: (data, before, after) => toOps(data, before, after, bridge),
    newId: (_, node, nodes) => newId(node, nodes),
    childTypes: parent => !parent ? ['cliente'] : parent.type === 'cliente' ? ['area'] : parent.type === 'grupo' ? [] : TIPOS_ITEM,
    typeLabel: label,
    typeFilters: [
      { value: 'cliente', label: 'Clientes', match: n => n.type === 'cliente' },
      { value: 'area', label: 'Áreas', match: n => n.type === 'area' },
      { value: 'item', label: 'Subáreas, ativos e equipamentos', match: n => !n.virtual && isItem(n.type) },
      ...TIPOS_ITEM.map(t => ({ value: t, label: 'Somente ' + t.toLowerCase(), match: (n: TreeNode) => n.type === t })),
    ],
    openByDefault: n => n.type === 'cliente' || n.type === 'grupo',
    tags({ data, row }) {
      const n = row.node, list: { text: string; tone: 'warn' | 'bad' }[] = [];
      if (n.type === 'area') {
        if (!routine(data, n.id)) list.push({ text: 'Sem rotina', tone: 'warn' });
        if (n.parentId && !covered(data, n)) list.push({ text: 'Fora dos contratos', tone: 'warn' });
      }
      return list;
    },
    actions(_, node, nodes, run) {
      const ix = buildIndex(nodes);
      const clientes = nodes.filter(n => n.type === 'cliente');
      if (node.type === 'cliente') return [{ id: 'ficha', label: 'Editar ficha e planta', run: () => bridge.abrirFicha(node.id) }];
      if (node.type === 'grupo') {
        const orphans = ix.children.get(node.id) ?? [];
        return clientes.map(c => ({ id: 'all-' + c.id, label: `Mover todas para ${c.name}`, run: () => { if (bridge.confirmar(`Vincular ${plural(orphans.length, 'área', 'áreas')} ao cliente “${c.name}”?`)) run(n => move(n, orphans, c.id, null, cadastroRules)); } }));
      }
      const area = node.type === 'area' ? node : ancestors(ix, node.id).find(a => a.type === 'area');
      const out = area ? [{ id: 'rotina', label: 'Abrir rotina da área', run: () => bridge.abrirRotina(area.id) }] : [];
      if (node.type === 'area') out.push(...clientes.filter(c => c.id !== node.parentId).map(c => ({ id: 'to-' + c.id, label: `Mover para ${c.name}`, run: () => { run(n => move(n, [node.id], c.id, null, cadastroRules)); } })));
      return out;
    },
    excel: {
      fileName: 'clientes-areas-ativos.xlsx',
      load: bridge.planilha,
      exportRows: (data, rows) => [[...CABECALHO, 'Status da planta', 'Itens abaixo', 'Apontamentos'], ...rows.map(r => [r.wbs, r.node.name, label(r.node.type), r.node.fields.grupo ?? '', status(data, r.node), r.values.itens ?? 0, r.values.apontamentos ?? 0])],
      importRows(_, nodes, sheet) {
        const read = readRows(sheet);
        if (!read.ok) return read;
        const m = mergeRows(nodes, read.value.list);
        if (!m.ok) return m;
        const { created, updated, skipped } = m.value, bad = skipped + read.value.invalid;
        return ok({ nodes: m.value.nodes, summary: `Importar a planilha?\n\n${created} registro(s) novo(s)\n${updated} atualizado(s)\n${bad} linha(s) ignorada(s)\n\nNada é excluído nem movido.` });
      },
    },
    notify: bridge.avisar,
    confirm: bridge.confirmar,
  };
}
