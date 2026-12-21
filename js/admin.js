/* Painel do administrador: empresas e usuários. Lê direto do banco; as alterações passam por /api/admin. */
(function () {
  'use strict';

  const S = window.Sessao;
  const $ = (id) => document.getElementById(id);
  const el = {
    formEmpresa: $('formEmpresa'),
    nomeEmpresa: $('nomeEmpresa'),
    cnpjEmpresa: $('cnpjEmpresa'),
    avisoEmpresa: $('avisoEmpresa'),
    contagem: $('contagem'),
    busca: $('busca'),
    avisoLista: $('avisoLista'),
    lista: $('lista'),
    dialogo: $('dialogoSenha'),
    senhaTitulo: $('senhaTitulo'),
    senhaDados: $('senhaDados'),
    senhaCopiada: $('senhaCopiada'),
    copiarSenha: $('copiarSenha'),
    fecharSenha: $('fecharSenha'),
    formVencimentos: $('formVencimentos'),
    vencSimples: $('vencSimples'),
    vencReceita: $('vencReceita'),
    vencProximo: $('vencProximo'),
    avisoVencimentos: $('avisoVencimentos'),
    renovacaoProxima: $('renovacaoProxima'),
    renovacaoInfo: $('renovacaoInfo'),
    renovarAgora: $('renovarAgora'),
    avisoRenovacao: $('avisoRenovacao'),
    formClique: $('formClique'),
    cliqueLigado: $('cliqueLigado'),
    cliqueAtraso: $('cliqueAtraso'),
    cliqueX: $('cliqueX'),
    cliqueY: $('cliqueY'),
    avisoClique: $('avisoClique'),
    zonaImportar: $('zonaImportar'),
    arquivoImportar: $('arquivoImportar'),
    importarLista: $('importarLista'),
    importarLinhas: $('importarLinhas'),
    importarCarregar: $('importarCarregar'),
    importarLimpar: $('importarLimpar'),
    avisoImportar: $('avisoImportar'),
  };
  const B = window.Base;

  const estado = {
    eu: null, // perfil do administrador logado (empresa = a que ele está usando; empresaPropria = a dele, se for outra)
    empresas: [],
    abertas: new Set(), // empresas expandidas na lista
    avisos: new Map(), // empresa → mensagem de sucesso da última ação
    uso: new Map(), // empresa → resumo do uso (últimos 30 dias)
    temAcessoAte: true, // false enquanto 5-fase3.sql não rodou
    temMatriz: true, // false enquanto 10-matriz-e-filiais.sql não rodou
  };
  const DIAS_USO = 30;
  const DIAS_ALERTA = 15; // etiqueta "Vence em" quando faltar isso ou menos

  const hoje = () => B.diaISO(Date.now());
  const diasAte = (iso) => Math.round((Date.parse(`${iso}T12:00:00`) - Date.parse(`${hoje()}T12:00:00`)) / 86400000);
  const dataHora = (iso) => {
    const d = new Date(iso);
    return `${B.paraBR(B.diaISO(d.getTime()))} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const milhar = (n) => Number(n || 0).toLocaleString('pt-BR');

  // ------------------------------------------------------------ utilidades

  /** Cria um elemento. Texto vira nó de texto (nunca HTML). */
  function h(tag, props, ...filhos) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const f of filhos.flat()) if (f != null && f !== false) n.append(f);
    return n;
  }

  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const normalizar = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();
  const formatarCnpj = (c) =>
    /^[0-9A-Z]{12}[0-9]{2}$/.test(c || '') ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : c || '';

  function caixa(alvo, tipo, texto) {
    alvo.className = tipo === 'ok' ? 'ok-caixa' : 'erro-caixa';
    alvo.textContent = texto || '';
    alvo.hidden = !texto;
  }

  /** POST com o login do administrador numa rota da Vercel. Devolve o JSON; erro com a mensagem do servidor. */
  async function pedir(rota, corpoPedido) {
    const { data } = await S.obterCliente().auth.getSession();
    const token = data && data.session && data.session.access_token;
    if (!token) {
      S.irParaLogin();
      throw new Error('Sua sessão expirou. Entre de novo.');
    }
    let resposta;
    try {
      resposta = await fetch(rota, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(corpoPedido),
      });
    } catch (e) {
      throw new Error('Não deu para falar com o servidor. Confira a internet e tente de novo.');
    }
    let corpo = null;
    try {
      corpo = await resposta.json();
    } catch (e) {
      // resposta sem JSON
    }
    if (!resposta.ok) throw new Error((corpo && corpo.erro) || `O servidor respondeu com erro ${resposta.status}.`);
    return corpo;
  }

  const chamar = (acao, dados) => pedir('/api/admin', Object.assign({ acao }, dados));

  /** Roda uma ação de uma empresa. Sucesso: recarrega a lista. Erro: mostra no quadro e deixa o que foi digitado. */
  async function agir(empresa, botao, aviso, acao) {
    botao.disabled = true;
    estado.avisos.delete(empresa.id);
    caixa(aviso, '', '');
    try {
      const mensagem = await acao();
      if (mensagem) estado.avisos.set(empresa.id, mensagem);
      await carregar();
    } catch (e) {
      caixa(aviso, 'erro', e.message);
      botao.disabled = false;
    }
  }

  // ------------------------------------------------------------ senha temporária

  function mostrarSenha(titulo, email, senha) {
    el.senhaTitulo.textContent = titulo;
    el.senhaDados.textContent = [
      'Acesso à Consulta Simples em Lote',
      `Endereço: ${location.origin}/`,
      `E-mail: ${email}`,
      `Senha temporária: ${senha}`,
      'No primeiro acesso, o sistema pede para você criar a sua senha.',
    ].join('\n');
    el.senhaCopiada.textContent = '';
    el.dialogo.showModal();
  }

  el.copiarSenha.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(el.senhaDados.textContent);
      el.senhaCopiada.textContent = 'Copiado. Agora é só colar no e-mail ou no WhatsApp.';
    } catch (e) {
      getSelection().selectAllChildren(el.senhaDados);
      el.senhaCopiada.textContent = 'Não deu para copiar sozinho: o texto foi selecionado, aperte Ctrl+C.';
    }
  });
  el.fecharSenha.addEventListener('click', () => el.dialogo.close());
  el.dialogo.addEventListener('close', () => {
    el.senhaDados.textContent = ''; // a senha não fica na página
  });

  // ------------------------------------------------------------ lista de empresas

  /** Recarrega a lista. `mensagem`: aviso de sucesso em cima da lista (ex.: empresa excluída). */
  async function carregar(mensagem) {
    const sb = S.obterCliente();
    const perfis = 'perfis(id, nome, email, papel, trocar_senha, criado_em)';
    const buscar = (campos) => sb.from('empresas').select(`${campos}, ${perfis}`).order('nome');
    let r;
    try {
      const [empresas, uso] = await Promise.all([
        buscar('id, nome, cnpj, ativa, ativa_ate, criada_em, matriz_id'),
        sb.rpc('resumo_uso', { dias: DIAS_USO }).then(
          (x) => x,
          () => ({ data: null })
        ),
      ]);
      r = empresas;
      estado.temMatriz = !(r.error && r.error.code === '42703');
      if (!estado.temMatriz) r = await buscar('id, nome, cnpj, ativa, ativa_ate, criada_em'); // 10-matriz-e-filiais.sql ainda não rodou
      if (r.error && r.error.code === '42703') {
        estado.temAcessoAte = false; // 5-fase3.sql ainda não rodou
        r = await buscar('id, nome, cnpj, ativa, criada_em');
      }
      estado.uso = new Map(((uso && uso.data) || []).map((u) => [u.empresa_id, u]));
    } catch (e) {
      r = { error: e };
    }
    if (r.error) return caixa(el.avisoLista, 'erro', 'Não deu para carregar as empresas. Recarregue a página.');
    caixa(el.avisoLista, 'ok', typeof mensagem === 'string' ? mensagem : '');
    estado.empresas = emGrupos(r.data.map((e) => Object.assign({ matriz_id: null }, e, { perfis: e.perfis || [] })));
    desenhar();
    // A lista de empresas mudou: atualiza as caixas de escolha dos relatórios a carregar.
    for (const it of importar.itens) {
      if (!it.select) continue;
      opcoesEmpresa(it.select, it.empresaId);
      it.empresaId = it.select.value;
    }
    if (importar.itens.length) atualizarImportar();
  }

  /** Etiqueta do acesso até: nada (sem data), "Até ...", "Vence em ..." ou "Acesso vencido". */
  function etiquetaAcesso(e) {
    if (!e.ativa_ate) return null;
    const faltam = diasAte(e.ativa_ate);
    if (faltam < 0) return h('span', { class: 'etiqueta suspensa' }, `Acesso vencido em ${B.paraBR(e.ativa_ate)}`);
    if (faltam <= DIAS_ALERTA) return h('span', { class: 'etiqueta vence' }, faltam === 0 ? 'Acesso termina hoje' : `Vence em ${B.paraBR(e.ativa_ate)}`);
    return h('span', { class: 'etiqueta' }, `Até ${B.paraBR(e.ativa_ate)}`);
  }
  const vencendo = (e) => e.ativa && e.ativa_ate && diasAte(e.ativa_ate) <= DIAS_ALERTA;

  // ------------------------------------------------------------ matriz e filiais

  const porId = (id) => estado.empresas.find((x) => x.id === id) || null;
  const filiaisDe = (e) => estado.empresas.filter((x) => x.matriz_id === e.id);
  const raizCnpj = (c) => (/^[0-9A-Z]{12}[0-9]{2}$/.test(c || '') ? c.slice(0, 8) : '');

  /** Em ordem de nome, com as filiais logo depois da matriz. */
  function emGrupos(lista) {
    const ids = new Set(lista.map((e) => e.id));
    const solta = (e) => !e.matriz_id || !ids.has(e.matriz_id); // matriz que não aparece: fica como empresa comum
    const fora = [];
    for (const e of lista) {
      if (!solta(e)) continue;
      fora.push(e, ...lista.filter((f) => f.matriz_id === e.id));
    }
    return fora;
  }

  /**
   * Bloco "Matriz e filiais" da empresa: escolher de qual matriz ela é filial (ou nenhuma). Uma matriz mostra as filiais.
   * Sugere a empresa com a mesma raiz de CNPJ (os 8 primeiros dígitos).
   */
  function blocoGrupo(e, minha, aviso) {
    const titulo = h('h3', null, 'Matriz e filiais');
    if (!estado.temMatriz) {
      return h('div', { class: 'sub grupo' }, titulo, h('p', { class: 'dica', style: 'margin-top:4px' }, 'Para unir empresas como matriz e filiais, rode supabase/10-matriz-e-filiais.sql no SQL Editor do Supabase.'));
    }
    if (minha) return null;
    const filiais = filiaisDe(e);
    if (filiais.length) {
      return h(
        'div',
        { class: 'sub grupo' },
        titulo,
        h('p', { class: 'dica', style: 'margin-top:4px' }, `Matriz de ${filiais.map((f) => f.nome).join(', ')}. Os usuários desta empresa veem as filiais, trabalham nelas e veem o total do grupo em Entradas e Faturamento e no Painel. Para tirar uma filial do grupo, abra a filial e escolha “Nenhuma”.`)
      );
    }
    const raiz = raizCnpj(e.cnpj);
    const casa = (x) => !!raiz && raizCnpj(x.cnpj) === raiz;
    const candidatas = estado.empresas
      .filter((x) => x.id !== e.id && !x.matriz_id && x.id !== propria().id)
      .sort((a, b) => Number(casa(b)) - Number(casa(a)) || a.nome.localeCompare(b.nome, 'pt-BR'));
    const escolha = h(
      'select',
      { 'aria-label': `Matriz de ${e.nome}` },
      h('option', { value: '' }, 'Nenhuma (empresa independente)'),
      ...candidatas.map((x) => h('option', { value: x.id }, `${x.nome}${casa(x) ? ' (mesma raiz de CNPJ)' : ''}`))
    );
    escolha.value = e.matriz_id || '';
    const salvar = h('button', { type: 'button', class: 'botao' }, 'Salvar');
    salvar.addEventListener('click', () => {
      const matrizId = escolha.value;
      if (matrizId === (e.matriz_id || '')) return caixa(aviso, 'ok', 'Nada mudou.');
      const matriz = porId(matrizId);
      agir(e, salvar, aviso, async () => {
        await chamar('definirMatriz', { id: e.id, matrizId });
        return matriz
          ? `${e.nome} agora é filial de ${matriz.nome}. Os usuários de ${matriz.nome} passam a ver esta empresa e o total do grupo.`
          : `${e.nome} saiu do grupo: agora é uma empresa independente.`;
      });
    });
    const sugestao = !e.matriz_id && candidatas.find(casa);
    const atual = e.matriz_id ? porId(e.matriz_id) : null;
    return h(
      'div',
      { class: 'sub grupo' },
      titulo,
      h(
        'p',
        { class: 'dica', style: 'margin-top:4px' },
        atual
          ? `Filial de ${atual.nome}. Os usuários de ${atual.nome} veem esta empresa; os usuários desta empresa continuam vendo só ela.`
          : sugestao
            ? `Parece filial de ${sugestao.nome} (mesma raiz de CNPJ). Escolha a matriz e clique em Salvar para unir as duas.`
            : 'Se esta empresa for filial de outra, escolha a matriz. Os usuários da matriz passam a ver esta empresa e o total do grupo; os resultados das consultas valem para o grupo todo.'
      ),
      h('div', { class: 'form-linha' }, h('label', { class: 'campo' }, 'É filial de', escolha), salvar)
    );
  }

  function filtradas() {
    const q = normalizar(el.busca.value.trim());
    if (!q) return estado.empresas;
    return estado.empresas.filter((e) =>
      normalizar([e.nome, e.cnpj, formatarCnpj(e.cnpj), ...e.perfis.flatMap((p) => [p.nome, p.email])].join(' ')).includes(q)
    );
  }

  function desenhar() {
    const usuarios = estado.empresas.reduce((n, e) => n + e.perfis.length, 0);
    const alerta = estado.empresas.filter(vencendo).length;
    el.contagem.textContent =
      `${plural(estado.empresas.length, 'empresa', 'empresas')} · ${plural(usuarios, 'usuário', 'usuários')}` +
      (alerta ? ` · ${alerta} com acesso vencendo ou vencido` : '');
    const lista = filtradas();
    if (!estado.empresas.length) el.lista.replaceChildren(h('p', { class: 'dica' }, 'Nenhuma empresa cadastrada ainda.'));
    else if (!lista.length) el.lista.replaceChildren(h('p', { class: 'dica' }, 'Nenhuma empresa encontrada.'));
    else el.lista.replaceChildren(...lista.map(blocoEmpresa));
  }

  const propria = () => estado.eu.empresaPropria || estado.eu.empresa;

  /**
   * Entrar na empresa com o login do administrador, sem senha nova: o site abre de novo, na Consulta em lote, com os
   * dados dela. Na empresa em que ele já está, o botão volta para a própria.
   */
  function blocoTrabalho(e, minha) {
    const aqui = e.id === estado.eu.empresa.id;
    if (aqui && minha) return null; // na própria empresa, e ela é esta: nada a fazer
    const entrar = h('button', { type: 'button', class: aqui || minha ? 'botao' : 'botao principal' });
    if (aqui) entrar.textContent = `Voltar para ${propria().nome}`;
    else entrar.textContent = minha ? 'Voltar para a minha empresa' : 'Entrar nesta empresa';
    entrar.addEventListener('click', () => {
      entrar.disabled = true;
      S.trabalharEm(aqui || minha ? '' : e.id, aqui || minha ? '' : 'consulta'); // voltar fica na Administração
    });
    const dica = aqui
      ? 'Você está trabalhando nesta empresa agora, com o seu login de administrador.'
      : minha
        ? ''
        : 'Abre a Consulta em lote, Entradas e Faturamento e o Painel desta empresa com o seu login de administrador, sem senha nova. O que você consultar fica salvo para ela; os usuários do cliente podem ser criados depois.';
    return h('div', { class: 'acoes trabalho' }, entrar, dica ? h('p', { class: 'dica', style: 'margin:0' }, dica) : null);
  }

  function blocoEmpresa(e) {
    const minha = e.id === propria().id;
    const aviso = h('div', { role: 'status' });
    caixa(aviso, 'ok', estado.avisos.get(e.id));
    const uso = estado.uso.get(e.id);
    const info = [
      e.cnpj ? `CNPJ ${formatarCnpj(e.cnpj)}` : 'Sem CNPJ',
      plural(e.perfis.length, 'usuário', 'usuários'),
      uso && uso.ultimo_uso ? `último uso ${B.paraBR(B.diaISO(Date.parse(uso.ultimo_uso)))}` : 'sem uso registrado',
    ].join(' · ');
    const matriz = e.matriz_id ? porId(e.matriz_id) : null;
    const filiais = filiaisDe(e).length;
    const bloco = h(
      'details',
      { class: `empresa${matriz ? ' filial' : ''}`, 'data-id': e.id, open: estado.abertas.has(e.id) },
      h(
        'summary',
        null,
        h('span', { class: 'empresa-nome' }, e.nome),
        h('span', { class: 'empresa-info' }, info),
        h('span', { class: `etiqueta ${e.ativa ? 'ativa' : 'suspensa'}` }, e.ativa ? 'Ativa' : 'Suspensa'),
        etiquetaAcesso(e),
        filiais ? h('span', { class: 'etiqueta grupo' }, `Matriz · ${plural(filiais, 'filial', 'filiais')}`) : null,
        matriz ? h('span', { class: 'etiqueta grupo' }, `Filial de ${matriz.nome}`) : null,
        minha ? h('span', { class: 'etiqueta' }, 'Administração') : null,
        e.id === estado.eu.empresa.id && !minha ? h('span', { class: 'etiqueta ativa' }, 'Você está nela') : null
      ),
      h('div', { class: 'empresa-corpo' }, aviso, blocoTrabalho(e, minha), tabelaUsuarios(e, aviso), formUsuario(e, aviso), blocoGrupo(e, minha, aviso), blocoUso(e), dadosEmpresa(e, minha, aviso))
    );
    bloco.addEventListener('toggle', () => (bloco.open ? estado.abertas.add(e.id) : estado.abertas.delete(e.id)));
    return bloco;
  }

  function tabelaUsuarios(e, aviso) {
    if (!e.perfis.length) return h('p', { class: 'dica', style: 'margin-top:0' }, 'Nenhum usuário ainda. Crie o primeiro aqui embaixo.');
    const ordenados = [...e.perfis].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    return h(
      'div',
      { class: 'tabela-rolagem' },
      h(
        'table',
        null,
        h('thead', null, h('tr', null, ['Nome', 'E-mail', 'Situação', 'Ações'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', null, ordenados.map((p) => linhaUsuario(e, p, aviso)))
      )
    );
  }

  function linhaUsuario(e, p, aviso) {
    const eu = p.id === estado.eu.id;
    const situacao = p.papel === 'admin' ? 'Administrador' : p.trocar_senha ? 'Aguardando o primeiro acesso' : 'Ativo';
    const novaSenha = h('button', { type: 'button', class: 'botao pequeno' }, 'Nova senha');
    novaSenha.addEventListener('click', () => {
      const aviso2 = eu ? ' Você vai criar uma senha nova na próxima vez que abrir uma página.' : '';
      if (!confirm(`Gerar uma senha temporária nova para ${p.nome}? A senha atual deixa de valer.${aviso2}`)) return;
      agir(e, novaSenha, aviso, async () => {
        const r = await chamar('redefinirSenha', { usuarioId: p.id });
        mostrarSenha(`Senha redefinida: ${p.nome} (${e.nome}).`, r.email, r.senha);
        return '';
      });
    });
    let remover = null;
    if (p.papel !== 'admin') {
      remover = h('button', { type: 'button', class: 'botao pequeno perigo' }, 'Remover');
      remover.addEventListener('click', () => {
        if (!confirm(`Remover ${p.nome} (${p.email})? A pessoa perde o acesso ao sistema.`)) return;
        agir(e, remover, aviso, async () => {
          await chamar('removerUsuario', { usuarioId: p.id });
          return `${p.nome} foi removido.`;
        });
      });
    }
    return h(
      'tr',
      null,
      h('td', null, p.nome, eu ? ' (você)' : ''),
      h('td', { class: 'email' }, p.email),
      h('td', null, situacao),
      h('td', null, h('div', { class: 'acoes-linha' }, novaSenha, remover))
    );
  }

  function formUsuario(e, aviso) {
    if (!e.ativa) return h('p', { class: 'dica' }, 'Empresa suspensa: os usuários dela não conseguem entrar. Reative para criar usuários.');
    const nome = h('input', { type: 'text', maxlength: '120', autocomplete: 'off', required: true });
    const email = h('input', { type: 'email', maxlength: '254', autocomplete: 'off', spellcheck: 'false', required: true });
    const botao = h('button', { class: 'botao principal', type: 'submit' }, 'Criar usuário');
    const form = h(
      'form',
      { class: 'form-linha', novalidate: true },
      h('label', { class: 'campo' }, 'Nome da pessoa', nome),
      h('label', { class: 'campo' }, 'E-mail (é o login dela)', email),
      botao
    );
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      agir(e, botao, aviso, async () => {
        const r = await chamar('criarUsuario', { empresaId: e.id, nome: nome.value, email: email.value });
        mostrarSenha(`Usuário criado: ${r.usuario.nome} (${e.nome}).`, r.usuario.email, r.senha);
        return '';
      });
    });
    return h('div', { class: 'sub' }, h('h3', null, 'Novo usuário'), form);
  }

  // ------------------------------------------------------------ uso

  const PAGINA_USO = { lote: 'Consulta em lote', fornecedores: 'Fornecedores', login: '', '': '' };

  function descreverUso(u) {
    if (u.tipo === 'login') return 'Entrou no sistema';
    if (u.tipo === 'receita') return `${plural(u.consultados, 'verificação', 'verificações')} na Receita`;
    return (
      `Consulta: ${plural(u.consultados, 'CNPJ consultado', 'CNPJs consultados')}, ${milhar(u.reaproveitados)} ` +
      `${u.reaproveitados === 1 ? 'reaproveitado' : 'reaproveitados'}${u.falhas ? `, ${milhar(u.falhas)} sem resultado` : ''}`
    );
  }

  async function carregarHistorico(e, alvo) {
    let r;
    try {
      r = await S.obterCliente()
        .from('uso')
        .select('criado_em, tipo, pagina, consultados, reaproveitados, falhas, perfil:perfis(nome)')
        .eq('empresa_id', e.id)
        .order('criado_em', { ascending: false })
        .limit(20);
    } catch (err) {
      r = { error: err };
    }
    if (r.error) return alvo.replaceChildren(h('p', { class: 'dica' }, 'Não deu para carregar os registros.'));
    if (!r.data.length) return alvo.replaceChildren(h('p', { class: 'dica' }, 'Nenhum registro.'));
    alvo.replaceChildren(
      h(
        'div',
        { class: 'tabela-rolagem' },
        h(
          'table',
          null,
          h('thead', null, h('tr', null, ['Quando', 'Quem', 'O quê', 'Onde'].map((t) => h('th', { scope: 'col' }, t)))),
          h(
            'tbody',
            null,
            r.data.map((u) =>
              h(
                'tr',
                null,
                h('td', { class: 'num' }, dataHora(u.criado_em)),
                h('td', null, (u.perfil && u.perfil.nome) || '(usuário removido)'),
                h('td', null, descreverUso(u)),
                h('td', null, PAGINA_USO[u.pagina] || '')
              )
            )
          )
        )
      ),
      h('p', { class: 'dica' }, 'Os 20 registros mais recentes.')
    );
  }

  function blocoUso(e) {
    const u = estado.uso.get(e.id);
    const n = (v) => Number(v || 0);
    const resumo = u
      ? [
          `${plural(n(u.consultas), 'consulta', 'consultas')} (${milhar(u.consultados)} CNPJs consultados, ${milhar(u.reaproveitados)} reaproveitados)`,
          plural(n(u.receita), 'verificação na Receita', 'verificações na Receita'),
          `${plural(n(u.acessos), 'entrada', 'entradas')} no sistema`,
        ].join(' · ')
      : 'Nenhum uso registrado.';
    let det = null;
    if (u) {
      const alvo = h('div', null, h('p', { class: 'dica' }, 'Carregando…'));
      det = h('details', { class: 'registros' }, h('summary', null, 'Ver os últimos registros'), alvo);
      let carregado = false;
      det.addEventListener('toggle', () => {
        if (!det.open || carregado) return;
        carregado = true;
        carregarHistorico(e, alvo);
      });
    }
    return h('div', { class: 'sub uso' }, h('h3', null, `Uso nos últimos ${DIAS_USO} dias`), h('p', { class: 'dica', style: 'margin-top:0' }, resumo), det);
  }

  function dadosEmpresa(e, minha, aviso) {
    const nome = h('input', { type: 'text', maxlength: '120', autocomplete: 'off', value: e.nome, required: true });
    const cnpj = h('input', { type: 'text', maxlength: '18', autocomplete: 'off', spellcheck: 'false', value: formatarCnpj(e.cnpj) });
    // a empresa do administrador nunca tem data para acabar
    const ate = !minha && estado.temAcessoAte ? h('input', { type: 'date', min: '2020-01-01', max: '2100-12-31', value: e.ativa_ate || '' }) : null;
    const salvar = h('button', { class: 'botao', type: 'submit' }, 'Salvar alterações');
    const form = h(
      'form',
      { class: 'form-linha', novalidate: true },
      h('label', { class: 'campo' }, 'Nome da empresa', nome),
      h('label', { class: 'campo' }, 'CNPJ (opcional)', cnpj),
      ate ? h('label', { class: 'campo campo-data' }, 'Acesso até (opcional)', ate) : null,
      salvar
    );
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (ate && ate.validity.badInput) return caixa(aviso, 'erro', 'Data de acesso inválida.');
      const dados = { id: e.id, nome: nome.value, cnpj: cnpj.value };
      if (ate && ate.value !== (e.ativa_ate || '')) dados.ativaAte = ate.value;
      agir(e, salvar, aviso, async () => {
        await chamar('editarEmpresa', dados);
        if (!('ativaAte' in dados)) return 'Dados da empresa salvos.';
        if (!dados.ativaAte) return 'Dados salvos. O acesso não tem mais data para acabar.';
        return diasAte(dados.ativaAte) < 0
          ? `Dados salvos. O acesso terminou em ${B.paraBR(dados.ativaAte)}: os usuários não conseguem mais entrar.`
          : `Dados salvos. O acesso vai até ${B.paraBR(dados.ativaAte)}; depois disso, os usuários não conseguem mais entrar.`;
      });
    });
    const explicacao = ate
      ? h('p', { class: 'dica' }, 'Acesso até: depois desse dia, os usuários da empresa não conseguem mais entrar. Faltando 7 dias, eles veem um aviso. Em branco, o acesso não acaba.')
      : null;

    let situacao;
    if (minha) {
      situacao = h('p', { class: 'dica' }, 'Esta é a empresa do administrador: ela não pode ser suspensa.');
    } else {
      const alternar = h('button', { type: 'button', class: e.ativa ? 'botao perigo' : 'botao principal' }, e.ativa ? 'Suspender acesso' : 'Reativar acesso');
      alternar.addEventListener('click', () => {
        const pergunta = e.ativa
          ? `Suspender o acesso de ${e.nome}? ${plural(e.perfis.length, 'usuário deixa', 'usuários deixam')} de conseguir entrar até você reativar.`
          : `Reativar o acesso de ${e.nome}?`;
        if (!confirm(pergunta)) return;
        agir(e, alternar, aviso, async () => {
          await chamar('editarEmpresa', { id: e.id, ativa: !e.ativa });
          return e.ativa ? 'Acesso suspenso: os usuários desta empresa não conseguem mais entrar.' : 'Acesso reativado.';
        });
      });
      const excluir = h('button', { type: 'button', class: 'botao perigo' }, 'Excluir empresa');
      excluir.addEventListener('click', async () => {
        const n = e.perfis.length;
        const usuarios = n
          ? `${n === 1 ? 'O usuário dela também será apagado e perde' : `Os ${n} usuários dela também serão apagados e perdem`} o acesso. `
          : '';
        const nf = filiaisDe(e).length;
        const grupo = nf ? `${nf === 1 ? 'A filial dela vira empresa independente' : `As ${nf} filiais dela viram empresas independentes`} (nada delas é apagado). ` : '';
        const pergunta = `Excluir a empresa ${e.nome}?\n\n${usuarios}${grupo}A lista de fornecedores, os resultados salvos e os arquivos guardados dela também são apagados. Não dá para desfazer.`;
        if (!confirm(pergunta)) return;
        excluir.disabled = true;
        caixa(aviso, '', '');
        try {
          await chamar('excluirEmpresa', { id: e.id });
          estado.abertas.delete(e.id);
          estado.avisos.delete(e.id);
          await carregar(`${e.nome} foi excluída${n ? `, junto com ${plural(n, 'usuário', 'usuários')}` : ''}.`);
        } catch (err) {
          caixa(aviso, 'erro', err.message);
          excluir.disabled = false;
        }
      });
      situacao = h('div', { class: 'acoes', style: 'margin-top:14px' }, alternar, excluir);
    }
    return h('details', { class: 'mais' }, h('summary', null, 'Editar, suspender ou excluir a empresa'), form, explicacao, situacao);
  }

  // ------------------------------------------------------------ nova empresa

  el.formEmpresa.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const botao = el.formEmpresa.querySelector('button');
    botao.disabled = true;
    caixa(el.avisoEmpresa, '', '');
    try {
      const r = await chamar('criarEmpresa', { nome: el.nomeEmpresa.value, cnpj: el.cnpjEmpresa.value });
      el.formEmpresa.reset();
      el.busca.value = '';
      estado.abertas.add(r.empresa.id);
      estado.avisos.set(r.empresa.id, 'Empresa cadastrada. Você já pode entrar nela para adiantar o trabalho; os usuários do cliente podem ser criados quando quiser.');
      const entrar = h('button', { type: 'button', class: 'botao principal pequeno' }, 'Entrar nesta empresa');
      entrar.addEventListener('click', () => {
        entrar.disabled = true;
        S.trabalharEm(r.empresa.id, 'consulta');
      });
      caixa(el.avisoEmpresa, 'ok', `${r.empresa.nome} foi cadastrada. Entre nela para adiantar o trabalho, ou crie os usuários dela na lista abaixo.`);
      el.avisoEmpresa.append(' ', entrar);
      await carregar();
      const bloco = el.lista.querySelector(`[data-id="${r.empresa.id}"]`);
      if (bloco) bloco.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      caixa(el.avisoEmpresa, 'erro', e.message);
    }
    botao.disabled = false;
  });

  el.busca.addEventListener('input', desenhar);

  // ------------------------------------------------------------ carregar relatórios prontos

  /*
   * O relatório de fornecedores que o site gerou volta a ser resultado salvo da empresa escolhida (importar.js): vários
   * de uma vez, cada um numa empresa. A biblioteca de planilhas só é baixada quando o primeiro relatório chega.
   */
  const importar = { itens: [], rodando: false, lendo: new Set() };
  let xlsxPromessa = null;

  function carregarXLSX() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (!xlsxPromessa) {
      xlsxPromessa = new Promise((ok, falha) => {
        const s = document.createElement('script');
        s.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
        s.integrity = 'sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT';
        s.crossOrigin = 'anonymous';
        s.onload = () => (window.XLSX ? ok(window.XLSX) : s.onerror());
        s.onerror = () => {
          xlsxPromessa = null;
          s.remove();
          falha(new Error('Não deu para carregar o leitor de planilhas. Confira a internet e tente de novo.'));
        };
        document.head.append(s);
      });
    }
    return xlsxPromessa;
  }

  /** As empresas na caixa de escolha de cada relatório (mantém a escolhida). */
  function opcoesEmpresa(select, escolhida) {
    const minha = propria().id;
    select.replaceChildren(
      h('option', { value: '' }, 'Escolha a empresa…'),
      ...estado.empresas.map((e) =>
        h('option', { value: e.id }, `${e.matriz_id ? '↳ ' : ''}${e.nome}${e.id === minha ? ' (sua empresa)' : ''}${e.ativa ? '' : ' (suspensa)'}`)
      )
    );
    select.value = estado.empresas.some((e) => e.id === escolhida) ? escolhida : '';
  }

  const datasDoRelatorio = (rel) => {
    const datas = [...new Set(rel.linhas.map((l) => l.consultadoEm).filter(Boolean))].sort();
    if (!datas.length) return '—';
    return datas.length === 1 ? B.paraBR(datas[0]) : `${B.paraBR(datas[0])} a ${B.paraBR(datas[datas.length - 1])}`;
  };

  /** Texto do que aconteceu ao carregar. */
  function descreverCarga(r) {
    const partes = [`${milhar(r.salvos)} ${r.salvos === 1 ? 'resultado salvo' : 'resultados salvos'} no banco da empresa`];
    if (r.receita) partes.push(`${milhar(r.receita)} ${r.receita === 1 ? 'empresa' : 'empresas'} com o IBS e a CBS da Consulta Optantes`);
    if (r.maisNovos) partes.push(`${milhar(r.maisNovos)} a empresa já tinha mais ${r.maisNovos === 1 ? 'novo' : 'novos'}`);
    const fora = r.vencidos + r.naoBate + r.semResultado;
    if (fora) partes.push(`${milhar(fora)} ${fora === 1 ? 'fica' : 'ficam'} para consultar${r.vencidos ? ` (${milhar(r.vencidos)} já ${r.vencidos === 1 ? 'venceu' : 'venceram'})` : ''}`);
    partes.push(
      r.guardado === 'conta'
        ? 'planilha pronta na conta da empresa (abre em qualquer computador)'
        : r.guardado
          ? 'planilha pronta só neste navegador (o servidor não guardou; ela sobe na próxima vez que a empresa for aberta aqui)'
          : 'a planilha não foi guardada (a empresa envia de novo)'
    );
    return `${partes.join('; ')}.`;
  }

  function linhaImportar(item) {
    item.select = h('select', { 'aria-label': `Empresa do relatório ${item.nome}` });
    opcoesEmpresa(item.select, item.empresaId);
    item.select.addEventListener('change', () => {
      item.empresaId = item.select.value;
      item.escolhaAuto = false;
      atualizarImportar();
    });
    item.situacao = h('td', { class: 'importar-situacao' });
    item.acao = h('td', { class: 'importar-acao' });
    const rel = item.relatorio;
    item.tr = h(
      'tr',
      null,
      h('td', null, h('div', { class: 'importar-nome' }, item.nome), rel && rel.arquivo ? h('div', { class: 'dica', style: 'margin:0' }, `Planilha: ${rel.arquivo}`) : null),
      h('td', { class: 'num' }, rel ? milhar(rel.linhas.length) : '—'),
      h('td', { class: 'num' }, rel ? datasDoRelatorio(rel) : '—'),
      h('td', null, rel ? item.select : '—'),
      item.situacao,
      item.acao
    );
    return item.tr;
  }

  /** Situação de cada relatório e o botão de carregar, conforme as escolhas. */
  function atualizarImportar() {
    const contagem = new Map();
    for (const it of importar.itens) if (it.relatorio && it.empresaId && it.estado !== 'feito') contagem.set(it.empresaId, (contagem.get(it.empresaId) || 0) + 1);
    let prontos = 0;
    let problema = false;
    for (const it of importar.itens) {
      const repetida = it.empresaId && contagem.get(it.empresaId) > 1 && it.estado !== 'feito';
      let texto = '';
      let classe = '';
      if (it.estado === 'erro-leitura' || it.estado === 'erro') [texto, classe] = [it.mensagem, 'erro'];
      else if (it.estado === 'carregando') texto = 'Carregando…';
      else if (it.estado === 'feito') [texto, classe] = [it.mensagem, 'sim'];
      else if (!it.empresaId) [texto, classe, problema] = ['Escolha a empresa deste relatório.', 'atencao', true];
      else if (repetida) [texto, classe, problema] = ['Outro relatório também vai para esta empresa: escolha uma empresa diferente para cada um.', 'atencao', true];
      else {
        texto = it.escolhaAuto ? 'Pronto para carregar (empresa achada pelo nome do arquivo; confira).' : 'Pronto para carregar.';
        prontos++;
      }
      it.situacao.className = `importar-situacao ${classe}`;
      it.situacao.textContent = texto;
      if (it.select) it.select.disabled = importar.rodando || it.estado === 'feito' || it.estado === 'carregando';
      it.acao.replaceChildren();
      if (it.estado === 'feito') {
        const id = it.empresaId;
        const minha = id === propria().id;
        const entrar = h('button', { type: 'button', class: 'botao pequeno' }, id === estado.eu.empresa.id || minha ? 'Abrir' : 'Entrar nesta empresa');
        entrar.addEventListener('click', () => {
          entrar.disabled = true;
          S.trabalharEm(minha ? '' : id, 'consulta');
        });
        it.acao.append(entrar);
      } else if (!importar.rodando && it.estado !== 'carregando') {
        const tirar = h('button', { type: 'button', class: 'botao pequeno', 'aria-label': `Tirar ${it.nome} da lista` }, 'Tirar');
        tirar.addEventListener('click', () => {
          importar.itens = importar.itens.filter((x) => x !== it);
          it.tr.remove();
          desenharImportar();
        });
        it.acao.append(tirar);
      }
    }
    el.importarCarregar.disabled = importar.rodando || !prontos || problema;
    el.importarLimpar.disabled = importar.rodando;
    el.zonaImportar.classList.toggle('bloqueada', importar.rodando);
    el.arquivoImportar.disabled = importar.rodando;
  }

  function desenharImportar() {
    el.importarLista.hidden = !importar.itens.length;
    if (!importar.itens.length) el.importarLinhas.replaceChildren();
    atualizarImportar();
  }

  async function receberRelatorios(arquivos) {
    if (importar.rodando) return;
    caixa(el.avisoImportar, '', '');
    // O mesmo arquivo de novo (ou chegando duas vezes) não entra repetido na lista.
    const chave = (f) => `${f.name}|${f.size}|${f.lastModified}`;
    const novos = [...arquivos].filter((f) => {
      const k = chave(f);
      if (importar.lendo.has(k) || importar.itens.some((it) => it.chave === k && it.estado !== 'feito')) return false;
      importar.lendo.add(k);
      return true;
    });
    if (!novos.length) return;
    let XLSX;
    try {
      XLSX = await carregarXLSX();
    } catch (e) {
      for (const f of novos) importar.lendo.delete(chave(f));
      return caixa(el.avisoImportar, 'erro', e.message);
    }
    const ocupadas = new Set(importar.itens.filter((it) => it.empresaId && it.estado !== 'feito').map((it) => it.empresaId));
    for (const f of novos) {
      const item = { chave: chave(f), nome: f.name, bytes: null, relatorio: null, empresaId: '', escolhaAuto: false, estado: 'pronto', mensagem: '' };
      try {
        if (!/\.xlsx$/i.test(f.name)) throw new Error('Envie o relatório .xlsx que o site gerou.');
        item.bytes = new Uint8Array(await f.arrayBuffer());
        item.relatorio = window.Importar.lerRelatorio(XLSX, item.bytes, window.Nucleo);
        const sugerida = window.Importar.sugerirEmpresa([f.name, item.relatorio.arquivo], estado.empresas, window.Nucleo);
        if (sugerida && !ocupadas.has(sugerida)) {
          item.empresaId = sugerida;
          item.escolhaAuto = true;
          ocupadas.add(sugerida);
        }
      } catch (e) {
        item.estado = 'erro-leitura';
        item.relatorio = null;
        item.bytes = null;
        item.mensagem = e && e.message ? e.message : 'Não deu para ler este arquivo.';
      }
      importar.lendo.delete(item.chave);
      importar.itens.push(item);
      el.importarLinhas.append(linhaImportar(item));
    }
    desenharImportar();
  }

  el.arquivoImportar.addEventListener('change', () => {
    const lista = el.arquivoImportar.files;
    if (lista && lista.length) receberRelatorios(lista);
    el.arquivoImportar.value = ''; // o mesmo arquivo pode ser escolhido de novo
  });
  ['dragover', 'drop'].forEach((tipo) => window.addEventListener(tipo, (e) => e.preventDefault()));
  let arrasteImportar = 0;
  el.zonaImportar.addEventListener('dragenter', (e) => {
    e.preventDefault();
    if (importar.rodando) return;
    arrasteImportar++;
    el.zonaImportar.classList.add('arrastando');
  });
  el.zonaImportar.addEventListener('dragleave', () => {
    arrasteImportar = Math.max(0, arrasteImportar - 1);
    if (!arrasteImportar) el.zonaImportar.classList.remove('arrastando');
  });
  el.zonaImportar.addEventListener('drop', (e) => {
    e.preventDefault();
    arrasteImportar = 0;
    el.zonaImportar.classList.remove('arrastando');
    const lista = e.dataTransfer && e.dataTransfer.files;
    if (lista && lista.length) receberRelatorios(lista);
  });

  el.importarLimpar.addEventListener('click', () => {
    if (importar.rodando) return;
    importar.itens = [];
    caixa(el.avisoImportar, '', '');
    desenharImportar();
  });

  el.importarCarregar.addEventListener('click', async () => {
    if (importar.rodando) return;
    importar.rodando = true;
    caixa(el.avisoImportar, '', '');
    let feitos = 0;
    let falhas = 0;
    const fila = importar.itens.filter((it) => it.relatorio && it.empresaId && (it.estado === 'pronto' || it.estado === 'erro'));
    for (const it of fila) {
      it.estado = 'carregando';
      atualizarImportar();
      try {
        const r = await window.Importar.carregar({
          sb: S.obterCliente(),
          empresaId: it.empresaId,
          relatorio: it.relatorio,
          bytes: it.bytes,
          nome: it.relatorio.arquivo || it.nome,
          XLSX: window.XLSX,
          B,
          N: window.Nucleo,
          guardados: window.Guardados ? window.Guardados.abrir(it.empresaId) : null,
        });
        it.estado = 'feito';
        it.mensagem = descreverCarga(r);
        feitos++;
      } catch (e) {
        it.estado = 'erro';
        it.mensagem = e && e.message ? e.message : 'Não deu para carregar. Tente de novo.';
        falhas++;
      }
      atualizarImportar();
    }
    importar.rodando = false;
    atualizarImportar();
    if (feitos) {
      caixa(
        el.avisoImportar,
        falhas ? 'erro' : 'ok',
        `${plural(feitos, 'relatório carregado', 'relatórios carregados')}${falhas ? `; ${plural(falhas, 'não carregou', 'não carregaram')} (veja a situação na lista e tente de novo)` : ''}. Para ver, clique em “Entrar nesta empresa” ao lado do relatório.`
      );
    } else if (falhas) caixa(el.avisoImportar, 'erro', 'Nenhum relatório foi carregado: veja a situação na lista e tente de novo.');
  });

  // ------------------------------------------------------------ vencimento dos resultados salvos

  /** Mostra quando vence o que for consultado hoje, com as datas digitadas (ou o erro delas). */
  function previaVencimentos() {
    const hoje = B.diaISO(Date.now());
    const partes = [];
    for (const [rotulo, campo] of [['Simples e SIMEI', el.vencSimples], ['IBS e CBS', el.vencReceita]]) {
      try {
        partes.push(`${rotulo} até ${B.paraBR(B.proximoVencimento(hoje, B.lerDatas(campo.value)))}`);
      } catch (e) {
        el.vencProximo.textContent = '';
        return;
      }
    }
    el.vencProximo.textContent = `O que for consultado hoje vale: ${partes.join('; ')}.`;
  }

  async function carregarVencimentos() {
    const botao = el.formVencimentos.querySelector('button');
    let datas = B.PADRAO;
    try {
      const { data, error } = await S.obterCliente().from('configuracao').select('vencimentos_simples, vencimentos_receita').eq('id', 1).maybeSingle();
      if (error) throw error;
      if (data) datas = { simples: data.vencimentos_simples, receita: data.vencimentos_receita };
    } catch (e) {
      caixa(el.avisoVencimentos, 'erro', 'Não deu para ler as datas salvas (rode supabase/4-fase2.sql no Supabase, se ainda não rodou). Mostrando as datas padrão.');
    }
    el.vencSimples.value = B.formatarDatas(datas.simples);
    el.vencReceita.value = B.formatarDatas(datas.receita);
    botao.disabled = false;
    previaVencimentos();
    mostrarProximaRenovacao(datas.simples);
  }

  el.formVencimentos.addEventListener('input', () => {
    caixa(el.avisoVencimentos, '', '');
    previaVencimentos();
  });
  el.formVencimentos.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const botao = el.formVencimentos.querySelector('button');
    caixa(el.avisoVencimentos, '', '');
    let simples;
    let receita;
    try {
      simples = B.lerDatas(el.vencSimples.value);
    } catch (e) {
      return caixa(el.avisoVencimentos, 'erro', `Simples Nacional e SIMEI: ${e.message}`);
    }
    try {
      receita = B.lerDatas(el.vencReceita.value);
    } catch (e) {
      return caixa(el.avisoVencimentos, 'erro', `IBS e CBS: ${e.message}`);
    }
    botao.disabled = true;
    try {
      const r = await chamar('salvarVencimentos', { simples, receita });
      el.vencSimples.value = B.formatarDatas(r.simples);
      el.vencReceita.value = B.formatarDatas(r.receita);
      previaVencimentos();
      mostrarProximaRenovacao(r.simples);
      caixa(el.avisoVencimentos, 'ok', 'Datas salvas. Valem para todas as empresas, inclusive para os resultados que já estão salvos.');
    } catch (e) {
      caixa(el.avisoVencimentos, 'erro', e.message);
    }
    botao.disabled = false;
  });

  // ------------------------------------------------------------ renovação automática (api/renovar.js)

  /** Dia da próxima renovação automática, pelas datas salvas do Simples e SIMEI (mesma regra de api/_renovar.js). */
  function mostrarProximaRenovacao(datas) {
    const dia = hoje();
    if (!B.datasValidas(datas)) return;
    if (datas.includes(dia.slice(5))) el.renovacaoProxima.textContent = 'Hoje é dia de renovação automática.';
    else el.renovacaoProxima.textContent = `Próxima renovação automática: ${B.paraBR(B.proximoVencimento(dia, datas))}.`;
  }

  /** Resumo de uma rodada, do registro (tabela renovacao) ou da resposta do Renovar agora. */
  function descreverRenovacao(r) {
    if (r.erro) return `parou com erro (${r.erro})`;
    if (!r.pendentes) return 'nada vencido, todos os fornecedores das empresas ativas estão com resultado valendo';
    const partes = [];
    if (r.renovados) partes.push(plural(r.renovados, 'fornecedor renovado', 'fornecedores renovados'));
    if (r.falhas) partes.push(`${milhar(r.falhas)} sem resultado nesta rodada`);
    if (r.adiados) partes.push(`${milhar(r.adiados)} sem resultado em 3 tentativas hoje (ficam pendentes)`);
    if (r.faltam) partes.push(`${milhar(r.faltam)} ficaram para a próxima rodada`);
    return partes.join(' · ') || 'nada a fazer';
  }

  async function carregarRenovacoes() {
    let r;
    try {
      r = await S.obterCliente()
        .from('renovacao')
        .select('origem, inicio, fim, pendentes, renovados, falhas, adiados, faltam, erro')
        .order('inicio', { ascending: false })
        .limit(40);
    } catch (e) {
      r = { error: e };
    }
    el.renovarAgora.disabled = false;
    if (r.error) {
      const semTabela = r.error.code === '42P01' || r.error.code === 'PGRST205';
      el.renovacaoInfo.textContent = semTabela
        ? 'Rode supabase/6-renovacao.sql no Supabase para ver aqui quando a renovação rodou.'
        : 'Não deu para ler o registro das renovações.';
      return;
    }
    const ultima = r.data[0];
    if (!ultima) {
      el.renovacaoInfo.textContent = 'Ainda não rodou. No site publicado, roda sozinha na próxima data; para testar agora, clique em Renovar agora.';
      return;
    }
    const quando = (x) => `${dataHora(x.inicio)}${x.origem === 'manual' ? ' (Renovar agora)' : ''}`;
    const frases = [];
    if (!ultima.fim && Date.now() - Date.parse(ultima.inicio) < 6 * 60 * 1000) frases.push(`Rodando agora, desde ${dataHora(ultima.inicio)}.`);
    else frases.push(`Última rodada: ${quando(ultima)} — ${ultima.fim ? descreverRenovacao(ultima) : 'não terminou (passou do tempo)'}.`);
    const comRenovados = r.data.find((x) => x.renovados > 0);
    if (comRenovados && comRenovados !== ultima) frases.push(`Última com renovações: ${quando(comRenovados)} — ${descreverRenovacao(comRenovados)}.`);
    el.renovacaoInfo.textContent = frases.join(' ');
  }

  el.renovarAgora.addEventListener('click', async () => {
    el.renovarAgora.disabled = true;
    caixa(el.avisoRenovacao, '', '');
    el.renovacaoInfo.textContent = 'Renovando… pode levar até 5 minutos. Pode continuar usando o painel enquanto isso.';
    try {
      const r = await pedir('/api/renovar', {});
      caixa(el.avisoRenovacao, 'ok', `Renovação concluída: ${descreverRenovacao(r)}.`);
    } catch (e) {
      caixa(el.avisoRenovacao, 'erro', e.message);
    }
    await carregarRenovacoes();
  });

  // ------------------------------------------------------------ clique automático (js/optantes.js)

  function mostrarClique(c) {
    el.cliqueLigado.checked = c.ligado;
    el.cliqueAtraso.value = String(c.atraso);
    el.cliqueX.value = String(c.x);
    el.cliqueY.value = String(c.y);
  }

  async function carregarClique() {
    const r = await B.lerClique(S.obterCliente());
    mostrarClique(r.clique);
    if (!r.doBanco) caixa(el.avisoClique, 'erro', 'Mostrando o padrão: para salvar, rode supabase/7-clique-automatico.sql no Supabase (se ainda não rodou).');
    el.formClique.querySelector('button').disabled = false;
  }

  el.formClique.addEventListener('input', () => caixa(el.avisoClique, '', ''));
  el.formClique.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const botao = el.formClique.querySelector('button');
    const lido = { ligado: el.cliqueLigado.checked, atraso: el.cliqueAtraso.value.replace(',', '.'), x: el.cliqueX.value, y: el.cliqueY.value };
    const L = B.LIMITES_CLIQUE;
    if (!B.cliqueValido(lido)) {
      return caixa(
        el.avisoClique,
        'erro',
        `Confira os valores: atraso de ${L.atraso[0]} a ${L.atraso[1]} segundos (até 1 casa decimal); X e Y inteiros de ${L.x[0]} a ${L.x[1]}.`
      );
    }
    botao.disabled = true;
    caixa(el.avisoClique, '', '');
    try {
      const r = await chamar('salvarClique', B.cliqueValido(lido));
      mostrarClique(r);
      caixa(
        el.avisoClique,
        'ok',
        r.ligado
          ? `Salvo. O site clica em Consultar ${String(r.atraso).replace('.', ',')} s depois de o CNPJ entrar, no ponto ${r.x} × ${r.y}. Vale na próxima vez que a página de consulta for aberta.`
          : 'Salvo. Clique automático desligado: a pessoa clica em Consultar. Vale na próxima vez que a página de consulta for aberta.'
      );
    } catch (e) {
      caixa(el.avisoClique, 'erro', e.message);
    }
    botao.disabled = false;
  });

  (async function iniciar() {
    const r = await S.pronto;
    if (!r) return; // foi para o login
    estado.eu = r.perfil;
    await Promise.all([carregar(), carregarVencimentos(), carregarRenovacoes(), carregarClique()]);
  })();
})();
