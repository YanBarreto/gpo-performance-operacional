import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const mat = 'e2e' + (Date.now() % 100000), senha = randomUUID();
const erros: string[] = [];

async function entrar(page: Page) {
  page.on('pageerror', e => erros.push(e.message));
  await page.goto('/');
  await page.waitForFunction(() => (window as any).GPO);
  await page.evaluate(([m, s]) => (window as any).GPO.login(m, s), [mat, senha]);
  await page.reload();
  await page.waitForFunction(() => { try { return (0, eval)('S.areas.length') > 5 && !document.querySelector('#gate'); } catch { return false; } });
  await page.waitForTimeout(1500);
  await page.evaluate(() => (0, eval)("go('cadastros')"));
  await expect(page.locator('.kwt-linha').first()).toBeVisible();
}
const js = <T,>(page: Page, expr: string) => page.evaluate(e => (0, eval)(e), expr) as Promise<T>;
const linha = (page: Page, id: string) => page.locator(`.kwt-linha[data-id="${id}"]`);
const eap = (page: Page, id: string) => linha(page, id).locator('.kwt-wbs').innerText();
const sub = (page: Page, nome: string) => js<any>(page, `S.subareas.find(x=>x.nome===${JSON.stringify(nome)}) || null`);
const botao = (page: Page, nome: string) => page.getByRole('toolbar').getByRole('button', { name: nome, exact: true });

test.beforeAll(async ({ request }) => {
  await request.post('/__test/conta', { data: JSON.stringify({ matricula: mat, senha, nome: 'Teste', papel: 'admin' }) });
});

test('layout: barra em uma linha e link da planta inteiro', async ({ page }) => {
  await entrar(page);
  const barra = await page.locator('.kwt-barra').boundingBox();
  expect(barra!.height).toBeLessThan(52);
  const celula = await linha(page, 'cli:arcelormittal').locator('[data-col=planta]').boundingBox();
  const link = await linha(page, 'cli:arcelormittal').locator('[data-kwt=ficha]').boundingBox();
  expect(link!.x + link!.width).toBeLessThanOrEqual(celula!.x + celula!.width);
  expect(await eap(page, 'cli:arcelormittal')).toBe('1');
  expect(await page.locator('.kwt-rolagem').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await linha(page, 'area:alto-forno').getByRole('button', { name: /Expandir|Recolher/ }).first().click().catch(() => {});
  await page.mouse.move(0, 0);
  const fundo = (id: string) => linha(page, id).locator('[data-col=info]').evaluate(el => getComputedStyle(el).backgroundColor);
  const cabecalho = await page.locator('.kwt-cab [role=columnheader]').first().evaluate(el => getComputedStyle(el).backgroundColor);
  const verde = await page.evaluate(() => { const d = document.createElement('div'); d.style.background = 'var(--green-700)'; document.body.append(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; });
  expect(cabecalho).toBe(verde);
  expect(await fundo('cli:arcelormittal')).toBe('rgb(115, 119, 123)');
  expect(await fundo('area:bssf')).toBe('rgb(255, 255, 255)');
  const filho = await js<string>(page, "S.subareas.find(x=>x.areaId==='area:alto-forno').id");
  if (await linha(page, filho).count()) { await expect.poll(() => fundo(filho)).toBe('rgb(255, 255, 255)'); }
  expect((await linha(page, 'area:bssf').boundingBox())!.height).toBe(24);
  await expect(linha(page, 'cli:arcelormittal').locator('[data-col=planta]')).toContainText('Mapa padrão');
  await expect(linha(page, 'area:sinter').locator('[data-col=planta]')).toHaveText('No mapa');
  await expect(linha(page, 'area:canteiro-kw').locator('[data-col=planta]')).toHaveText('Fora do mapa');
  const larguras = await page.locator('.kwt-cab [role=columnheader]').evaluateAll(l => l.slice(2, -1).map(e => Math.round(e.getBoundingClientRect().width)));
  expect(larguras).toEqual(Array(6).fill(128));
  const peso = (id: string) => linha(page, id).locator('.kwt-texto').evaluate(el => getComputedStyle(el).fontWeight);
  expect([await peso('cli:arcelormittal'), await peso('area:alto-forno'), await peso('area:bssf')]).toEqual(['700', '700', '400']);
  await page.screenshot({ path: 'test-results/tabela.png' });
});

test('criar, rebaixar, desfazer, editar, mover, excluir e persistir', async ({ page, browser }) => {
  await entrar(page);
  page.on('dialog', d => d.accept());
  await botao(page, 'Expandir tudo').click();

  /* criar dentro da área */
  await linha(page, 'area:alto-forno').getByRole('button', { name: 'Nova subárea em ALTO-FORNO' }).click();
  const nome = page.getByLabel('Nome do novo item');
  await nome.fill('Soprador 01');
  await page.getByRole('button', { name: 'Equipamento', exact: true }).click();
  await nome.press('Enter');
  await expect.poll(() => sub(page, 'Soprador 01')).toMatchObject({ areaId: 'area:alto-forno', tipo: 'Equipamento' });
  const id: string = (await sub(page, 'Soprador 01')).id;

  /* rebaixar pelo teclado, desfazer e refazer */
  const antes = await eap(page, id);
  await linha(page, id).locator('[data-col=info]').click();
  await page.keyboard.press('Alt+Shift+ArrowRight');
  await expect.poll(async () => (await sub(page, 'Soprador 01')).paiId).toBeTruthy();
  expect((await eap(page, id)).split('.').length).toBe(antes.split('.').length + 1);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await sub(page, 'Soprador 01')).paiId || '').toBe('');
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await sub(page, 'Soprador 01')).paiId).toBeTruthy();
  await botao(page, 'Elevar nível').click();
  await expect.poll(async () => (await sub(page, 'Soprador 01')).paiId || '').toBe('');

  /* área não pode ser rebaixada: nada muda e aparece o motivo */
  await linha(page, 'area:sinter').locator('[data-col=itens]').click();
  await botao(page, 'Rebaixar nível').click();
  await expect(page.locator('#toast')).toContainText('só pode ficar dentro de um cliente');

  /* edição na célula: nome e tipo */
  await linha(page, id).locator('[data-col=nome] .kwt-texto').dblclick();
  await page.locator('input.kwt-editor').fill('Soprador A');
  await page.keyboard.press('Enter');
  await expect.poll(async () => !!(await sub(page, 'Soprador A'))).toBe(true);
  await linha(page, id).locator('[data-col=tipo]').dblclick();
  await page.locator('select.kwt-editor').selectOption('Ativo');
  await expect.poll(async () => (await sub(page, 'Soprador A')).tipo).toBe('Ativo');
  await linha(page, 'area:sinter').locator('[data-col=grupo]').dblclick();
  await page.locator('input.kwt-editor').fill('Grupo novo');
  await page.keyboard.press('Enter');
  await expect.poll(() => js(page, "by('areas','area:sinter').grupo")).toBe('Grupo novo');

  /* nome repetido é recusado */
  await linha(page, 'area:sinter').locator('[data-col=nome] .kwt-texto').dblclick();
  await page.locator('input.kwt-editor').fill('BSSF');
  await page.keyboard.press('Enter');
  await expect(page.locator('#toast')).toContainText('Já existe uma área');
  await page.keyboard.press('Escape');

  /* arrastar: SINTER para antes da ACIARIA 01 */
  const de = await linha(page, 'area:sinter').locator('.kwt-alca').boundingBox();
  const para = await linha(page, 'area:aciaria-01').boundingBox();
  await page.mouse.move(de!.x + 6, de!.y + 7); await page.mouse.down();
  await page.mouse.move(de!.x + 6, de!.y - 20, { steps: 4 });
  await page.mouse.move(de!.x + 6, para!.y + 4, { steps: 12 }); await page.mouse.up();
  await expect.poll(() => eap(page, 'area:sinter')).toBe('1.1');
  await expect.poll(() => js(page, "by('areas','area:sinter').ordem")).toBe(1);

  /* excluir e desfazer */
  await linha(page, id).locator('[data-col=info]').click();
  await page.keyboard.press('Delete');
  await expect.poll(() => sub(page, 'Soprador A')).toBeNull();
  await botao(page, 'Desfazer').click();
  await expect.poll(async () => !!(await sub(page, 'Soprador A'))).toBe(true);

  /* persistência: outro navegador, mesma conta, recebe pelo servidor */
  await page.waitForTimeout(6000);
  const outro = await browser.newContext({ baseURL: 'http://localhost:54329', serviceWorkers: 'block', viewport: { width: 1660, height: 900 } });
  const p2 = await outro.newPage();
  await entrar(p2);
  await expect.poll(async () => (await sub(p2, 'Soprador A'))?.tipo ?? null, { timeout: 30000 }).toBe('Ativo');
  expect(await js(p2, "by('areas','area:sinter').ordem")).toBe(1);
  await outro.close();
});

test('filtro, nível, menu, colunas, colar, ficha e rotina', async ({ page }) => {
  await entrar(page);
  page.on('dialog', d => d.accept());
  await botao(page, 'Recolher tudo').click();
  await expect(page.locator('.kwt-linha')).toHaveCount(1);
  await page.getByLabel('Expandir até o nível').selectOption('2');
  await expect(linha(page, 'area:bssf')).toBeVisible();

  await page.getByLabel('Pesquisar na tabela').fill('dist. energia');
  await expect(page.locator('.kwt-linha')).toHaveCount(3);
  await page.getByLabel('Pesquisar na tabela').fill('');

  await linha(page, 'area:bssf').click({ button: 'right', position: { x: 600, y: 10 } });
  await expect(page.getByRole('menu')).toBeVisible();
  await page.getByRole('menuitem', { name: 'Mover para baixo' }).click();
  await expect.poll(() => js(page, "by('areas','area:bssf').ordem || 0")).toBeGreaterThan(0);

  /* seleção múltipla */
  await linha(page, 'area:gtp').locator('[data-col=itens]').click();
  await linha(page, 'area:sinter').locator('[data-col=itens]').click({ modifiers: ['Control'] });
  await expect(page.locator('.kwt-linha.sel')).toHaveCount(2);

  /* colar duas linhas, a segunda recuada */
  await linha(page, 'area:bssf').locator('[data-col=itens]').click();
  await page.locator('.kwt-rolagem').evaluate(el => { const d = new DataTransfer(); d.setData('text/plain', 'Colado A\tAtivo\n\tColado B\tEquipamento'); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); });
  await expect.poll(async () => (await sub(page, 'Colado B'))?.paiId ?? null).toBe((await sub(page, 'Colado A'))?.id ?? 'x');

  await botao(page, 'Colunas').click();
  await page.getByRole('dialog').getByRole('checkbox', { name: 'Tipo' }).uncheck();
  await page.getByRole('dialog').getByLabel('Altura das linhas').selectOption('ampla');
  await page.getByRole('button', { name: 'Concluir' }).click();
  await expect(page.locator('.kwt-cab [role=columnheader]', { hasText: /^Tipo$/ })).toHaveCount(0);
  expect((await linha(page, 'area:bssf').boundingBox())!.height).toBe(36);
  await botao(page, 'Colunas').click();
  await page.getByRole('button', { name: 'Restaurar padrão' }).click();
  await page.getByRole('button', { name: 'Concluir' }).click();

  await linha(page, 'cli:arcelormittal').locator('[data-kwt=ficha]').click();
  await expect(page.locator('[data-crudform=clientes]')).toBeVisible();
  await page.getByRole('button', { name: 'Cancelar' }).click();

  await linha(page, 'area:sinter').getByRole('button', { name: /Rotina/ }).click();
  expect(await js(page, "UI.view+' '+UI.rotArea")).toBe('rotinas area:sinter');
});

test('exportar para Excel e importar de volta', async ({ page }) => {
  await entrar(page);
  const mensagens: string[] = [];
  page.on('dialog', d => { mensagens.push(d.message()); d.accept(); });
  const espera = page.waitForEvent('download', { timeout: 45000 });
  await botao(page, 'Exportar').click();
  const arquivo = await (await espera).path();
  await page.locator('[data-kwt=arquivo]').setInputFiles({ name: 'eap.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: (await import('node:fs')).readFileSync(arquivo!) });
  await expect.poll(() => mensagens.length).toBeGreaterThan(0);
  expect(mensagens[0]).toContain('0 registro(s) novo(s)');
  expect(mensagens[0]).toContain('0 linha(s) ignorada(s)');
});

test('volume: 10.000 ativos virtualizados; celular sem sobra lateral', async ({ page }) => {
  await entrar(page);
  const ms = await js<number>(page, `(()=>{ for(let i=0;i<10000;i++) S.subareas.push({id:'carga'+i,areaId:'area:sinter',tipo:'Ativo',nome:'Ativo '+i}); UI.cadTab='estrutura'; const t=performance.now(); render(); return performance.now()-t })()`);
  await page.waitForTimeout(500);
  const t0 = Date.now();
  await botao(page, 'Expandir tudo').click();
  await expect(page.locator('.kwt-rodape')).toContainText('de 10.0');
  const expandir = Date.now() - t0;
  const desenhadas = await page.locator('.kwt-linha').count();
  const t1 = Date.now();
  await page.getByLabel('Pesquisar na tabela').fill('Ativo 9999');
  await expect(linha(page, 'carga9999')).toBeVisible();
  console.log(`10 mil: montar ${ms.toFixed(0)} ms, expandir ${expandir} ms, pesquisar ${Date.now() - t1} ms, ${desenhadas} linhas no DOM`);
  expect(desenhadas).toBeLessThan(80);
  expect(expandir).toBeLessThan(5000);
  await page.getByLabel('Pesquisar na tabela').fill('');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(600);
  expect(await js(page, 'document.documentElement.scrollWidth - innerWidth')).toBeLessThanOrEqual(0);
  await page.locator('.kwt').scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/celular.png' });
  console.log(await page.evaluate(() => [...document.querySelectorAll('.kwt-linha')].slice(0, 4).map(l => { const a = l.querySelector('[data-col=acoes]')!, r = a.getBoundingClientRect(); return `${l.getAttribute('data-id')} acoes x=${Math.round(r.x)} w=${Math.round(r.width)} botoes=${a.querySelectorAll('button').length} linha=${Math.round(l.getBoundingClientRect().width)}`; }).join(' | ')));
});

test.afterAll(() => { expect(erros).toEqual([]); });
