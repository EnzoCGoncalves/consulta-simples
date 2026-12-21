/*
 * Abas que não perdem o que está na tela.
 * index.html é só a moldura: cada aba (Consulta em lote, Entradas e Faturamento, Painel Tributário, Administração) abre numa janela
 * dentro dela na primeira vez e depois fica aberta, escondida, enquanto a pessoa está em outra aba. Trocar de aba só
 * mostra outra janela: a planilha enviada, os resultados, o que foi digitado e até uma consulta em andamento continuam
 * lá. Recarregar a página (F5) ou sair do sistema fecha as janelas; os arquivos enviados voltam porque ficam guardados
 * na conta da empresa (js/guardados.js), em qualquer computador, até alguém clicar em Limpar.
 *
 * Este arquivo vai na moldura (index.html, <html data-casca>) e no começo do <head> de cada aba:
 * - aba aberta sozinha (endereço digitado, favorito): vai para a moldura já nessa aba;
 * - aba dentro da moldura: os links das abas pedem a troca à moldura em vez de abrir a página de novo.
 * A moldura também guarda o que uma aba deixa para as outras (AbaDoSite.publicar / AbaDoSite.ler): o relatório da
 * Consulta em lote vai assim para Entradas e Faturamento, sem baixar e enviar de novo.
 */
(function () {
  'use strict';

  const ABAS = {
    consulta: { pagina: 'consulta.html', titulo: 'Consulta em lote' },
    movimentacao: { pagina: 'movimentacao.html', titulo: 'Entradas e Faturamento' },
    painel: { pagina: 'painel.html', titulo: 'Painel Tributário' },
    admin: { pagina: 'admin.html', titulo: 'Administração' },
  };
  const INICIAL = 'consulta';

  /** Nome da aba de um endereço (/movimentacao.html → 'movimentacao'), ou '' se não for uma aba. */
  function abaDoCaminho(caminho) {
    const arquivo = caminho.split('/').pop();
    if (arquivo === '' || arquivo === 'index.html') return INICIAL;
    for (const nome in ABAS) if (ABAS[nome].pagina === arquivo) return nome;
    return '';
  }

  /** Endereço da moldura já na aba: index.html, index.html#movimentacao… */
  const enderecoDaAba = (nome) => (nome === INICIAL ? 'index.html' : `index.html#${nome}`);

  // ------------------------------------------------------------ moldura (index.html)

  if (document.documentElement.hasAttribute('data-casca')) {
    const quadros = new Map();
    let ativa = '';

    const abaDaUrl = () => {
      const nome = location.hash.slice(1);
      return Object.prototype.hasOwnProperty.call(ABAS, nome) ? nome : INICIAL;
    };

    /** Documento da janela, quando já dá para mexer nele. */
    function documento(quadro) {
      try {
        const doc = quadro.contentDocument;
        return doc && doc.location.href !== 'about:blank' ? doc : null;
      } catch (e) {
        return null;
      }
    }

    function atualizarTitulo() {
      const doc = quadros.has(ativa) && documento(quadros.get(ativa));
      document.title = (doc && doc.title) || `${ABAS[ativa].titulo} – Consulta Simples em Lote`;
    }

    /** Leva o teclado para a aba que apareceu (no link dela, como se a página tivesse acabado de abrir). */
    function focar(quadro) {
      const doc = documento(quadro);
      const link = doc && doc.querySelector('nav.abas a[aria-current="page"]');
      if (link && !doc.documentElement.classList.contains('carregando')) link.focus({ preventScroll: true });
      else quadro.focus();
    }

    /** A janela da aba, aberta agora se ainda não estava (escondida, até mostrar). */
    function quadroDa(nome) {
      let quadro = quadros.get(nome);
      if (!quadro) {
        quadro = document.createElement('iframe');
        quadro.className = 'aba-quadro';
        quadro.title = ABAS[nome].titulo;
        quadro.src = ABAS[nome].pagina;
        quadro.addEventListener('load', () => {
          if (nome === ativa) atualizarTitulo();
        });
        document.body.append(quadro);
        quadros.set(nome, quadro);
      }
      return quadro;
    }

    function mostrar(nome, levarFoco) {
      const quadro = quadroDa(nome);
      ativa = nome;
      for (const [n, q] of quadros) q.classList.toggle('ativa', n === nome);
      try {
        const janela = quadro.contentWindow;
        janela.dispatchEvent(new janela.Event('aba:apareceu')); // a aba pode estar esperando a pessoa voltar
      } catch (e) {
        // janela ainda sem página
      }
      atualizarTitulo();
      if (levarFoco) focar(quadro);
    }

    /** O que uma aba deixou para as outras (chave → valor). Some ao recarregar a página, como o resto. */
    const dados = new Map();

    window.Abas = {
      /** Troca de aba sem recarregar nada; o Voltar do navegador volta para a aba anterior. */
      ir(nome) {
        if (!Object.prototype.hasOwnProperty.call(ABAS, nome)) return;
        if (nome !== ativa) history.pushState(null, '', nome === INICIAL ? location.pathname : `#${nome}`);
        mostrar(nome, true);
      },
      /** Guarda o valor e avisa as abas abertas (evento 'aba:dado', com a chave em detail). */
      publicar(chave, valor) {
        dados.set(chave, valor);
        for (const quadro of quadros.values()) {
          try {
            const janela = quadro.contentWindow;
            janela.dispatchEvent(new janela.CustomEvent('aba:dado', { detail: chave }));
          } catch (e) {
            // janela ainda sem página: ela lê o valor quando abrir
          }
        }
      },
      ler: (chave) => dados.get(chave),
      /** Abre a aba escondida, sem trocar de aba (ex.: o Painel pede Entradas e Faturamento, que traz o que estava guardado). */
      carregar(nome) {
        if (Object.prototype.hasOwnProperty.call(ABAS, nome)) quadroDa(nome);
      },
    };
    window.addEventListener('popstate', () => mostrar(abaDaUrl(), true));
    window.addEventListener('hashchange', () => abaDaUrl() !== ativa && mostrar(abaDaUrl(), true));
    mostrar(abaDaUrl(), false);
    return;
  }

  // ------------------------------------------------------------ cada aba

  const nome = abaDoCaminho(location.pathname);
  if (!nome) return;

  if (window.top === window) {
    // Enquanto a moldura não abre, esta página nem confere o login (js/sessao.js) nem começa nada.
    document.documentElement.removeAttribute('data-exigir');
    location.replace(enderecoDaAba(nome));
    return;
  }

  let moldura = null;
  try {
    if (window.parent.location.origin === location.origin && window.parent.Abas) moldura = window.parent.Abas;
  } catch (e) {
    // dentro de uma página de outro endereço: segue como página comum
  }
  if (!moldura) return;

  window.AbaDoSite = {
    /** Para a página saber se a pessoa está vendo esta aba (o evento 'aba:apareceu' avisa quando ela volta). */
    aparecendo: () => !!window.frameElement && window.frameElement.classList.contains('ativa'),
    /** Deixa um valor para as outras abas (null tira); elas recebem o evento 'aba:dado'. */
    publicar: (chave, valor) => moldura.publicar(chave, valor),
    /** O valor que outra aba deixou (undefined se nenhuma deixou). */
    ler: (chave) => moldura.ler(chave),
    /** Abre outra aba escondida, para ela trabalhar sem a pessoa sair desta. */
    carregar: (aba) => moldura.carregar(aba),
  };

  document.addEventListener('click', (ev) => {
    if (ev.defaultPrevented || ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) return;
    const link = ev.target.closest && ev.target.closest('a[href]');
    if (!link || link.target || link.hasAttribute('download') || (link.getAttribute('href') || '').startsWith('#')) return;
    const destino = new URL(link.href, location.href);
    if (destino.origin !== location.origin) return;
    const aba = abaDoCaminho(destino.pathname);
    if (!aba) return;
    ev.preventDefault();
    moldura.ir(aba);
  });
})();
