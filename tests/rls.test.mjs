// Testa as regras de acesso (RLS) e as funções do banco, num Postgres embutido (PGlite). Rodar: npm test  (na pasta tests/)
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
const db = new PGlite();
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA ') + m); if (!c) process.exitCode = 1; };

// simulação mínima do Supabase
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create table auth.users(id uuid primary key default gen_random_uuid());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
  grant usage on schema auth to authenticated; grant usage on schema public to authenticated, anon;
`);
const MIG = new URL('../supabase/migrations/', import.meta.url);
for (const f of fs.readdirSync(MIG).sort()) await db.exec(fs.readFileSync(new URL(f, MIG), 'utf8'));
ok(true, 'migração aplicada sem erro');

const adm = (await db.query(`insert into auth.users default values returning id`)).rows[0].id;
const op1 = (await db.query(`insert into auth.users default values returning id`)).rows[0].id;
const op2 = (await db.query(`insert into auth.users default values returning id`)).rows[0].id;
await db.exec(`insert into perfis(user_id,matricula,nome,papel,responsavel_id) values
  ('${adm}','admin1','Admin','admin',null),('${op1}','12345','Christian','operador','res:christian'),('${op2}','777','Inativo','operador',null)`);
await db.exec(`update perfis set ativo=false where matricula='777'`);
await db.exec(`insert into historico(fonte,data_iso,planta_total,especialidade,amostrador,situacao_cod,qtde,semana,hora,dia_semana) values
  ('t','2026-03-02','ACIARIA 01','Andaime','Ana','01',5,10,'08:00','SEG'),('t','2026-03-02','ACIARIA 01','Andaime','Ana','06',2,10,'08:00','SEG'),
  ('t','2026-04-10','ALTO-FORNO','Pintura','Bia','01',3,15,'09:00','SEX')`);

async function como(id, sql, params = []) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub','${id ?? ''}',false); set role authenticated;`);
  try { return { r: await db.query(sql, params) }; } catch (e) { return { e: e.message }; }
  finally { await db.exec('reset role'); }
}
const ap = { id: 'ap1', data: '2026-11-26', areaId: 'area:x', efetivo: 10, status: 'aberto' };
const linhas = [{ data: '26/11/2026', data_iso: '2026-11-26', responsavel: 'Christian', area: 'X', efetivo: 10, ordem_etapa: 1, etapa: 'DDS', h_real: 0.25, situacao: '02 – Planejando', minutos: 15, pessoas: 10, pessoa_horas: 2.5, na_base: 'SIM' }];

// operador
let x = await como(op1, `select sync_push($1::jsonb) j`, [JSON.stringify([{ op: 'put', store: 'apontamentos', id: 'ap1', doc: ap, linhas }])]);
ok(x.r && x.r.rows[0].j.aplicados === 1, 'operador grava apontamento: ' + JSON.stringify(x.r?.rows[0].j ?? x.e));
x = await como(op1, `select sync_push($1::jsonb) j`, [JSON.stringify([{ op: 'put', store: 'contratos', id: 'c1', doc: { id: 'c1' } }])]);
ok(x.e && /sem permissao/.test(x.e), 'operador NÃO altera cadastros: ' + x.e);
const push = (quem, o) => como(quem, `select sync_push($1::jsonb) j`, [JSON.stringify([o])]);
const put = (id, extra = {}) => ({ op: 'put', store: 'apontamentos', id, doc: { ...ap, id, ...extra }, linhas });
const del = (id, store = 'apontamentos') => ({ op: 'del', store, id });
await push(adm, put('deOutro', { responsavelId: 'res:outro' }));
x = await push(op1, del('deOutro'));
ok(x.e && /sem permissao/.test(x.e), 'operador NÃO exclui apontamento de outra pessoa: ' + x.e);
await push(adm, put('noMeuNome', { responsavelId: 'res:christian' }));
x = await push(op1, del('noMeuNome'));
ok(x.r, 'operador exclui apontamento no nome do seu responsável ' + (x.e || ''));
await push(op1, put('queCriei', { status: 'aberto' }));
await push(adm, put('queCriei', { status: 'encerrado' }));
x = await push(op1, del('queCriei'));
ok(x.r, 'operador exclui apontamento que criou, mesmo após edição do admin ' + (x.e || ''));
x = await como(adm, `select count(*)::int n from fato where apontamento_id in ('noMeuNome','queCriei')`);
ok(x.r.rows[0].n === 0, 'exclusão do operador limpa o fato');
x = await push(op1, del('nuncaEnviado'));
ok(x.r, 'excluir apontamento que não chegou ao servidor não falha ' + (x.e || ''));
x = await push(op1, del('c1', 'contratos'));
ok(x.e && /sem permissao/.test(x.e), 'operador NÃO exclui cadastros: ' + x.e);
await push(adm, del('deOutro'));
await db.exec(`delete from docs; delete from fato`);
await push(op1, put('ap1'));
x = await como(op1, `select * from fato`);
ok(x.r && x.r.rows.length === 0, 'operador NÃO lê fato (RLS)');
x = await como(op1, `select * from historico`);
ok(x.r && x.r.rows.length === 0, 'operador NÃO lê histórico (RLS)');
x = await como(op1, `select resumo_hist() j`);
ok(x.e && /acesso negado/.test(x.e), 'operador NÃO chama resumo_hist: ' + x.e);
x = await como(op1, `select * from perfis`);
ok(x.r && x.r.rows.length === 1 && x.r.rows[0].matricula === '12345', 'operador vê só o próprio perfil');
x = await como(op1, `select meu_perfil() j`);
ok(x.r.rows[0].j.responsavel_id === 'res:christian', 'meu_perfil devolve responsável');
x = await como(op1, `insert into docs(store,id,data) values('areas','z','{}')`);
ok(x.e, 'escrita direta em docs é negada: ' + x.e);

// conta inativa e anônimo
x = await como(op2, `select sync_pull(0) j`);
ok(x.e && /acesso negado/.test(x.e), 'conta desativada perde o acesso: ' + x.e);
x = await como(op2, `select sync_push('[]') j`);
ok(x.e && /acesso negado/.test(x.e), 'conta desativada não grava');
x = await como(null, `select sync_pull(0) j`);
ok(x.e, 'sem login (sub vazio) é negado: ' + x.e);
await db.exec(`reset role; set role anon;`);
try { await db.query(`select sync_pull(0)`); ok(false, 'anon chamou sync_pull'); } catch (e) { ok(/permission denied/.test(e.message), 'anon sem permissão de execução: ' + e.message); }
await db.exec('reset role');

// admin
x = await como(adm, `select sync_push($1::jsonb) j`, [JSON.stringify([
  { op: 'put', store: 'clientes', id: 'cli:a', doc: { id: 'cli:a', nome: 'A' } },
  { op: 'put', store: 'contratos', id: 'ctr:a', doc: { id: 'ctr:a', numero: '1 - X', unidade: 'CAPEX' } }])]);
ok(x.r && x.r.rows[0].j.aplicados === 2, 'admin grava cadastros');
x = await como(adm, `select sync_push($1::jsonb) j`, [JSON.stringify([{ op: 'put', store: 'areas', id: 'a', doc: { id: 'outro' } }])]);
ok(x.e && /documento invalido/.test(x.e), 'doc.id diferente do id é recusado');
x = await como(adm, `select sync_push($1::jsonb) j`, [JSON.stringify([{ op: 'put', store: 'inexistente', id: 'a', doc: { id: 'a' } }])]);
ok(x.e, 'store inválido é recusado: ' + x.e);
x = await como(adm, `select count(*)::int n from fato where apontamento_id='ap1'`);
ok(x.r.rows[0].n === 1, 'fato gravou a linha do apontamento');
x = await como(op1, `select sync_pull(0) j`);
const ch = x.r.rows[0].j.changes;
ok(ch.length === 3 && x.r.rows[0].j.rev >= 3, 'operador baixa tudo (3 docs), rev=' + x.r.rows[0].j.rev);
const rev0 = x.r.rows[0].j.rev;
x = await como(op1, `select sync_pull($1::bigint) j`, [rev0]);
ok(x.r.rows[0].j.changes.length === 0, 'pull incremental sem novidades');
x = await como(adm, `select sync_push($1::jsonb) j`, [JSON.stringify([{ op: 'del', store: 'apontamentos', id: 'ap1' }])]);
ok(x.r && x.r.rows[0].j.aplicados === 1, 'admin exclui apontamento');
x = await como(op1, `select sync_pull($1::bigint) j`, [rev0]);
ok(x.r.rows[0].j.changes.length === 1 && x.r.rows[0].j.changes[0].deleted === true, 'exclusão chega ao operador como deleted');
x = await como(adm, `select count(*)::int n from fato`);
ok(x.r.rows[0].n === 0, 'exclusão limpa o fato');
x = await como(op1, `select sync_pull(0, '2026-12-01') j`);
ok(!x.r.rows[0].j.changes.some(c => c.store === 'apontamentos' && !c.deleted), 'corte de data não devolve apontamentos antigos');

// histórico
x = await como(adm, `select resumo_hist() j`);
let j = x.r?.rows[0].j;
ok(j && j.linhas === 3 && Number(j.pessoas) === 10 && j.inicio === '2026-03-02', 'resumo_hist totais: ' + JSON.stringify(j && [j.linhas, j.pessoas, j.inicio, j.fim]));
const q01 = j.situacao.find(s=>s.cod==='01'); ok(j.situacao.length === 2 && Number(q01.q) === 8 && j.mes.length === 3 && j.opcoes.plantas.length === 2 && j.opcoes.amostradores.join() === 'Ana,Bia', 'resumo_hist dimensões e opções (situação 01 = 8 pessoas)');
x = await como(adm, `select resumo_hist(array['ALTO-FORNO'], '2026-04-01', null, null, null) j`);
ok(x.r.rows[0].j.linhas === 1 && Number(x.r.rows[0].j.pessoas) === 3, 'resumo_hist com filtros');
x = await como(adm, `select resumo_hist(null,null,null,'x'' or 1=1 --',null) j`);
ok(x.r && x.r.rows[0].j.linhas === 0, 'resumo_hist resiste a injeção de SQL');
x = await como(adm, `select backup_json() j`);
ok(x.r.rows[0].j.dados.clientes.length === 1 && x.r.rows[0].j.dados.apontamentos.length === 0, 'backup_json');
x = await como(adm, `select count(*)::int n from perfis`);
ok(x.r.rows[0].n === 3, 'admin vê todos os perfis');
console.log(process.exitCode ? '\nHÁ FALHAS' : '\nTODOS OS TESTES PASSARAM');
