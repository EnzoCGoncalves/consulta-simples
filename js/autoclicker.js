/* Auto clicker desta página: repete o clique no item escolhido. Não alcança outras janelas, abas ou a Receita. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const painel = $('autoClicker');
  const campos = { intervalo: $('acIntervalo'), espera: $('acEspera'), vezes: $('acVezes'), tipo: $('acTipo') };
  const escolher = $('acEscolher');
  const iniciar = $('acIniciar');
  const parar = $('acParar');
  const status = $('acStatus');
  const CHAVE = 'consultaSimples:autoClicker';
  // Apagar resultados, reiniciar a fila da Receita e abrir a escolha de arquivo não podem ser repetidos sem querer.
  const BLOQUEADOS = '#autoClicker, #limparCache, #receitaAbrir, #zona';

  let alvo = null;
  let escolhendo = false;
  let engolirClique = false;
  let timer = null;
  let feitos = 0;

  function numero(campo, min, max, padrao) {
    const n = campo.value.trim() === '' ? NaN : Number(campo.value.replace(',', '.'));
    const v = Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao;
    campo.value = v;
    return v;
  }
  function lerConfig() {
    return {
      intervalo: numero(campos.intervalo, 0.1, 3600, 1),
      espera: numero(campos.espera, 0, 3600, 3),
      vezes: Math.round(numero(campos.vezes, 0, 100000, 10)),
      tipo: campos.tipo.value === 'duplo' ? 'duplo' : 'simples',
    };
  }
  function guardar() {
    try {
      localStorage.setItem(CHAVE, JSON.stringify(lerConfig()));
    } catch (e) {
      /* sem armazenamento: só não lembra a configuração */
    }
  }
  function restaurar() {
    try {
      const c = JSON.parse(localStorage.getItem(CHAVE) || '{}');
      for (const k of Object.keys(campos)) if (c[k] != null) campos[k].value = c[k];
    } catch (e) {
      /* configuração ilegível: fica o padrão */
    }
    lerConfig();
  }

  const nomeDoAlvo = () => {
    const t = (alvo.textContent || alvo.getAttribute('aria-label') || alvo.id || alvo.tagName).replace(/\s+/g, ' ').trim();
    return `“${t.length > 50 ? `${t.slice(0, 50)}…` : t || alvo.tagName.toLowerCase()}”`;
  };
  const contados = () => `${feitos} ${feitos === 1 ? 'clique' : 'cliques'}`;

  function atualizar(texto) {
    const rodando = timer !== null;
    status.textContent = texto;
    iniciar.disabled = rodando || escolhendo || !alvo;
    escolher.disabled = rodando;
    escolher.textContent = escolhendo ? 'Cancelar escolha' : 'Escolher onde clicar';
    parar.hidden = !rodando;
    for (const c of Object.values(campos)) c.disabled = rodando;
    document.documentElement.classList.toggle('ac-escolhendo', escolhendo);
  }
  const pronto = () => atualizar(alvo ? `Alvo: ${nomeDoAlvo()}. Pronto para iniciar.` : 'Escolha onde clicar.');

  function definirAlvo(item) {
    escolhendo = false;
    const e = item && (item.closest('button, a, input, select, summary, label, td') || item);
    if (!e || e.closest(BLOQUEADOS)) {
      atualizar('Esse item não pode ser usado no auto clicker. Escolha outro.');
      return;
    }
    alvo = e;
    pronto();
  }

  function terminar(motivo) {
    clearTimeout(timer);
    timer = null;
    atualizar(`${motivo} ${contados()}.`);
  }

  function clicar(c) {
    if (!alvo.isConnected) {
      alvo = null;
      terminar('Parado: o item escolhido saiu da página.');
      return;
    }
    const disponivel = !alvo.disabled && alvo.getClientRects().length > 0;
    if (disponivel) {
      alvo.click();
      if (c.tipo === 'duplo') {
        alvo.click();
        alvo.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
      }
      feitos++;
      if (c.vezes && feitos >= c.vezes) {
        terminar('Concluído:');
        return;
      }
    }
    timer = setTimeout(clicar, c.intervalo * 1000, c);
    atualizar(disponivel ? `Clicando em ${nomeDoAlvo()}: ${contados()}${c.vezes ? ` de ${c.vezes}` : ''}. Esc para parar.` : `Esperando ${nomeDoAlvo()} ficar disponível: ${contados()}. Esc para parar.`);
  }

  escolher.addEventListener('click', () => {
    escolhendo = !escolhendo;
    if (escolhendo) atualizar('Clique no item da página que deve ser clicado. Esc cancela.');
    else pronto();
  });
  // pointerdown: um botão desativado não gera "click", mas também pode ser escolhido.
  document.addEventListener(
    'pointerdown',
    (e) => {
      engolirClique = false;
      if (!escolhendo || escolher.contains(e.target)) return;
      e.preventDefault();
      engolirClique = true; // o clique da escolha não aciona o item
      definirAlvo(e.target);
    },
    true
  );
  document.addEventListener(
    'click',
    (e) => {
      const daEscolha = escolhendo && !escolher.contains(e.target);
      if (!e.isTrusted || (!engolirClique && !daEscolha)) return;
      engolirClique = false;
      e.preventDefault();
      e.stopPropagation();
      if (daEscolha) definirAlvo(e.target); // escolha pelo teclado
    },
    true
  );
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (timer !== null) terminar('Parado:');
    else if (escolhendo) {
      escolhendo = false;
      pronto();
    }
  });

  iniciar.addEventListener('click', () => {
    if (!alvo || timer !== null) return;
    const c = lerConfig();
    guardar();
    feitos = 0;
    timer = setTimeout(clicar, c.espera * 1000, c);
    atualizar(`Começa em ${String(c.espera).replace('.', ',')} s. Esc para parar.`);
  });
  parar.addEventListener('click', () => terminar('Parado:'));
  for (const c of Object.values(campos)) c.addEventListener('change', guardar);

  restaurar();
  painel.hidden = false;
  pronto();
})();
