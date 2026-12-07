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
  };
  const B = window.Base;

  const estado = {
    eu: null, // perfil do administrador logado
    empresas: [],
    abertas: new Set(), // empresas expandidas na lista
    avisos: new Map(), // empresa → mensagem de sucesso da última ação
  };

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

  async function chamar(acao, dados) {
    const { data } = await S.obterCliente().auth.getSession();
    const token = data && data.session && data.session.access_token;
    if (!token) {
      location.replace('login.html?volta=admin.html');
      throw new Error('Sua sessão expirou. Entre de novo.');
    }
    let resposta;
    try {
      resposta = await fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(Object.assign({ acao }, dados)),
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
    let r;
    try {
      r = await S.obterCliente()
        .from('empresas')
        .select('id, nome, cnpj, ativa, criada_em, perfis(id, nome, email, papel, trocar_senha, criado_em)')
        .order('nome');
    } catch (e) {
      r = { error: e };
    }
    if (r.error) return caixa(el.avisoLista, 'erro', 'Não deu para carregar as empresas. Recarregue a página.');
    caixa(el.avisoLista, 'ok', typeof mensagem === 'string' ? mensagem : '');
    estado.empresas = r.data.map((e) => Object.assign({}, e, { perfis: e.perfis || [] }));
    desenhar();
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
    el.contagem.textContent = `${plural(estado.empresas.length, 'empresa', 'empresas')} · ${plural(usuarios, 'usuário', 'usuários')}`;
    const lista = filtradas();
    if (!estado.empresas.length) el.lista.replaceChildren(h('p', { class: 'dica' }, 'Nenhuma empresa cadastrada ainda.'));
    else if (!lista.length) el.lista.replaceChildren(h('p', { class: 'dica' }, 'Nenhuma empresa encontrada.'));
    else el.lista.replaceChildren(...lista.map(blocoEmpresa));
  }

  function blocoEmpresa(e) {
    const minha = e.id === estado.eu.empresa.id;
    const aviso = h('div', { role: 'status' });
    caixa(aviso, 'ok', estado.avisos.get(e.id));
    const info = [e.cnpj ? `CNPJ ${formatarCnpj(e.cnpj)}` : 'Sem CNPJ', plural(e.perfis.length, 'usuário', 'usuários')].join(' · ');
    const bloco = h(
      'details',
      { class: 'empresa', 'data-id': e.id, open: estado.abertas.has(e.id) },
      h(
        'summary',
        null,
        h('span', { class: 'empresa-nome' }, e.nome),
        h('span', { class: 'empresa-info' }, info),
        h('span', { class: `etiqueta ${e.ativa ? 'ativa' : 'suspensa'}` }, e.ativa ? 'Ativa' : 'Suspensa'),
        minha ? h('span', { class: 'etiqueta' }, 'Administração') : null
      ),
      h('div', { class: 'empresa-corpo' }, aviso, tabelaUsuarios(e, aviso), formUsuario(e, aviso), dadosEmpresa(e, minha, aviso))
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

  function dadosEmpresa(e, minha, aviso) {
    const nome = h('input', { type: 'text', maxlength: '120', autocomplete: 'off', value: e.nome, required: true });
    const cnpj = h('input', { type: 'text', maxlength: '18', autocomplete: 'off', spellcheck: 'false', value: formatarCnpj(e.cnpj) });
    const salvar = h('button', { class: 'botao', type: 'submit' }, 'Salvar alterações');
    const form = h(
      'form',
      { class: 'form-linha', novalidate: true },
      h('label', { class: 'campo' }, 'Nome da empresa', nome),
      h('label', { class: 'campo' }, 'CNPJ (opcional)', cnpj),
      salvar
    );
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      agir(e, salvar, aviso, async () => {
        await chamar('editarEmpresa', { id: e.id, nome: nome.value, cnpj: cnpj.value });
        return 'Dados da empresa salvos.';
      });
    });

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
        const pergunta = `Excluir a empresa ${e.nome}?\n\n${usuarios}A lista de fornecedores e os resultados salvos dela também são apagados. Não dá para desfazer.`;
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
    return h('details', { class: 'mais' }, h('summary', null, 'Editar, suspender ou excluir a empresa'), form, situacao);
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
      estado.avisos.set(r.empresa.id, 'Empresa cadastrada. Agora crie os usuários dela.');
      caixa(el.avisoEmpresa, 'ok', `${r.empresa.nome} foi cadastrada. Crie os usuários dela na lista abaixo.`);
      await carregar();
      const bloco = el.lista.querySelector(`[data-id="${r.empresa.id}"]`);
      if (bloco) bloco.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      caixa(el.avisoEmpresa, 'erro', e.message);
    }
    botao.disabled = false;
  });

  el.busca.addEventListener('input', desenhar);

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
      caixa(el.avisoVencimentos, 'ok', 'Datas salvas. Valem para todas as empresas, inclusive para os resultados que já estão salvos.');
    } catch (e) {
      caixa(el.avisoVencimentos, 'erro', e.message);
    }
    botao.disabled = false;
  });

  (async function iniciar() {
    const r = await S.pronto;
    if (!r) return; // foi para o login
    estado.eu = r.perfil;
    await Promise.all([carregar(), carregarVencimentos()]);
  })();
})();
