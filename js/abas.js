/*
 * Abas que não perdem o que está na tela.
 * index.html é só a moldura: cada aba (Consulta em lote, Fornecedores, Movimentação, Administração) abre numa janela
 * dentro dela na primeira vez e depois fica aberta, escondida, enquanto a pessoa está em outra aba. Trocar de aba só
 * mostra outra janela: a planilha enviada, os resultados, o que foi digitado e até uma consulta em andamento continuam
 * lá. Recarregar a página (F5) ou sair do sistema começa tudo de novo.
 *
 * Este arquivo vai na moldura (index.html, <html data-casca>) e no começo do <head> de cada aba:
 * - aba aberta sozinha (endereço digitado, favorito): vai para a moldura já nessa aba;
 * - aba dentro da moldura: os links das abas pedem a troca à moldura em vez de abrir a página de novo.
 */
(function () {
  'use strict';

  const ABAS = {
    consulta: { pagina: 'consulta.html', titulo: 'Consulta em lote' },
    fornecedores: { pagina: 'fornecedores.html', titulo: 'Fornecedores' },
    movimentacao: { pagina: 'movimentacao.html', titulo: 'Movimentação' },
    admin: { pagina: 'admin.html', titulo: 'Administração' },
  };
  const INICIAL = 'consulta';

  /** Nome da aba de um endereço (/fornecedores.html → 'fornecedores'), ou '' se não for uma aba. */
  function abaDoCaminho(caminho) {
    const arquivo = caminho.split('/').pop();
    if (arquivo === '' || arquivo === 'index.html') return INICIAL;
    for (const nome in ABAS) if (ABAS[nome].pagina === arquivo) return nome;
    return '';
  }

  /** Endereço da moldura já na aba: index.html, index.html#fornecedores… */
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

    function mostrar(nome, levarFoco) {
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

    window.Abas = {
      /** Troca de aba sem recarregar nada; o Voltar do navegador volta para a aba anterior. */
      ir(nome) {
        if (!Object.prototype.hasOwnProperty.call(ABAS, nome)) return;
        if (nome !== ativa) history.pushState(null, '', nome === INICIAL ? location.pathname : `#${nome}`);
        mostrar(nome, true);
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

  /** Para a página saber se a pessoa está vendo esta aba (o evento 'aba:apareceu' avisa quando ela volta). */
  window.AbaDoSite = { aparecendo: () => !!window.frameElement && window.frameElement.classList.contains('ativa') };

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
