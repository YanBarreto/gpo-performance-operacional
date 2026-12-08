-- GPO · Performance Operacional — o operador edita os próprios apontamentos (15/12/2026).
--
-- O app de campo já abre o apontamento para edição, mas o sync_push só conferia a autoria na
-- EXCLUSÃO: no put, um operador conseguia sobrescrever o apontamento de outro. Agora o put sobre
-- um apontamento existente exige a mesma autoria da exclusão (criou, ou está no nome do seu
-- responsável). Administrador segue sem restrição.

create or replace function public.sync_push(p_ops jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_pap text := public.papel_atual();
  v_nome text; v_resp text; v_antes jsonb; op jsonb; st text; i text; tp text; doc jsonb; n int := 0;
begin
  if v_pap is null then raise exception 'acesso negado' using errcode = '42501'; end if;
  if p_ops is null or jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) > 500 then
    raise exception 'lista de operacoes invalida' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(7770001);          -- serializa: as revisões saem na ordem em que são confirmadas
  select nome, responsavel_id into v_nome, v_resp from public.perfis where user_id = auth.uid();
  -- painel no modo local: não há conta em perfis; a API diz quem está gravando em gpo.usuario
  if v_nome is null then v_nome := nullif(current_setting('gpo.usuario', true), ''); end if;
  for op in select * from jsonb_array_elements(p_ops) loop
    st := op->>'store'; i := op->>'id'; tp := op->>'op';
    if st is null or i is null or length(i) not between 1 and 120 then
      raise exception 'operacao invalida' using errcode = '22023';
    end if;
    if v_pap <> 'admin' and st <> 'apontamentos' then
      raise exception 'sem permissao para alterar %', st using errcode = '42501';
    end if;
    if tp = 'put' then
      doc := op->'doc';
      if doc is null or jsonb_typeof(doc) <> 'object' or doc->>'id' is distinct from i then
        raise exception 'documento invalido' using errcode = '22023';
      end if;
      -- operador edita só o que ele criou ou o que está no nome do seu responsável (mesma regra da exclusão);
      -- apontamento excluído ou inexistente não conta: o id é livre para um registro novo
      if v_pap <> 'admin' and exists (
           select 1 from public.docs d where d.store = st and d.id = i and not d.deleted
             and not coalesce(d.criado_por = auth.uid() or d.data->>'responsavelId' = v_resp, false)) then
        raise exception 'sem permissao para editar' using errcode = '42501';
      end if;
      insert into public.docs(store, id, data, rev, deleted, atualizado, usuario, criado_por)
      values (st, i, doc, nextval('public.docs_rev_seq'), false, now(), v_nome, auth.uid())
      on conflict (store, id) do update
        set data = excluded.data, rev = excluded.rev, deleted = false, atualizado = excluded.atualizado, usuario = excluded.usuario;
      if st = 'apontamentos' then perform public.fato_gravar(i, op->'linhas'); end if;
      insert into public.auditoria(usuario, acao, store, doc_id, doc) values (v_nome, 'put', st, i, doc);
    elsif tp = 'del' then
      -- operador (só chega aqui com apontamentos): exclui o que ele criou ou o que está no nome do seu responsável
      if v_pap <> 'admin' and exists (
           select 1 from public.docs d where d.store = st and d.id = i and not d.deleted
             and not coalesce(d.criado_por = auth.uid() or d.data->>'responsavelId' = v_resp, false)) then
        raise exception 'sem permissao para excluir' using errcode = '42501';
      end if;
      select d.data into v_antes from public.docs d where d.store = st and d.id = i;
      insert into public.docs(store, id, data, rev, deleted, atualizado, usuario)
      values (st, i, null, nextval('public.docs_rev_seq'), true, now(), v_nome)
      on conflict (store, id) do update
        set data = null, rev = excluded.rev, deleted = true, atualizado = excluded.atualizado, usuario = excluded.usuario;
      if st = 'apontamentos' then delete from public.fato where apontamento_id = i; end if;
      insert into public.auditoria(usuario, acao, store, doc_id, doc) values (v_nome, 'del', st, i, v_antes);
    else
      raise exception 'operacao desconhecida' using errcode = '22023';
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('rev', (select coalesce(max(rev), 0) from public.docs), 'aplicados', n);
end $$;
