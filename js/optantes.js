/*
 * Verificação automática na Consulta Optantes da Receita, dentro do próprio site (sem extensão).
 * A página da Receita abre numa janela do site pelo endereço /consultaoptantes (api/_receita.js repassa ao portal),
 * então o site pode colar o CNPJ e ler o resultado. Quem resolve o captcha é a pessoa: este arquivo nunca mexe nele.
 * Quem clica em Consultar (ou aperta Enter) é a pessoa ou, se estiver ligado, o clique automático abaixo.
 *
 * Clique automático (configurado na Administração): depois do atraso, o site clica em Consultar no ponto configurado,
 * como um clique de mouse; espera o atraso de novo e, se a página ainda estiver no formulário, clica mais uma vez.
 * Só clica se o ponto estiver em cima do botão Consultar (nunca no captcha), e não clica se a pessoa mexer no formulário
 * antes, se a Receita recusou a tentativa anterior, se o formulário já foi enviado, se o desafio do captcha estiver
 * aberto ou se já fez 2 rodadas de cliques no mesmo CNPJ. O captcha, se aparecer, continua com a pessoa.
 *
 * Uso: const v = ConsultaOptantes.criar({ aoResultado(r), aoMudar(situacao), obterClique() }); v.iniciar([cnpj, ...]).
 * aoResultado recebe { cnpj, em, nome, simples, simei, ibs, cbs, eventos... } (o formato de N.validarReceita).
 * obterClique devolve { ligado, atraso (s), x, y } (js/base.js) ou null (sem clique automático).
 */
(function () {
  'use strict';

  const L = window.LeitorReceita;
  const URL_CONSULTA = '/consultaoptantes';
  const CNPJ = /^[0-9A-Z]{12}\d{2}$/;
  const ERROS = '.validation-summary-errors, .field-validation-error, .alert-danger, .alert-warning';
  const TENTATIVAS = 3;
  const CLIQUES_POR_RODADA = 2; // clica, espera o atraso e clica de novo
  const RODADAS_POR_CNPJ = 2; // a página do formulário pode voltar sem erro: no máximo 2 rodadas por CNPJ
  const APERTO_MS = 100; // entre apertar e soltar o botão do mouse
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
  const formatar = (c) => `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;

  function textoDaPagina(doc) {
    if (!doc.body) return '';
    const c = doc.body.cloneNode(true);
    c.querySelectorAll('script, style, noscript').forEach((x) => x.remove());
    // Sem espaço entre as caixas, o textContent gruda um campo no outro.
    c.querySelectorAll('div, p, li, tr, td, th, span, br, h1, h2, h3, h4, h5').forEach((x) => x.after(' '));
    return c.textContent;
  }

  /** O captcha da Receita já se ligou ao botão? Antes disso, o clique mandaria o formulário sem ele. */
  const captchaPronto = (janela, botao) => !!(janela.hcaptcha && botao.hasAttribute('data-hcaptcha-widget-id'));

  /** O desafio do captcha (as imagens para escolher) está aberto? Aí ninguém clica por cima: o captcha é da pessoa. */
  function desafioAberto(doc) {
    return [...doc.querySelectorAll('iframe')].some((f) => {
      if (!/hcaptcha/i.test(f.src) || !/challenge/i.test(f.src)) return false;
      const r = f.getBoundingClientRect();
      const estilo = doc.defaultView.getComputedStyle(f);
      return r.width > 0 && r.height > 0 && estilo.visibility !== 'hidden' && estilo.display !== 'none';
    });
  }

  /** Um clique de mouse no ponto (x, y): aperta, espera um instante e solta, no elemento que está ali. */
  async function clicar(janela, alvo, x, y, vale) {
    const comum = { bubbles: true, cancelable: true, composed: true, view: janela, clientX: x, clientY: y, button: 0, detail: 1 };
    const ponteiro = { pointerId: 1, pointerType: 'mouse', isPrimary: true };
    const Ponteiro = janela.PointerEvent || janela.MouseEvent;
    const Mouse = janela.MouseEvent;
    alvo.dispatchEvent(new Ponteiro('pointerdown', Object.assign({}, comum, ponteiro, { buttons: 1 })));
    alvo.dispatchEvent(new Mouse('mousedown', Object.assign({}, comum, { buttons: 1 })));
    await dormir(APERTO_MS);
    if (!vale()) return;
    alvo.dispatchEvent(new Ponteiro('pointerup', Object.assign({}, comum, ponteiro, { buttons: 0 })));
    alvo.dispatchEvent(new Mouse('mouseup', Object.assign({}, comum, { buttons: 0 })));
    alvo.dispatchEvent(new Mouse('click', Object.assign({}, comum, { buttons: 0 })));
  }

  function criar({ aoResultado, aoMudar, obterClique }) {
    const e = { fila: [], indice: 0, rodando: false, pulados: [], falhas: 0, enviado: '', automaticos: 0 };
    let geracao = 0; // cada página que abre na janela ganha um número: o que ficou de uma página anterior para
    const ui = {};

    const vez = () => (e.rodando ? e.fila[e.indice] || null : null);
    const situacao = () => ({ total: e.fila.length, indice: e.indice, rodando: e.rodando, atual: vez(), pulados: e.pulados.slice() });
    const avisar = () => aoMudar(situacao());

    function montar() {
      if (ui.janela) return;
      const janela = document.createElement('dialog');
      janela.className = 'janela-receita';
      janela.setAttribute('aria-label', 'Consulta Optantes da Receita');
      const cab = document.createElement('div');
      cab.className = 'janela-cab';
      const status = document.createElement('p');
      status.className = 'janela-status';
      status.setAttribute('aria-live', 'polite');
      const acao = document.createElement('button');
      acao.type = 'button';
      acao.className = 'botao';
      acao.hidden = true;
      const pular = document.createElement('button');
      pular.type = 'button';
      pular.className = 'botao';
      pular.textContent = 'Pular este CNPJ';
      const fechar = document.createElement('button');
      fechar.type = 'button';
      fechar.className = 'botao';
      fechar.textContent = 'Fechar';
      cab.append(status, acao, pular, fechar);
      const quadro = document.createElement('iframe');
      quadro.title = 'Consulta Optantes da Receita Federal';
      quadro.setAttribute('autofocus', '');
      const mira = document.createElement('div'); // onde o clique automático vai acontecer (não pega cliques)
      mira.className = 'janela-mira';
      mira.hidden = true;
      mira.setAttribute('aria-hidden', 'true');
      const area = document.createElement('div');
      area.className = 'janela-quadro';
      area.append(quadro, mira);
      janela.append(cab, area);
      document.body.append(janela);

      quadro.addEventListener('load', () => aoCarregar().catch((x) => mostrar(`Erro inesperado: ${(x && x.message) || x}`, 'erro')));
      pular.addEventListener('click', () => {
        const c = vez();
        if (!c) return;
        e.pulados.push(c);
        avancar('Pulado.');
      });
      fechar.addEventListener('click', () => janela.close());
      janela.addEventListener('close', parar); // também pelo Esc
      acao.addEventListener('click', () => ui.aoAcao && ui.aoAcao());
      Object.assign(ui, { janela, status, acao, pular, quadro, mira });
    }

    /** Mostra a mira no ponto (x, y) da página da Receita; sem argumentos, esconde. */
    function marcar(x, y) {
      ui.mira.hidden = x == null;
      if (x == null) return;
      ui.mira.style.left = `${x}px`;
      ui.mira.style.top = `${y}px`;
    }

    /** Texto de cima da janela. `tipo`: ok | info | erro. `botao`: { texto, acao } extra ao lado. */
    function mostrar(texto, tipo, botao) {
      ui.status.textContent = texto;
      ui.status.title = texto;
      ui.status.dataset.tipo = tipo;
      ui.acao.hidden = !botao;
      ui.acao.textContent = botao ? botao.texto : '';
      ui.aoAcao = botao ? botao.acao : null;
      ui.pular.disabled = !vez();
    }

    /** Abre o formulário na janela. "novo" tira o cookie que cresce; "zerar" tira todos (depois de erro). */
    function ir(modo) {
      const url = new URL(`${URL_CONSULTA}?__cs=${modo}`, location.href).href;
      try {
        ui.quadro.contentWindow.location.replace(url); // sem encher o histórico do Voltar
      } catch (x) {
        ui.quadro.src = url;
      }
    }

    function avancar(texto) {
      geracao++;
      e.indice++;
      e.falhas = 0;
      e.automaticos = 0;
      if (e.indice >= e.fila.length) {
        concluir();
        return;
      }
      avisar();
      mostrar(`${texto} Indo para o próximo (${e.indice + 1} de ${e.fila.length})…`, 'info');
      ir('novo');
    }

    function concluir() {
      e.rodando = false;
      if (ui.janela.open) ui.janela.close(); // o "close" chama parar(), que avisa o site
      else parar();
    }

    function parar() {
      geracao++;
      e.rodando = false;
      if (ui.quadro) {
        marcar();
        ui.quadro.src = 'about:blank';
      }
      avisar();
    }

    /**
     * Conta o atraso e clica em Consultar no ponto configurado; conta o atraso de novo e clica mais uma vez, se a
     * página ainda estiver no formulário. Para se a página mudar ou começar a ir para o resultado, se a pessoa mexer no
     * formulário (clique ou tecla de verdade) ou se a janela fechar. O captcha fica com a pessoa.
     */
    async function cliqueAutomatico(g, doc, botao, cfg, posicao, cnpj) {
      const janela = doc.defaultView;
      let assumiu = false;
      let saindo = false; // o formulário foi enviado: a página já está indo para o resultado
      const daPessoa = (ev) => {
        if (ev.isTrusted) assumiu = true;
      };
      doc.addEventListener('pointerdown', daPessoa, true);
      doc.addEventListener('keydown', daPessoa, true);
      janela.addEventListener('beforeunload', () => {
        saindo = true;
      });
      const vale = () => g === geracao && e.rodando && !assumiu && !saindo;
      const manual = `${posicao}: CNPJ ${formatar(cnpj)}. Clique em Consultar ou aperte Enter.`;
      const consultando = `${posicao}: consultando. Se aparecer o captcha, resolva; o resultado entra sozinho.`;

      async function contar(texto) {
        marcar(cfg.x, cfg.y);
        try {
          const fim = Date.now() + cfg.atraso * 1000;
          let mostrado = -1;
          while (vale() && Date.now() < fim) {
            const falta = Math.ceil((fim - Date.now()) / 1000);
            if (falta !== mostrado) {
              mostrado = falta;
              mostrar(`${posicao}: CNPJ ${formatar(cnpj)}. ${texto} em ${falta} s.`, 'ok');
            }
            await dormir(Math.min(100, Math.max(0, fim - Date.now())));
          }
          for (let i = 0; i < 50 && vale() && !captchaPronto(janela, botao); i++) await dormir(200);
        } finally {
          if (g === geracao) marcar();
        }
      }

      for (let n = 1; n <= CLIQUES_POR_RODADA; n++) {
        const primeiro = n === 1;
        await contar(primeiro ? 'Clique automático' : 'Segundo clique');
        if (g !== geracao || !e.rodando || saindo) return;
        if (assumiu) return mostrar(primeiro ? manual : consultando, 'ok');
        if (!captchaPronto(janela, botao)) return mostrar(`${posicao}: o captcha da Receita não carregou. Clique em Consultar você mesmo.`, 'erro');
        if (!primeiro && desafioAberto(doc)) return mostrar(consultando, 'ok');
        const alvo = doc.elementFromPoint(cfg.x, cfg.y);
        if (!alvo || !botao.contains(alvo)) {
          if (!primeiro) return mostrar(consultando, 'ok'); // algo do captcha por cima do botão: fica com a pessoa
          return mostrar(`${posicao}: o ponto do clique automático (${cfg.x} × ${cfg.y}) não está no botão Consultar. Clique você e ajuste o ponto na Administração.`, 'erro');
        }
        if (primeiro) e.automaticos++;
        mostrar(`${posicao}: clicando em Consultar${primeiro ? '' : ' de novo'}…`, 'info');
        await clicar(janela, alvo, cfg.x, cfg.y, vale);
        if (vale()) mostrar(consultando, 'ok');
      }
    }

    /** Página aberta que não é o formulário nem o resultado (em branco, erro do portal ou do repasse). */
    async function falhou(g, motivo) {
      if (e.falhas >= TENTATIVAS) {
        mostrar(`A página da Receita não abriu ${TENTATIVAS} vezes${motivo ? ` (${motivo})` : ''}. Aguarde um pouco e tente de novo.`, 'erro', {
          texto: 'Tentar de novo',
          acao: () => {
            e.falhas = 0;
            mostrar('Abrindo a Consulta Optantes…', 'info');
            ir('zerar');
          },
        });
        return;
      }
      e.falhas++;
      mostrar(`A página da Receita não abriu${motivo ? ` (${motivo})` : ''}. Tentando de novo (${e.falhas} de ${TENTATIVAS})…`, 'info');
      await dormir(1500 * e.falhas);
      if (g === geracao && e.rodando) ir('zerar');
    }

    async function aoCarregar() {
      const g = ++geracao;
      marcar(); // a mira volta só se esta página for o formulário com clique automático
      const cnpj = vez();
      if (!cnpj) return;
      let doc = null;
      try {
        doc = ui.quadro.contentDocument;
      } catch (x) {
        doc = null;
      }
      if (doc && doc.location.href === 'about:blank') return; // a janela antes da primeira página
      if (!doc || !doc.location.pathname.startsWith(URL_CONSULTA)) {
        mostrar('A janela saiu da Consulta Optantes.', 'erro', { texto: 'Voltar à consulta', acao: () => ir('novo') });
        return;
      }

      let texto = textoDaPagina(doc);
      const doRepasse = doc.getElementById('cs-erro');
      if (doRepasse && doRepasse.dataset.tipo === 'bloqueado') {
        mostrar(doRepasse.textContent, 'erro');
        return;
      }

      // 1) resultado
      if (!doRepasse && L.temResultado(texto)) {
        e.falhas = 0;
        const semEventos = () => !/Eventos? Futuros?/i.test(texto);
        if (semEventos()) {
          const mais = [...doc.querySelectorAll('button, a')].find((b) => /mais informa/i.test(b.textContent));
          const envia = mais && mais.tagName === 'BUTTON' && mais.form && mais.type === 'submit';
          const navega = mais && mais.tagName === 'A' && !/^(#|javascript:|$)/.test(mais.getAttribute('href') || '');
          if (mais && !envia && !navega) {
            mais.click(); // só abre o quadro na própria página
            for (let i = 0; i < 10 && semEventos(); i++) {
              await dormir(150);
              if (g !== geracao) return;
              texto = textoDaPagina(doc);
            }
          }
        }
        // O resultado é mesmo do CNPJ pedido? (para uma filial, a Receita pode mostrar a matriz)
        const naPagina = L.cnpjs(texto);
        const confere = naPagina.length ? naPagina.some((c) => c.slice(0, 8) === cnpj.slice(0, 8)) : e.enviado === cnpj;
        if (!confere) {
          mostrar('Este resultado não é do CNPJ da vez e não foi anotado.', 'erro', { texto: 'Voltar', acao: () => ir('novo') });
          return;
        }
        const dados = L.ler(texto);
        if (!dados.simples || !dados.ibs || !dados.cbs) {
          mostrar('A página mudou e não consegui ler todos os campos. Nada foi anotado.', 'erro');
          return;
        }
        e.enviado = '';
        aoResultado(Object.assign({}, dados, { cnpj, em: Date.now() }));
        avancar(`Anotado (${e.indice + 1} de ${e.fila.length}).`);
        return;
      }

      // 2) formulário
      const campo = doc.querySelector("input[name='Cnpj']");
      const botao = campo && [...doc.querySelectorAll('button')].find((b) => /consultar/i.test(b.textContent));
      if (doRepasse || !botao) {
        await falhou(g, doRepasse ? doRepasse.textContent.replace(/\.$/, '') : '');
        return;
      }
      e.falhas = 0;
      const janela = doc.defaultView;
      const erros = [
        ...new Set(
          [...doc.querySelectorAll(ERROS)]
            .filter((x) => x.offsetParent)
            .map((x) => L.limpar(x.innerText.replace(/×/g, '')))
            .filter(Boolean)
        ),
      ];
      const tentou = e.enviado === cnpj;
      campo.value = cnpj;
      campo.dispatchEvent(new janela.Event('input', { bubbles: true }));
      janela.addEventListener('pagehide', () => {
        if (g === geracao) e.enviado = campo.value; // form.submit() não dispara "submit"
      });
      // Um Enter por consulta: segurar a tecla não conta.
      doc.addEventListener('keydown', (ev) => ev.key === 'Enter' && ev.repeat && ev.preventDefault(), true);
      // Sem rolar a página: o botão fica no mesmo ponto da janela em todos os CNPJs.
      janela.scrollTo(0, 0);
      const focar = () => {
        if (g !== geracao) return;
        ui.quadro.focus();
        botao.focus({ preventScroll: true });
      };
      focar();
      setTimeout(focar, 300);
      janela.addEventListener('focus', focar);

      const posicao = `${e.indice + 1} de ${e.fila.length}`;
      const cfg = obterClique ? obterClique() : null;
      // Depois de uma recusa da Receita, quem tenta de novo é a pessoa.
      if (erros.some((x) => /captcha/i.test(x))) mostrar(`${posicao}: a Receita recusou o captcha. Clique em Consultar de novo.`, 'erro');
      else if (erros.length && tentou) mostrar(`${posicao}: ${erros.join(' | ')}. Consultar tenta de novo.`, 'erro');
      else if (cfg && cfg.ligado && !erros.length && e.automaticos < RODADAS_POR_CNPJ) await cliqueAutomatico(g, doc, botao, cfg, posicao, cnpj);
      else mostrar(`${posicao}: CNPJ ${formatar(cnpj)}. Clique em Consultar ou aperte Enter.`, 'ok');
    }

    function iniciar(lista) {
      const fila = [...new Set((Array.isArray(lista) ? lista : []).filter((c) => typeof c === 'string' && CNPJ.test(c)))];
      if (!fila.length) return;
      montar();
      Object.assign(e, { fila, indice: 0, rodando: true, pulados: [], falhas: 0, enviado: '', automaticos: 0 });
      geracao++;
      if (!ui.janela.open) ui.janela.showModal();
      mostrar('Abrindo a Consulta Optantes…', 'info');
      avisar();
      ir('zerar'); // começa sem cookies velhos do portal
    }

    return { iniciar, situacao };
  }

  window.ConsultaOptantes = { criar };
})();
