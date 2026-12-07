-- Libera as tabelas para a chave secreta (service_role), usada só pela função /api/admin da Vercel.
-- Necessário em projetos novos do Supabase que não liberam tabelas novas automaticamente.
-- Pode rodar mais de uma vez.

grant usage on schema public to service_role;
grant select, insert, update, delete on public.empresas, public.perfis to service_role;

-- Confira: devem aparecer service_role com DELETE, INSERT, SELECT e UPDATE nas duas tabelas,
-- e authenticated só com SELECT.
select table_name as tabela, grantee as quem, string_agg(privilege_type, ', ' order by privilege_type) as pode
from information_schema.role_table_grants
where table_schema = 'public' and table_name in ('empresas', 'perfis') and grantee in ('anon', 'authenticated', 'service_role')
group by table_name, grantee
order by table_name, grantee;
