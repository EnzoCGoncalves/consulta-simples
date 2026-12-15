/* Tela de login e troca da senha temporária. A sessão fica em sessao.js. */
(function () {
  'use strict';

  const S = window.Sessao;
  const $ = (id) => document.getElementById(id);
  const el = {
    titulo: $('titulo'),
    aviso: $('aviso'),
    formEntrar: $('formEntrar'),
    email: $('email'),
    senha: $('senha'),
    botaoEntrar: $('botaoEntrar'),
    formTrocar: $('formTrocar'),
    quem: $('quem'),
    usuarioTroca: $('usuarioTroca'),
    nova: $('nova'),
    confirma: $('confirma'),
    forca: document.querySelector('.forca'),
    forcaTexto: $('forcaTexto'),
    requisitos: document.querySelectorAll('#requisitos li'),
    iguais: $('iguais'),
    mostrar: $('mostrar'),
    botaoTrocar: $('botaoTrocar'),
    trocarSair: $('trocarSair'),
  };
  let pessoais = []; // nome, e-mail e empresa: não devem estar na senha

  const params = new URLSearchParams(location.search);
  const volta = Object.prototype.hasOwnProperty.call(S.VOLTA, params.get('volta')) ? S.VOLTA[params.get('volta')] : 'index.html';

  const ERRO_CONEXAO = 'Não deu para falar com o servidor. Confira a internet e tente de novo.';
  const MENSAGENS = {
    saiu: ['ok', 'Você saiu do sistema.'],
    suspensa: ['erro', 'O acesso desta empresa está suspenso. Fale com a Foxcont.'],
    vencida: ['erro', 'O período de acesso desta empresa terminou. Fale com a Foxcont para renovar.'],
    'sem-acesso': ['erro', 'Este usuário não tem acesso ao sistema. Fale com a Foxcont.'],
    erro: ['erro', ERRO_CONEXAO],
    biblioteca: ['erro', 'Não deu para carregar o login. Confira a internet e recarregue a página.'],
    config: ['erro', 'O login ainda não foi configurado: falta preencher js/config.js com o endereço e a chave pública do Supabase.'],
    'chave-secreta': ['erro', 'O arquivo js/config.js está com a chave SECRETA do Supabase. Troque pela chave pública e gere uma chave secreta nova no Supabase.'],
  };

  let senhaJaTrocada = false; // a senha mudou, mas falta registrar no perfil

  function avisar(tipo, texto) {
    el.aviso.className = tipo === 'ok' ? 'ok-caixa' : 'erro-caixa';
    el.aviso.textContent = texto || '';
    el.aviso.hidden = !texto;
  }

  function avisarMotivo(motivo) {
    const m = MENSAGENS[motivo];
    if (m) avisar(m[0], m[1]);
  }

  function ocupado(form, sim, texto) {
    for (const campo of form.elements) campo.disabled = sim;
    const botao = form === el.formEntrar ? el.botaoEntrar : el.botaoTrocar;
    if (!botao.dataset.texto) botao.dataset.texto = botao.textContent;
    botao.textContent = sim ? texto : botao.dataset.texto;
  }

  function mostrarEntrada() {
    el.titulo.textContent = 'Entrar';
    el.formTrocar.hidden = true;
    el.formEntrar.hidden = false;
    (el.email.value ? el.senha : el.email).focus();
  }

  /** Marca os requisitos cumpridos, a força da senha e se as duas são iguais. */
  function atualizarSenha() {
    const r = window.Senha.avaliar(el.nova.value, pessoais);
    for (const li of el.requisitos) {
      const ok = r.regras[li.dataset.regra];
      li.classList.toggle('ok', ok);
      li.firstElementChild.textContent = ok ? 'Feito: ' : 'Falta: ';
    }
    el.forca.dataset.nivel = String(r.nivel);
    el.forcaTexto.textContent = r.nivel ? `Senha ${r.rotulo.toLowerCase()}. ${r.dica}` : '';
    const conf = el.confirma.value;
    el.iguais.className = `iguais${conf ? (conf === el.nova.value ? ' ok' : ' diferente') : ''}`;
    el.iguais.textContent = !conf ? '' : conf === el.nova.value ? 'As duas senhas são iguais.' : 'As duas senhas ainda não são iguais.';
    return r;
  }

  function mostrarTroca(perfil) {
    el.titulo.textContent = 'Crie a sua senha';
    el.quem.textContent = `${perfil.nome} · ${perfil.empresa.nome}`;
    el.usuarioTroca.value = perfil.email;
    pessoais = [perfil.nome, perfil.email, perfil.empresa.nome];
    atualizarSenha();
    el.formEntrar.hidden = true;
    el.formTrocar.hidden = false;
    el.nova.focus();
  }

  /** Depois do login (ou ao abrir a página já logado): segue, pede a senha nova ou explica o problema. */
  async function decidir(r) {
    if (r.perfil) {
      if (r.perfil.trocar_senha) return mostrarTroca(r.perfil);
      return location.replace(volta);
    }
    if (r.motivo === 'sem-acesso' || r.motivo === 'suspensa' || r.motivo === 'vencida') await S.sair();
    if (r.motivo === 'vencida' && r.ate) {
      avisar('erro', `O período de acesso desta empresa terminou em ${S.paraBR(r.ate)}. Fale com a Foxcont para renovar.`);
    } else if (r.motivo !== 'sem-sessao') avisarMotivo(r.motivo);
    mostrarEntrada();
  }

  function mensagemLogin(erro) {
    const codigo = erro.code || '';
    if (codigo === 'user_banned') return MENSAGENS.suspensa[1];
    if (codigo === 'over_request_rate_limit' || erro.status === 429) return 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.';
    if (codigo === 'invalid_credentials' || erro.status === 400) return 'E-mail ou senha incorretos.';
    return ERRO_CONEXAO;
  }

  el.formEntrar.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const email = el.email.value.trim();
    const senha = el.senha.value;
    if (!email || !senha) return avisar('erro', 'Preencha o e-mail e a senha.');
    avisar('', '');
    ocupado(el.formEntrar, true, 'Entrando…');
    let r = null;
    try {
      const { error } = await S.obterCliente().auth.signInWithPassword({ email, password: senha });
      if (error) {
        avisar('erro', mensagemLogin(error));
      } else {
        el.senha.value = '';
        S.novaEntrada(); // a guia não continua na empresa de antes de sair
        r = await S.carregarPerfil();
        // registra a entrada (espera no máximo 1,5 s para não atrasar)
        if (r.perfil) await Promise.race([S.registrarUso(r.perfil, 'login', { pagina: 'login' }), new Promise((ok) => setTimeout(ok, 1500))]);
      }
    } catch (e) {
      avisar('erro', ERRO_CONEXAO);
    }
    ocupado(el.formEntrar, false);
    if (r) await decidir(r);
    else el.senha.select();
  });

  el.formTrocar.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const nova = el.nova.value;
    const r = atualizarSenha();
    if (r.faltam.length) {
      el.nova.focus();
      return avisar('erro', `A senha ainda não serve. Falta: ${window.Senha.juntar(r.faltam)}.`);
    }
    if (nova !== el.confirma.value) {
      el.confirma.focus();
      return avisar('erro', 'As duas senhas não são iguais.');
    }
    avisar('', '');
    ocupado(el.formTrocar, true, 'Salvando…');
    const sb = S.obterCliente();
    try {
      if (!senhaJaTrocada) {
        const { error } = await sb.auth.updateUser({ password: nova });
        if (error) {
          ocupado(el.formTrocar, false);
          if (error.code === 'same_password') return avisar('erro', 'A senha nova precisa ser diferente da senha temporária.');
          if (error.code === 'weak_password') {
            const motivos = (error.reasons || (error.weak_password && error.weak_password.reasons) || []).map(String);
            if (motivos.includes('pwned')) return avisar('erro', 'Essa senha já apareceu em vazamentos de dados na internet. Escolha outra.');
            return avisar('erro', 'O servidor recusou a senha por ser fraca. Use uma senha maior, com letras maiúsculas e minúsculas, números e símbolos.');
          }
          if (error.status === 401 || error.code === 'session_not_found') {
            await S.sair();
            mostrarEntrada();
            return avisar('erro', 'Sua sessão expirou. Entre de novo com a senha temporária.');
          }
          return avisar('erro', ERRO_CONEXAO);
        }
        senhaJaTrocada = true;
      }
      const { error } = await sb.rpc('senha_trocada');
      if (error) {
        ocupado(el.formTrocar, false);
        return avisar('erro', 'A senha nova foi salva, mas faltou registrar. Clique de novo em “Salvar senha e entrar”.');
      }
      location.replace(volta);
    } catch (e) {
      ocupado(el.formTrocar, false);
      avisar('erro', ERRO_CONEXAO);
    }
  });

  // Ao digitar, a lista e a barra se atualizam e o erro do último "Salvar" sai da frente.
  const aoDigitar = () => {
    atualizarSenha();
    if (!el.aviso.hidden && el.aviso.className === 'erro-caixa') avisar('', '');
  };
  el.nova.addEventListener('input', aoDigitar);
  el.confirma.addEventListener('input', aoDigitar);
  el.mostrar.addEventListener('change', () => {
    el.nova.type = el.confirma.type = el.mostrar.checked ? 'text' : 'password';
  });

  el.trocarSair.addEventListener('click', async () => {
    await S.sair();
    senhaJaTrocada = false;
    el.nova.value = el.confirma.value = '';
    el.mostrar.checked = false;
    el.nova.type = el.confirma.type = 'password';
    pessoais = [];
    atualizarSenha();
    avisar('', '');
    mostrarEntrada();
  });

  // ------------------------------------------------------------ início

  (async function iniciar() {
    avisarMotivo(params.get('motivo'));
    const problema = S.problemaConfig();
    if (problema) {
      avisarMotivo(problema);
      for (const campo of el.formEntrar.elements) campo.disabled = true;
      return;
    }
    ocupado(el.formEntrar, true, 'Conferindo…');
    let r;
    try {
      r = await S.carregarPerfil();
    } catch (e) {
      r = { motivo: 'erro' };
    }
    ocupado(el.formEntrar, false);
    await decidir(r);
  })();
})();
