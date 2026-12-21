# Como configurar o login (uma vez só)

Esta pasta não vai para o site (está no `.vercelignore`).

## 1. Supabase

1. Crie o projeto em supabase.com. Região: **South America (São Paulo)**. Guarde a senha do banco.
2. **Desligue o cadastro aberto**: em Authentication, nas configurações de login (Sign In / Providers), desmarque **Allow new users to sign up**. Assim só o administrador cria contas.
3. Ainda em Authentication, no provedor **Email**, coloque o tamanho mínimo da senha em **8**.
4. **SQL Editor > New query**: cole o conteúdo de `1-tabelas.sql` e clique em **Run**.
5. **Authentication > Users > Add user > Create new user**: o seu e-mail e uma senha forte, com **Auto Confirm User** marcado.
6. **SQL Editor**: cole `2-administrador.sql`, troque `COLOQUE-O-SEU-EMAIL-AQUI` pelo e-mail do passo 5 e clique em **Run**.
7. **SQL Editor**: rode `3-permissoes.sql`, depois `4-fase2.sql` (lista de fornecedores, resultados salvos e datas de vencimento), `5-fase3.sql` (data de "acesso até" e registro de uso), `6-renovacao.sql` (registro da renovação automática), `7-clique-automatico.sql` (clique no Consultar), `8-admin-nas-empresas.sql` (o administrador trabalha nas empresas clientes com o próprio login), `9-arquivos-na-conta.sql` (os arquivos enviados ficam na conta da empresa e abrem em qualquer computador) e `10-matriz-e-filiais.sql` (empresas unidas como matriz e filiais). Cada um, uma vez só.

## 2. Chaves

Em **Project Settings**, pegue:

| O quê | Onde vai |
|---|---|
| Project URL (`https://xxxx.supabase.co`) | `js/config.js` (`url`) e na Vercel (`SUPABASE_URL`) |
| Chave **publishable** (`sb_publishable_...`) ou **anon** | `js/config.js` (`chave`) |
| Chave **secret** (`sb_secret_...`) ou **service_role** | **Só** na Vercel (`SUPABASE_SECRET_KEY`). Nunca no código. |

## 3. Vercel

Em **Settings > Environment Variables**, crie `SUPABASE_URL` e `SUPABASE_SECRET_KEY` (Production e Preview). Depois faça um novo deploy.

### Renovação automática

Nas datas de vencimento do Simples e SIMEI (Administração), o site consulta de novo, sozinho, o Simples Nacional e o SIMEI de todos os fornecedores (aba Fornecedores) das empresas ativas. Nos outros dias, não consulta nada. Quem chama é a **Vercel Cron** (arquivo `vercel.json`): `/api/renovar` de hora em hora, das 6h às 20h de Brasília (no plano gratuito, cada horário pode atrasar até 1 hora). Fora das datas, a chamada só lê as datas e para. Cada rodada dura até 5 minutos; o que não couber fica para a rodada seguinte do mesmo dia. Quem falhar é tentado até 3 vezes no dia; depois fica pendente (o cliente ainda pode consultar na aba Fornecedores).

1. Em **Settings > Environment Variables**, crie `CRON_SECRET` (Production) com um texto aleatório de pelo menos 32 letras e números (gere num gerenciador de senhas). A Vercel manda esse valor a cada chamada; sem ele, `/api/renovar` recusa.
2. Faça um novo deploy. A Cron **só roda no site publicado** (Production), nunca no preview.
3. Para testar antes (inclusive no preview, e em qualquer dia): aba **Administração > Renovação automática > Renovar agora**.
4. Em **Settings > Cron Jobs** da Vercel aparecem os horários e o histórico de cada chamada.

IBS e CBS não são renovados sozinhos: a Consulta Optantes da Receita tem captcha e continua na Verificação Automática. As planilhas da Consulta em lote também não, porque não ficam salvas.

## 4. Teste

Abra o site: deve aparecer a tela de login. Entre com o usuário do passo 5 e abra a aba **Administração**.

## Se precisar

- **Outro administrador**: crie o usuário pelo painel e, no SQL Editor, rode
  `update public.perfis set papel = 'admin' where email = 'email@dela.com';`
  (o usuário precisa ser da empresa Foxcont).
- **Esqueceu a senha do administrador**: Authentication > Users > (usuário) > Send password recovery, ou crie outro usuário e repita o passo 6 com ele.
- **A chave secreta vazou**: gere outra em Project Settings > API Keys, troque na Vercel e apague a antiga.
- **Adiantar o trabalho de uma empresa**: na Administração, abra a empresa e clique em **Entrar nesta empresa** (ou escolha a empresa no topo do site). Você trabalha nela com o seu login, sem senha nova; o que consultar fica salvo para ela. Para voltar, use **Voltar para** na faixa amarela do topo. Precisa do `8-admin-nas-empresas.sql`.
- **Carregar relatórios prontos em várias empresas**: na Administração, no quadro "Carregar relatórios prontos", envie os relatórios de fornecedores que o site já gerou (.xlsx) e escolha a empresa de cada um. Os resultados vão para o banco de cada empresa, sem consultar de novo. Também precisa do `8-admin-nas-empresas.sql`.
- **Matriz e filiais**: na Administração, abra a filial e, em "Matriz e filiais", escolha de qual empresa ela é filial (a empresa com a mesma raiz de CNPJ aparece sugerida) e clique em Salvar. Os usuários da matriz passam a ver as filiais (o nome da empresa no topo vira uma lista), trabalham nelas e veem o resultado de cada uma e o total do grupo em Entradas e Faturamento e no Painel. O usuário de uma filial continua vendo só a filial. Os resultados da Consulta em lote valem para o grupo todo. Cada empresa envia os próprios relatórios. Precisa do `10-matriz-e-filiais.sql`.
- **Mudar as datas de vencimento dos resultados salvos**: na aba Administração, no quadro "Vencimento dos resultados salvos".
