/*
 * Login e sessão (Supabase), usado por todas as páginas.
 * Página com <html data-exigir="usuario"> (ou "admin") só aparece depois de conferir o login.
 * Quem protege os dados de verdade são as regras do banco (RLS) e a função /api/admin.
 */
(function () {
  'use strict';

  const cfg = window.CONFIG_SUPABASE || {};
  /** Páginas que pedem o login e para onde voltar depois dele: as abas abrem dentro de index.html (js/abas.js). */
  const VOLTA = {
    'index.html': 'index.html',
    'consulta.html': 'index.html',
    'fornecedores.html': 'index.html', // a aba Fornecedores saiu: vai para a Consulta em lote
    'movimentacao.html': 'index.html#movimentacao',
    'painel.html': 'index.html#painel',
    'admin.html': 'index.html#admin',
  };

  /** Dentro da moldura das abas, quem troca de página é a moldura inteira, e não só a aba. */
  function janelaPrincipal() {
    try {
      if (window.top !== window && window.top.location.origin === location.origin) return window.top;
    } catch (e) {
      // moldura de outro endereço: troca só esta página
    }
    return window;
  }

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

  const doisDigitos = (n) => String(n).padStart(2, '0');
  /** Hoje (AAAA-MM-DD), pelo relógio do computador. */
  function hoje() {
    const d = new Date();
    return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
  }
  const paraBR = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  /** Dias até o último dia de acesso (0 = hoje é o último; negativo = já acabou). */
  const diasAte = (iso) => Math.round((Date.parse(`${iso}T12:00:00`) - Date.parse(`${hoje()}T12:00:00`)) / 86400000);

  const CAMPOS_PERFIL = 'id, nome, email, papel, trocar_senha, empresa:empresas(id, nome, cnpj, ativa, ativa_ate)';
  const CAMPOS_PERFIL_ANTIGOS = 'id, nome, email, papel, trocar_senha, empresa:empresas(id, nome, cnpj, ativa)'; // antes de 5-fase3.sql

  /** { perfil, sessao } com a empresa junto, ou { motivo } quando não dá para entrar ({ motivo: 'vencida', ate } se o acesso acabou). */
  async function carregarPerfil() {
    const problema = problemaConfig();
    if (problema) return { motivo: problema };
    const sb = obterCliente();
    const { data } = await sb.auth.getSession();
    const sessao = data && data.session;
    if (!sessao) return { motivo: 'sem-sessao' };
    const buscar = (campos) => sb.from('perfis').select(campos).eq('id', sessao.user.id).maybeSingle();
    let r = await buscar(CAMPOS_PERFIL);
    if (r.error && r.error.code === '42703') r = await buscar(CAMPOS_PERFIL_ANTIGOS); // coluna ativa_ate ainda não existe
    const { data: perfil, error, status } = r;
    if (error) return { motivo: status === 401 ? 'sem-sessao' : 'erro' };
    if (!perfil || !perfil.empresa) return { motivo: 'sem-acesso' };
    if (!perfil.empresa.ativa) return { motivo: 'suspensa' };
    const ate = perfil.empresa.ativa_ate;
    if (ate && perfil.papel !== 'admin' && diasAte(ate) < 0) return { motivo: 'vencida', ate };
    return { perfil, sessao };
  }

  /**
   * Registra o uso (entrada, consulta, verificação na Receita) para o painel do administrador.
   * Nunca atrapalha quem está usando: se falhar, só fica de fora do registro.
   */
  async function registrarUso(perfil, tipo, dados) {
    try {
      const d = dados || {};
      const n = (v) => Math.max(0, Math.min(100000, Math.round(Number(v) || 0)));
      const { error } = await obterCliente()
        .from('uso')
        .insert({
          empresa_id: perfil.empresa.id,
          usuario_id: perfil.id,
          tipo,
          pagina: d.pagina || '',
          consultados: n(d.consultados),
          reaproveitados: n(d.reaproveitados),
          falhas: n(d.falhas),
        });
      if (error) throw error;
    } catch (e) {
      console.warn('Uso não registrado:', e);
    }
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
    if (Object.prototype.hasOwnProperty.call(VOLTA, pagina)) p.set('volta', pagina);
    if (motivo && motivo !== 'sem-sessao') p.set('motivo', motivo);
    const q = p.toString();
    janelaPrincipal().location.replace(`login.html${q ? `?${q}` : ''}`);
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
    // Faltando 7 dias ou menos para acabar o acesso: aviso no topo.
    const ate = perfil.empresa.ativa_ate;
    const faltam = ate ? diasAte(ate) : -1;
    const topo = document.querySelector('header.topo .conteudo');
    if (ate && faltam >= 0 && faltam <= 7 && topo && !document.getElementById('avisoAcesso')) {
      const aviso = document.createElement('p');
      aviso.id = 'avisoAcesso';
      aviso.className = 'aviso-acesso';
      aviso.setAttribute('role', 'status');
      const quando = faltam === 0 ? 'termina hoje' : `vai até ${paraBR(ate)} (${faltam === 1 ? 'falta 1 dia' : `faltam ${faltam} dias`})`;
      aviso.textContent = `O acesso da sua empresa ${quando}. Fale com a Foxcont para renovar.`;
      topo.insertBefore(aviso, topo.children[1] || null);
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
      if (r.motivo === 'sem-acesso' || r.motivo === 'suspensa' || r.motivo === 'vencida') await sair();
      return irParaLogin(r.motivo);
    }
    if (r.perfil.trocar_senha) return irParaLogin('trocar');
    if (soAdmin && r.perfil.papel !== 'admin') return janelaPrincipal().location.replace('index.html');
    mostrarSessao(r.perfil);
    // Saiu em outra aba ou a sessão foi encerrada no servidor: volta para o login.
    obterCliente().auth.onAuthStateChange((evento) => {
      if (evento === 'SIGNED_OUT') irParaLogin('saiu');
    });
    document.documentElement.classList.remove('carregando');
    return r;
  }

  const nivel = document.documentElement.dataset.exigir;
  window.Sessao = { VOLTA, problemaConfig, obterCliente, carregarPerfil, registrarUso, sair, irParaLogin, paraBR, pronto: null };
  window.Sessao.pronto = nivel ? exigir(nivel === 'admin') : Promise.resolve(null);
})();
