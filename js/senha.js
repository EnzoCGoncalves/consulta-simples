/*
 * Regras e força da senha, usadas na tela de criar senha.
 * As regras são as mesmas exigidas pelo Supabase (Password Requirements: minúscula, maiúscula, número e símbolo).
 * Funciona no navegador (window.Senha) e no Node (module.exports), para poder ser testado.
 */
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.Senha = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Os mesmos símbolos que o Supabase aceita. Letra com acento não conta como letra para ele.
  const SIMBOLOS = '!@#$%^&*()_+-=[]{};\':"\\|<>?,./`~';

  const REGRAS = [
    { id: 'tamanho', texto: 'pelo menos 8 caracteres', ok: (s) => s.length >= 8 },
    { id: 'minuscula', texto: 'uma letra minúscula', ok: (s) => /[a-z]/.test(s) },
    { id: 'maiuscula', texto: 'uma letra maiúscula', ok: (s) => /[A-Z]/.test(s) },
    { id: 'numero', texto: 'um número', ok: (s) => /[0-9]/.test(s) },
    { id: 'simbolo', texto: 'um símbolo', ok: (s) => [...s].some((c) => SIMBOLOS.includes(c)) },
  ];

  const COMUNS = [
    '123456', '654321', '000000', '111111', 'senha', 'password', 'passw', 'qwerty', 'asdf', 'abc123', 'admin',
    'mudar', 'teste', 'brasil', 'iloveyou', 'welcome', 'foxcont', 'simples', 'contab',
  ];
  const SEQUENCIAS = ['0123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

  const ROTULOS = ['', 'Fraca', 'Média', 'Boa', 'Forte'];

  /** "a", "a e b", "a, b e c" */
  function juntar(itens) {
    if (itens.length <= 1) return itens.join('');
    return `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`;
  }

  function temSequencia(baixa) {
    for (let i = 0; i + 4 <= baixa.length; i++) {
      const trecho = baixa.slice(i, i + 4);
      const invertido = [...trecho].reverse().join('');
      if (SEQUENCIAS.some((seq) => seq.includes(trecho) || seq.includes(invertido))) return true;
    }
    return false;
  }

  /** Pedaços do nome, do e-mail e da empresa que não devem estar na senha. */
  function palavrasPessoais(textos) {
    const normalizar = (t) =>
      String(t || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    const palavras = new Set();
    for (const t of textos || []) {
      for (const p of normalizar(t).split(/[^a-z0-9]+/)) if (p.length >= 4) palavras.add(p);
    }
    return [...palavras];
  }

  /**
   * Avalia a senha. `pessoais`: nome, e-mail e empresa da pessoa.
   * Devolve { regras: {id: true/false}, faltam: [textos], nivel: 0..4, rotulo, dica }.
   * Só as regras impedem salvar; a força é um conselho.
   */
  function avaliar(senha, pessoais) {
    const s = String(senha || '');
    const regras = {};
    for (const r of REGRAS) regras[r.id] = r.ok(s);
    const faltam = REGRAS.filter((r) => !regras[r.id]).map((r) => r.texto);
    if (!s) return { regras, faltam, nivel: 0, rotulo: '', dica: '' };

    const baixa = s.toLowerCase();
    const problemas = [];
    if (COMUNS.some((c) => baixa.includes(c)) || /(.)\1\1/.test(s) || temSequencia(baixa)) {
      problemas.push('Evite palavras comuns, sequências (1234, abcd) e caracteres repetidos (aaa).');
    }
    const semAcento = baixa.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (palavrasPessoais(pessoais).some((p) => semAcento.includes(p))) {
      problemas.push('Evite usar o seu nome, o seu e-mail ou o nome da empresa.');
    }

    let pontos = REGRAS.length - faltam.length + (s.length >= 12 ? 1 : 0) + (s.length >= 16 ? 1 : 0);
    if (problemas.length) pontos -= 2;
    let nivel;
    if (faltam.length) nivel = 1;
    else if (problemas.length || pontos <= 5) nivel = 2;
    else if (pontos === 6) nivel = 3;
    else nivel = 4;

    let dica;
    if (faltam.length) dica = `Falta: ${juntar(faltam)}.`;
    else if (problemas.length) dica = problemas[0];
    else if (nivel < 3) dica = 'Para ficar mais forte, use 12 caracteres ou mais.';
    else if (nivel < 4) dica = 'Para ficar ainda mais forte, use 16 caracteres ou mais.';
    else dica = 'Ótima senha.';

    return { regras, faltam, nivel, rotulo: ROTULOS[nivel], dica };
  }

  return { REGRAS, SIMBOLOS, avaliar, juntar };
});
