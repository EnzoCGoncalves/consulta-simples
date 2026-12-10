-- Consulta Simples · Clique automático no botão Consultar da Verificação Semi-Manual (configurado na Administração).
-- Rode no Supabase: SQL Editor > New query > cole tudo > Run. Pode rodar de novo sem problema.
-- Sem estas colunas o clique automático funciona com o padrão (ligado, 2 s, ponto 117 × 162), mas o painel não salva.

alter table public.configuracao add column if not exists clique_ligado boolean not null default true;
-- Segundos entre o CNPJ entrar no formulário e o clique.
alter table public.configuracao add column if not exists clique_atraso numeric(3,1) not null default 2
  check (clique_atraso between 1 and 30);
-- Ponto do clique na página da Receita dentro da janela, em pixels a partir do canto de cima à esquerda.
alter table public.configuracao add column if not exists clique_x int not null default 117 check (clique_x between 0 and 2000);
alter table public.configuracao add column if not exists clique_y int not null default 162 check (clique_y between 0 and 2000);

-- Quem lê e quem grava não muda (4-fase2.sql): todo usuário logado lê; só o servidor (/api/admin) grava.

-- Confira: deve aparecer uma linha com true, 2.0, 117 e 162.
select clique_ligado, clique_atraso, clique_x, clique_y from public.configuracao where id = 1;
