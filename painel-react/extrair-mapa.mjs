// Extrai de web/mapa_performance.html o desenho de fundo, as subáreas e os contornos para web/mapa-dados/amp.json (usado pelo mapa em ECharts).
// Rodar de novo quando o mapa mudar:  node extrair-mapa.mjs
import fs from 'node:fs';
const AQUI = new URL('.', import.meta.url);
const html = fs.readFileSync(new URL('../web/mapa_performance.html', AQUI), 'utf8');
const dados = JSON.parse(html.split('\n').find(l => l.startsWith('const DATA=')).slice(11).trim().replace(/;$/, ''));
const [, , , W, H] = html.match(/<svg id="svg"[^>]*viewBox="(\S+) (\S+) (\S+) (\S+)"/).map((v, i) => i ? +v : v);
const ini = html.indexOf('<g id="base">'); let n = 0, fim = -1;
for (const m of html.slice(ini).matchAll(/<g[\s>]|<\/g>/g)) { n += m[0] === '</g>' ? -1 : 1; if (!n) { fim = ini + m.index + 4; break; } }
/* pontos aproximados de um path (comandos absolutos M L H V C Z), já com o y invertido do desenho */
function caixa(d) {
  let x = 0, y = 0, c = [1e9, 1e9, -1e9, -1e9];
  for (const [, cmd, args] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const v = (args.match(/-?\d*\.?\d+/g) || []).map(Number);
    const pts = cmd === 'H' ? v.map(a => [x = a, y]) : cmd === 'V' ? v.map(a => [x, y = a]) : v.reduce((l, a, i) => (i % 2 ? l.push([x = v[i - 1], y = a]) : 0, l), []);
    for (const [px, py] of pts) c = [Math.min(c[0], px), Math.min(c[1], H - py), Math.max(c[2], px), Math.max(c[3], H - py)];
  }
  return c;
}
let rosa = 0;
const fundo = html.slice(ini, fim)
  .replace(/<path\b[^>]*\/>/g, p => { const d = p.match(/ d="([^"]*)"/); if (!d) return p; const c = caixa(d[1]);
    if (c[0] >= 330 && c[2] <= 740 && c[1] >= 630 && c[3] <= 1045) { rosa++; return ''; } return p; })   // rosa dos ventos original
  .replace(/ stroke="(?!none")[^"]*"/g, ' stroke="#bfc3c6"').replace(/ fill="(?!none"|#ffffff"|#fff")[^"]*"/g, ' fill="#e9ebec"');   // fundo cinza
/* recorte inicial: caixa das subáreas + margem (mais à direita, onde ficam os nomes) */
const pts = dados.feats.flatMap(f => f.p), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
const ml = Math.max(90, (x1 - x0) * .04), mr = Math.max(220, (x1 - x0) * .14), my = Math.max(90, (y1 - y0) * .04);
x0 = Math.max(0, x0 - ml); y0 = Math.max(0, y0 - my); x1 = Math.min(W, x1 + mr); y1 = Math.min(H, y1 + my);
fs.writeFileSync(new URL('../web/mapa-dados/amp.json', AQUI), JSON.stringify({ w: W, h: H, home: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, fundo, cats: dados.cats, secs: dados.secs, feats: dados.feats.map(f => ({ id: f.id, n: f.n, c: f.c, s: f.s, p: f.p, pt: f.pt, ar: f.ar })), sectors: dados.sectors }));
console.log('amp.json:', dados.feats.length, 'subáreas,', Object.keys(dados.sectors).length, 'contornos; rosa dos ventos removida:', rosa, 'traços');
