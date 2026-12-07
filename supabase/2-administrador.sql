-- Transforma o seu usuário no administrador da Foxcont. Pode rodar de novo sem duplicar nada.
-- Antes: crie o usuário em Authentication > Users > Add user > Create new user
-- (marque "Auto Confirm User"). Depois troque o e-mail abaixo e rode no SQL Editor.

do $$
declare
  v_email text := lower(btrim('COLOQUE-O-SEU-EMAIL-AQUI'));
  v_usuario uuid;
  v_empresa uuid;
begin
  select id into v_usuario from auth.users where lower(email) = v_email;
  if v_usuario is null then
    raise exception 'Nao achei o usuario % em Authentication > Users.', v_email;
  end if;

  -- usa a empresa Foxcont que já existir; senão, cria
  select empresa_id into v_empresa from public.perfis where id = v_usuario;
  if v_empresa is null then
    select id into v_empresa from public.empresas where nome = 'Foxcont Contabilidade' order by criada_em limit 1;
  end if;
  if v_empresa is null then
    insert into public.empresas (nome) values ('Foxcont Contabilidade') returning id into v_empresa;
  end if;
  update public.empresas set ativa = true where id = v_empresa;

  insert into public.perfis (id, empresa_id, nome, email, papel, trocar_senha)
  values (v_usuario, v_empresa, 'Administrador Foxcont', v_email, 'admin', false)
  on conflict (id) do update set empresa_id = excluded.empresa_id, papel = 'admin', trocar_senha = false;
end $$;

-- Confira: o seu e-mail deve aparecer com papel "admin", empresa "Foxcont Contabilidade" e ativa "true".
select u.email, p.papel, e.nome as empresa, e.ativa
from auth.users u
left join public.perfis p on p.id = u.id
left join public.empresas e on e.id = p.empresa_id
order by u.email;
