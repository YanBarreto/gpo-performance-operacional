/* Mensagens que o painel envia ao mapa (paint, picked, groups, watchView, fit). */
export const estado = { paint: {}, tips: {}, picked: [], groups: null, watch: false, fit: 0 };
const ouvintes = new Set();
export function receber(m) {
  if (m.type === 'paint') { estado.paint = m.paint || {}; estado.tips = m.tips || {}; }
  else if (m.type === 'picked') estado.picked = m.ids || [];
  else if (m.type === 'groups') estado.groups = m;
  else if (m.type === 'watchView') estado.watch = !!m.on;
  else if (m.type === 'fit') estado.fit++;
  else return;
  ouvintes.forEach(f => f());
}
export const assinar = f => { ouvintes.add(f); return () => ouvintes.delete(f); };
