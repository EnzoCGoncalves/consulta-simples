/*
 * Login e sessão (Supabase), usado por todas as páginas.
 * Página com <html data-exigir="usuario"> (ou "admin") só aparece depois de conferir o login.
 * Quem protege os dados de verdade são as regras do banco (RLS) e a função /api/admin.
 *
 * O administrador trabalha em qualquer empresa com o próprio login, sem senha nova: escolhe a empresa no topo (ou em
 * "Entrar nesta empresa", na Administração) e o site inteiro passa a usar os dados dela. A escolha fica neste
 * navegador até ele voltar para a própria empresa ou sair. O banco só deixa por causa de supabase/8-admin-nas-empresas.sql.
 * Do mesmo jeito, o usuário de uma matriz trabalha nas filiais dela (supabase/10-matriz-e-filiais.sql).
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

  /*
   * Empresa em que o administrador está trabalhando ('' = a própria). Cada guia do navegador fica com a sua
   * (sessionStorage, que as abas do site dentro da guia dividem): trocar de empresa numa guia não muda a outra, nem as
   * abas que ainda vão abrir nela. A última escolha fica também no navegador (localStorage): uma guia nova começa nela.
   */
  const CHAVE_TRABALHO = 'consultaSimples:trabalharEm';
  function lerTrabalho() {
    try {
      const daGuia = sessionStorage.getItem(CHAVE_TRABALHO);
      if (daGuia !== null) return daGuia;
      const ultima = localStorage.getItem(CHAVE_TRABALHO) || '';
      sessionStorage.setItem(CHAVE_TRABALHO, ultima); // a guia fica nesta empresa até trocar nela
      return ultima;
    } catch (e) {
      return ''; // navegador sem armazenamento: fica na própria empresa
    }
  }
  function guardarTrabalho(id) {
    try {
      sessionStorage.setItem(CHAVE_TRABALHO, id || '');
    } catch (e) {
      // sem armazenamento da guia: vale o do navegador
    }
    try {
      if (id) localStorage.setItem(CHAVE_TRABALHO, id);
      else localStorage.removeItem(CHAVE_TRABALHO);
    } catch (e) {
      // navegador sem localStorage: fica na própria empresa
    }
  }
  /** Entrou de novo pela tela de login: a guia esquece a empresa de antes e começa na última escolhida (a própria, depois de Sair). */
  function novaEntrada() {
    try {
      sessionStorage.removeItem(CHAVE_TRABALHO);
    } catch (e) {
      // nada guardado na guia
    }
  }

  /**
   * Administrador (ou usuário de matriz) que escolheu outra empresa: o perfil passa a apontar para ela (empresa) e guarda
   * a dele (empresaPropria). O usuário de matriz só entra nas filiais dela. Empresa que não existe mais (ou que ele não
   * pode usar): volta para a própria.
   */
  async function aplicarTrabalho(sb, perfil) {
    const id = lerTrabalho();
    if (!id || id === perfil.empresa.id) return;
    const admin = perfil.papel === 'admin';
    const buscar = (campos) => {
      let q = sb.from('empresas').select(campos).eq('id', id);
      if (!admin) q = q.eq('matriz_id', perfil.empresa.id); // usuário da matriz: só as filiais dela
      return q.maybeSingle();
    };
    let r = await buscar('id, nome, cnpj, ativa, ativa_ate');
    if (r.error && r.error.code === '42703') {
      if (!admin) return guardarTrabalho(''); // sem matriz e filiais no banco
      r = await buscar('id, nome, cnpj, ativa');
    }
    if (r.error) return; // sem conexão: fica na própria empresa desta vez
    if (!r.data) return guardarTrabalho('');
    perfil.empresaPropria = perfil.empresa;
    perfil.empresa = r.data;
  }

  /**
   * Grupo da empresa em que a pessoa está, quando ela é matriz e há filiais que a pessoa pode ver:
   * { matriz, filiais, membros: [matriz, ...filiais] } (cada uma { id, nome, cnpj }). null se não for matriz.
   */
  let grupoPromessa = null;
  function grupo(perfil) {
    if (!grupoPromessa) {
      grupoPromessa = (async () => {
        try {
          const id = perfil.empresa.id;
          const { data, error } = await obterCliente().from('empresas').select('id, nome, cnpj, matriz_id').or(`id.eq.${id},matriz_id.eq.${id}`);
          if (error || !Array.isArray(data)) return null;
          const matriz = data.find((e) => e.id === id);
          const filiais = data.filter((e) => e.matriz_id === id).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
          return matriz && filiais.length ? { matriz, filiais, membros: [matriz, ...filiais] } : null;
        } catch (e) {
          return null;
        }
      })();
    }
    return grupoPromessa;
  }

  /** Ids das empresas do grupo de `empresaId` (ela, a matriz e as filiais), para os resultados que valem no grupo. */
  async function idsDoGrupo(empresaId) {
    try {
      const { data, error } = await obterCliente().rpc('grupo_de', { e: empresaId });
      if (error || !Array.isArray(data)) return [empresaId];
      const ids = data.map((x) => (typeof x === 'string' ? x : x && typeof x === 'object' ? Object.values(x)[0] : '')).filter((x) => typeof x === 'string' && x);
      return [empresaId, ...ids.filter((x) => x !== empresaId)];
    } catch (e) {
      return [empresaId];
    }
  }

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
    await aplicarTrabalho(sb, perfil);
    return { perfil, sessao };
  }

  /**
   * O administrador passa a trabalhar na empresa `id` ('' ou a dele = volta para a própria) e o site abre de novo nela,
   * na aba `aba` (index.html#aba) ou na que estiver aberta.
   */
  function trabalharEm(id, aba) {
    guardarTrabalho(id || '');
    const janela = janelaPrincipal();
    // Recarrega de verdade: só trocar o #aba não abriria as abas de novo com a outra empresa.
    if (aba) janela.history.replaceState(null, '', aba === 'consulta' ? 'index.html' : `index.html#${aba}`);
    janela.location.reload();
  }

  /**
   * Registra o uso (entrada, consulta, verificação na Receita) para o painel do administrador.
   * Nunca atrapalha quem está usando: se falhar, só fica de fora do registro.
   */
  async function registrarUso(perfil, tipo, dados) {
    try {
      const d = dados || {};
      const n = (v) => Math.max(0, Math.min(100000, Math.round(Number(v) || 0)));
      // O trabalho do administrador numa empresa cliente conta na empresa dele, não no uso do cliente.
      const { error } = await obterCliente()
        .from('uso')
        .insert({
          empresa_id: (perfil.empresaPropria || perfil.empresa).id,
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
    guardarTrabalho(''); // ao entrar de novo, o administrador começa na própria empresa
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
      escolhaDeEmpresa(perfil, empresa);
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
    if (perfil.empresaPropria) avisoDeTrabalho(perfil);
    // Faltando 7 dias ou menos para acabar o acesso: aviso no topo (não para o administrador numa empresa cliente).
    const ate = perfil.empresaPropria ? null : perfil.empresa.ativa_ate;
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

  /**
   * Para o administrador (todas as empresas) e para o usuário de uma matriz (ela e as filiais), o nome da empresa no
   * topo vira uma lista: escolher outra abre o site nela. As filiais aparecem logo depois da matriz.
   * A lista vem do banco; até chegar (ou se falhar, ou se não houver o que escolher), fica só o nome.
   */
  async function escolhaDeEmpresa(perfil, nome) {
    const propria = perfil.empresaPropria || perfil.empresa;
    const admin = perfil.papel === 'admin';
    let q = obterCliente().from('empresas').select('id, nome, matriz_id').order('nome');
    if (!admin) q = q.or(`id.eq.${propria.id},matriz_id.eq.${propria.id}`);
    let { data, error } = await q;
    if (error && error.code === '42703' && admin) ({ data, error } = await obterCliente().from('empresas').select('id, nome').order('nome'));
    if (error || !data || data.length < 2 || !nome.isConnected) return;
    const ids = new Set(data.map((e) => e.id));
    const emOrdem = [];
    for (const e of data) {
      if (e.matriz_id && ids.has(e.matriz_id)) continue; // entra logo depois da matriz
      emOrdem.push(e, ...data.filter((f) => f.matriz_id === e.id));
    }
    data = emOrdem;
    const id = 'escolhaEmpresa';
    const rotulo = document.createElement('label');
    rotulo.className = 'oculto';
    rotulo.htmlFor = id;
    rotulo.textContent = 'Trabalhar na empresa';
    const lista = document.createElement('select');
    lista.id = id;
    lista.className = 'sessao-escolha';
    const opcao = (e, texto) => {
      const o = document.createElement('option');
      o.value = e.id;
      o.textContent = texto;
      o.selected = e.id === perfil.empresa.id;
      return o;
    };
    const rotuloDe = (e) => (e.matriz_id && ids.has(e.matriz_id) ? `↳ ${e.nome}` : e.nome);
    lista.append(
      opcao(propria, `${propria.nome} (sua empresa)`),
      ...data.filter((e) => e.id !== propria.id && (admin || e.matriz_id === propria.id)).map((e) => opcao(e, rotuloDe(e)))
    );
    lista.addEventListener('change', () => trabalharEm(lista.value === propria.id ? '' : lista.value));
    const antes = nome.previousElementSibling; // "Empresa conectada:", para leitores de tela: o rótulo da lista fica no lugar
    if (antes && antes.classList.contains('oculto')) antes.remove();
    nome.replaceWith(rotulo, lista);
  }

  /** Faixa no topo: o administrador está numa empresa cliente, ou o usuário da matriz numa filial (e o aviso se o banco ainda não deixa). */
  function avisoDeTrabalho(perfil) {
    const topo = document.querySelector('header.topo .conteudo');
    if (!topo || document.getElementById('avisoTrabalho')) return;
    const faixa = document.createElement('div');
    faixa.id = 'avisoTrabalho';
    faixa.className = 'aviso-trabalho';
    faixa.setAttribute('role', 'status');
    const texto = document.createElement('p');
    const nome = document.createElement('strong');
    nome.textContent = perfil.empresa.nome;
    if (perfil.papel === 'admin') {
      texto.append(
        'Você está trabalhando em ',
        nome,
        ` com o seu login de administrador${perfil.empresa.ativa ? '' : ' (empresa suspensa)'}. O que você consultar e salvar aqui fica para ela.`
      );
    } else {
      texto.append('Você está trabalhando na filial ', nome, '. O que você enviar e consultar aqui fica para ela.');
    }
    const voltar = document.createElement('button');
    voltar.type = 'button';
    voltar.className = 'botao pequeno';
    voltar.textContent = `Voltar para ${perfil.empresaPropria.nome}`;
    voltar.addEventListener('click', () => trabalharEm(''));
    faixa.append(texto, voltar);
    topo.insertBefore(faixa, topo.children[1] || null);
    if (perfil.papel !== 'admin') return;
    // Sem supabase/8-admin-nas-empresas.sql, o banco não deixa ler nem salvar os resultados da empresa.
    obterCliente()
      .rpc('admin_nas_empresas')
      .then(({ error }) => {
        if (!error) return;
        const falta = document.createElement('p');
        falta.className = 'aviso-trabalho-falta';
        falta.textContent =
          'Falta rodar supabase/8-admin-nas-empresas.sql no SQL Editor do Supabase. Até lá, os resultados salvos desta empresa não aparecem e o que você consultar não fica salvo para ela.';
        faixa.append(falta);
      }, () => {});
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
  window.Sessao = { VOLTA, problemaConfig, obterCliente, carregarPerfil, registrarUso, sair, irParaLogin, paraBR, trabalharEm, novaEntrada, grupo, idsDoGrupo, pronto: null };
  window.Sessao.pronto = nivel ? exigir(nivel === 'admin') : Promise.resolve(null);
})();
