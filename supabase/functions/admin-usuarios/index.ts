// Edge Function "admin-usuarios": o painel chama esta função para criar, alterar, desativar e excluir contas.
// Só quem é administrador ATIVO (tabela perfis) consegue usá-la. A chave service_role fica aqui no servidor e nunca vai ao navegador.
//
// Corpo (JSON):  { op: 'list' }
//                { op: 'set', matricula, nome, responsavelId?, papel?: 'operador'|'admin', ativo?: boolean, senha? }
//                { op: 'del', matricula }
// Resposta: { usuarios: [{ matricula, nome, papel, ativo, responsavelId }] }   |   { erro: '...' } com status 4xx
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const DOMINIO = Deno.env.get('EMAIL_DOMINIO') ?? 'gpo.kwbrasil.com.br';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const resp = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function lista() {
  const { data, error } = await admin.from('perfis').select('matricula,nome,papel,ativo,responsavel_id').order('nome');
  if (error) throw new Error(error.message);
  return (data ?? []).map((p) => ({ matricula: p.matricula, nome: p.nome, papel: p.papel, ativo: p.ativo, responsavelId: p.responsavel_id ?? '' }));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return resp(204, '');
  if (req.method !== 'POST') return resp(405, { erro: 'metodo nao permitido' });
  try {
    // 1) quem chama precisa ser administrador ativo
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
    const { data: u, error: eu } = await admin.auth.getUser(jwt);
    if (eu || !u?.user) return resp(401, { erro: 'sessao invalida' });
    const { data: eu2 } = await admin.from('perfis').select('papel,ativo').eq('user_id', u.user.id).maybeSingle();
    if (!eu2 || !eu2.ativo || eu2.papel !== 'admin') return resp(403, { erro: 'acesso negado' });
    const eu_id = u.user.id;

    const d = await req.json().catch(() => ({}));
    if (d.op === 'list') return resp(200, { usuarios: await lista() });

    const mat = String(d.matricula ?? '').trim();
    if (!/^[A-Za-z0-9._-]{3,30}$/.test(mat)) return resp(400, { erro: 'matricula invalida (3 a 30 caracteres: letras, numeros, ponto, hifen)' });
    const { data: alvo } = await admin.from('perfis').select('user_id').eq('matricula', mat).maybeSingle();

    if (d.op === 'del') {
      if (alvo?.user_id === eu_id) return resp(400, { erro: 'voce nao pode excluir a propria conta' });
      if (alvo) {
        const { error } = await admin.auth.admin.deleteUser(alvo.user_id);   // perfis sai junto (on delete cascade)
        if (error) return resp(400, { erro: error.message });
      }
      return resp(200, { usuarios: await lista() });
    }

    if (d.op !== 'set') return resp(400, { erro: 'operacao desconhecida' });
    const nome = String(d.nome ?? '').trim().slice(0, 120);
    const senha = String(d.senha ?? '');
    const papel = d.papel === 'admin' ? 'admin' : 'operador';
    const ativo = d.ativo !== false;
    if (!nome) return resp(400, { erro: 'nome obrigatorio' });
    if (senha && senha.length < 6) return resp(400, { erro: 'a senha precisa ter ao menos 6 caracteres' });
    if (alvo?.user_id === eu_id && (!ativo || papel !== 'admin')) return resp(400, { erro: 'voce nao pode desativar nem rebaixar a propria conta' });
    const responsavelId = d.responsavelId ? String(d.responsavelId).slice(0, 120) : null;
    const email = `${mat.toLowerCase()}@${DOMINIO}`;

    if (!alvo) {
      if (!senha) return resp(400, { erro: 'informe a senha do novo usuario' });
      const { data: novo, error } = await admin.auth.admin.createUser({ email, password: senha, email_confirm: true });
      if (error || !novo?.user) return resp(400, { erro: error?.message ?? 'nao foi possivel criar a conta' });
      const { error: ep } = await admin.from('perfis').insert({ user_id: novo.user.id, matricula: mat, nome, responsavel_id: responsavelId, papel, ativo });
      if (ep) { await admin.auth.admin.deleteUser(novo.user.id); return resp(400, { erro: ep.message }); }
      if (!ativo) await admin.auth.admin.updateUserById(novo.user.id, { ban_duration: '876000h' });
    } else {
      const att: Record<string, unknown> = { ban_duration: ativo ? 'none' : '876000h' };   // banida = não consegue entrar nem renovar a sessão
      if (senha) att.password = senha;
      const { error } = await admin.auth.admin.updateUserById(alvo.user_id, att);
      if (error) return resp(400, { erro: error.message });
      const { error: ep } = await admin.from('perfis').update({ nome, responsavel_id: responsavelId, papel, ativo }).eq('user_id', alvo.user_id);
      if (ep) return resp(400, { erro: ep.message });
    }
    return resp(200, { usuarios: await lista() });
  } catch (e) {
    return resp(500, { erro: String((e as Error).message ?? e) });
  }
});
