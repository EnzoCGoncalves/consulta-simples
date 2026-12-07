-- Transforma o seu usuário no administrador da Foxcont. Rode uma vez só.
-- Antes: crie o usuário em Authentication > Users > Add user > Create new user
-- (marque "Auto Confirm User"). Depois troque o e-mail abaixo e rode no SQL Editor.

do $$
declare
  v_email text := lower(btrim('COLOQUE-O-SEU-EMAIL-AQUI'));
  v_usuario uuid;
  v_empresa uuid;
begin
  select id into v_usuario from auth.users where email = v_email;
  if v_usuario is null then
    raise exception 'Nao achei o usuario % em Authentication > Users.', v_email;
  end if;

  insert into public.empresas (nome) values ('Foxcont Contabilidade') returning id into v_empresa;

  insert into public.perfis (id, empresa_id, nome, email, papel, trocar_senha)
  values (v_usuario, v_empresa, 'Administrador Foxcont', v_email, 'admin', false);
end $$;
