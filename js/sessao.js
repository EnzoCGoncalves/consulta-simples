/*
 * Login e sessão (Supabase), usado por todas as páginas.
 * Página com <html data-exigir="usuario"> (ou "admin") só aparece depois de conferir o login.
 * Quem protege os dados de verdade são as regras do banco (RLS) e a função /api/admin.
 */
(function () {
  'use strict';

  const cfg = window.CONFIG_SUPABASE || {};
  const PAGINAS = ['index.html', 'fornecedores.html', 'downloads.html', 'admin.html'];

  /** A chave secreta nunca pode ficar no site. */
  function chaveSecreta(chave) {
    if (/^sb_secret_/i.test(chave)) return true;
    try {
      const carga = JSON.parse(atob(chave.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      return carga.role === 'service_role';
    } catch (e) {
      return false;
    }
  }

  /** '' se está tudo certo; senão o motivo (as mensagens ficam em login.js). */
  function problemaConfig() {
    if (!window.supabase || typeof window.supabase.createClient !== 'function') return 'biblioteca';
    if (!/^https:\/\/[^\s/]+\/?$/i.test(cfg.url || '') || !cfg.chave) return 'config';
    if (chaveSecreta(cfg.chave)) return 'chave-secreta';
    return '';
  }

  let cliente = null;
  function obterCliente() {
    if (!cliente) {
      cliente = window.supabase.createClient(cfg.url.replace(/\/$/, ''), cfg.chave, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'consultaSimples:sessao' },
      });
    }
    return cliente;
  }

  /** { perfil, sessao } com a empresa junto, ou { motivo } quando não dá para entrar. */
  async function carregarPerfil() {
    const problema = problemaConfig();
    if (problema) return { motivo: problema };
    const sb = obterCliente();
    const { data } = await sb.auth.getSession();
    const sessao = data && data.session;
    if (!sessao) return { motivo: 'sem-sessao' };
    const { data: perfil, error, status } = await sb
      .from('perfis')
      .select('id, nome, email, papel, trocar_senha, empresa:empresas(id, nome, cnpj, ativa)')
      .eq('id', sessao.user.id)
      .maybeSingle();
    if (error) return { motivo: status === 401 ? 'sem-sessao' : 'erro' };
    if (!perfil || !perfil.empresa) return { motivo: 'sem-acesso' };
    if (!perfil.empresa.ativa) return { motivo: 'suspensa' };
    return { perfil, sessao };
  }

  async function sair() {
    try {
      await obterCliente().auth.signOut({ scope: 'local' });
    } catch (e) {
      // sem internet: a sessão guardada neste navegador é apagada mesmo assim
    }
  }

  function irParaLogin(motivo) {
    const pagina = location.pathname.split('/').pop() || 'index.html';
    const p = new URLSearchParams();
    if (PAGINAS.includes(pagina)) p.set('volta', pagina);
    if (motivo && motivo !== 'sem-sessao') p.set('motivo', motivo);
    const q = p.toString();
    location.replace(`login.html${q ? `?${q}` : ''}`);
  }

  /** Nome da empresa e do usuário no topo, botão Sair e a aba Administração para o admin. */
  function mostrarSessao(perfil) {
    const caixa = document.getElementById('sessao');
    if (caixa) {
      const rotulo = document.createElement('span');
      rotulo.className = 'oculto';
      rotulo.textContent = 'Empresa conectada: ';
      const empresa = document.createElement('span');
      empresa.className = 'sessao-empresa';
      empresa.textContent = perfil.empresa.nome;
      const usuario = document.createElement('span');
      usuario.className = 'sessao-usuario';
      usuario.textContent = perfil.nome;
      const botao = document.createElement('button');
      botao.type = 'button';
      botao.className = 'link-botao';
      botao.textContent = 'Sair';
      botao.addEventListener('click', async () => {
        botao.disabled = true;
        await sair();
        irParaLogin('saiu');
      });
      caixa.replaceChildren(rotulo, empresa, usuario, botao);
      caixa.hidden = false;
    }
    const nav = document.querySelector('nav.abas');
    if (perfil.papel === 'admin' && nav && !nav.querySelector('a[href="admin.html"]')) {
      const a = document.createElement('a');
      a.href = 'admin.html';
      a.textContent = 'Administração';
      nav.appendChild(a);
    }
  }

  /** Confere o login antes de mostrar a página. Devolve { perfil, sessao }, ou nada se mandou para o login. */
  async function exigir(soAdmin) {
    let r;
    try {
      r = await carregarPerfil();
    } catch (e) {
      r = { motivo: 'erro' };
    }
    if (!r.perfil) {
      if (r.motivo === 'sem-acesso' || r.motivo === 'suspensa') await sair();
      return irParaLogin(r.motivo);
    }
    if (r.perfil.trocar_senha) return irParaLogin('trocar');
    if (soAdmin && r.perfil.papel !== 'admin') return location.replace('index.html');
    mostrarSessao(r.perfil);
    // Saiu em outra aba ou a sessão foi encerrada no servidor: volta para o login.
    obterCliente().auth.onAuthStateChange((evento) => {
      if (evento === 'SIGNED_OUT') irParaLogin('saiu');
    });
    document.documentElement.classList.remove('carregando');
    return r;
  }

  const nivel = document.documentElement.dataset.exigir;
  window.Sessao = { PAGINAS, problemaConfig, obterCliente, carregarPerfil, sair, pronto: null };
  window.Sessao.pronto = nivel ? exigir(nivel === 'admin') : Promise.resolve(null);
})();
