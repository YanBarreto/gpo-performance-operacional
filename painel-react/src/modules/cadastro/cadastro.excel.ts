import { buildIndex, childrenOf } from '../../engines/hierarchy/hierarchy.engine';
import { insert, update } from '../../engines/hierarchy/hierarchy.operations';
import { compareWbs } from '../../engines/wbs/wbs.numbering';
import { plain } from '../../engines/wbs/wbs.engine';
import { importRowSchema, type ImportRow } from '../../schemas/node.schema';
import { fail, ok, type Result, type TreeNode } from '../../types/tree.types';
import { newId, slug } from './cadastro.adapter';
import { cadastroRules, isItem, TIPOS_ITEM } from './cadastro.rules';

export const CABECALHO = ['EAP', 'Nome', 'Tipo', 'Unidade ou grupo'];

/** primeira linha com "EAP" e "Nome" é o cabeçalho; as colunas podem estar em qualquer ordem */
export function readRows(rows: unknown[][]): Result<{ list: ImportRow[]; invalid: number }> {
  const at = rows.findIndex(r => r?.some(c => plain(String(c ?? '')) === 'eap') && r.some(c => plain(String(c ?? '')) === 'nome'));
  if (at < 0) return fail('A planilha precisa ter as colunas EAP e Nome.');
  const head = rows[at].map(c => plain(String(c ?? '')));
  const col = (name: string) => head.findIndex(h => h.startsWith(name));
  const [w, n, t, g] = ['eap', 'nome', 'tipo', 'unidade'].map(col);
  const list: ImportRow[] = [];
  let invalid = 0;
  for (const r of rows.slice(at + 1)) {
    if (!r?.some(c => String(c ?? '').trim())) continue;
    const parsed = importRowSchema.safeParse({ wbs: String(r[w] ?? ''), name: String(r[n] ?? ''), type: t < 0 ? '' : String(r[t] ?? ''), group: g < 0 ? '' : String(r[g] ?? '') });
    if (parsed.success) list.push(parsed.data); else invalid++;
  }
  return list.length ? ok({ list, invalid }) : fail('Nenhuma linha válida na planilha.');
}

/** Mescla por nome dentro do mesmo pai: cria o que falta, atualiza tipo e grupo do que existe. Nunca exclui nem move. */
export function mergeRows(nodes: TreeNode[], list: ImportRow[]): Result<{ nodes: TreeNode[]; created: number; updated: number; skipped: number }> {
  let cur = [...nodes];
  const byWbs = new Map<string, string>();
  let created = 0, updated = 0, skipped = 0;
  for (const row of [...list].sort((a, b) => compareWbs(a.wbs, b.wbs))) {
    const parts = row.wbs.split('.');
    const parentId = parts.length > 1 ? byWbs.get(parts.slice(0, -1).join('.')) : null;
    if (parentId === undefined) { skipped++; continue; }
    const ix = buildIndex(cur);
    const asked = TIPOS_ITEM.find(x => plain(x) === plain(row.type));
    const type = parts.length === 1 ? 'cliente' : parts.length === 2 ? 'area' : asked ?? 'Subárea';
    const found = childrenOf(ix, parentId).map(id => ix.byId.get(id)!).find(x => slug(x.name) === slug(row.name) && (isItem(x.type) ? isItem(type) : x.type === type));
    if (found) {
      byWbs.set(row.wbs, found.id);
      const patch: Partial<TreeNode> = {};
      if (isItem(found.type) && asked && asked !== found.type) patch.type = asked;
      if (found.type === 'area' && row.group && row.group !== found.fields.grupo) patch.fields = { ...found.fields, grupo: row.group };
      if (Object.keys(patch).length) { const r = update(cur, found.id, patch); if (!r.ok) return r; cur = r.value; updated++; }
      continue;
    }
    const base = { parentId, sortOrder: 0, name: row.name, type, fields: (type === 'area' ? { grupo: row.group } : {}) as Record<string, string> };
    const node = { ...base, id: newId(base, cur) };
    const r = insert(cur, [node], cadastroRules);
    if (!r.ok) { skipped++; continue; }
    cur = r.value; byWbs.set(row.wbs, node.id); created++;
  }
  return ok({ nodes: cur, created, updated, skipped });
}
