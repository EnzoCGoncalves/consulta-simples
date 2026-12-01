/*
 * Roda na Consulta Optantes, só na janela que a extensão abriu.
 * Preenche o CNPJ e deixa o foco no botão Consultar: quem clica ou aperta Enter (e resolve o captcha, se aparecer) é você.
 * Nunca clica em Consultar nem mexe no captcha.
 */
(async () => {
  const L = self.LeitorReceita;
  const URL_CONSULTA = 'https://consopt.www8.receita.fazenda.gov.br/consultaoptantes';
  const ERROS = '.validation-summary-errors, .field-validation-error, .alert-danger, .alert-warning';
  const VERDE = '#2e7d32';
  const AZUL = '#1565c0';
  const VERMELHO = '#c62828';
  const pedir = (m) => chrome.runtime.sendMessage(m);
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

  function guardar(k, v) {
    try {
      if (v == null) sessionStorage.removeItem(k);
      else sessionStorage.setItem(k, v);
    } catch (e) {
      /* ignora */
    }
  }
  function lembrar(k) {
    try {
      return sessionStorage.getItem(k) || '';
    } catch (e) {
      return '';
    }
  }

  function faixa(texto, cor, botao) {
    let f = document.getElementById('cs-faixa');
    if (!f) {
      f = document.createElement('div');
      f.id = 'cs-faixa';
      document.documentElement.append(f); // fora do body: não entra no texto lido
    }
    f.style.cssText = `position:fixed;top:0;left:0;right:0;z-index:99999;padding:10px 14px;font:bold 15px Arial;color:#fff;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:40px;box-sizing:border-box;background:${cor}`;
    f.textContent = texto;
    f.title = texto;
    if (document.body) document.body.style.paddingTop = '48px';
    if (botao) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = botao.texto;
      b.style.cssText = 'margin-left:12px;color:#000;font:bold 13px Arial;cursor:pointer';
      b.addEventListener('click', botao.acao);
      f.append(b);
    }
  }

  const vez = await pedir({ tipo: 'vez' }).catch(() => null);
  if (!vez || !vez.minha) return;
  if (!vez.cnpj) {
    faixa(vez.total && vez.indice >= vez.total ? `Concluído: ${vez.total} de ${vez.total}. Pode voltar ao site.` : 'Consulta parada. Volte ao site para continuar.', AZUL);
    return;
  }

  function textoDaPagina() {
    if (!document.body) return '';
    const c = document.body.cloneNode(true);
    c.querySelectorAll('script, style, noscript').forEach((x) => x.remove());
    // Sem espaço entre as caixas, o textContent gruda um campo no outro.
    c.querySelectorAll('div, p, li, tr, td, th, span, br, h1, h2, h3, h4, h5').forEach((x) => x.after(' '));
    return c.textContent;
  }
  const campo = document.querySelector("input[name='Cnpj']");

  async function proximo(r) {
    if (!r || r.recusado || r.erro || r.minha === false) {
      faixa('A extensão não gravou esta consulta. Volte ao site e clique em continuar.', VERMELHO);
    } else if (!r.cnpj) {
      faixa(`Concluído: ${r.total} de ${r.total}. Pode voltar ao site.`, AZUL);
    } else {
      faixa(`Anotado (${r.indice} de ${r.total}). Indo para o próximo…`, AZUL);
      await dormir(200);
      location.assign(URL_CONSULTA);
    }
  }
  const pular = { texto: 'Pular', acao: async () => proximo(await pedir({ tipo: 'pular', cnpj: vez.cnpj })) };

  // 1) página em branco (cookie grande demais)
  if (!campo && !textoDaPagina().trim()) {
    const n = Number(lembrar('cs-branco') || 0);
    if (n >= 3) {
      faixa('A página da Receita veio em branco 3 vezes. Aguarde um pouco e aperte F5.', VERMELHO);
      return;
    }
    guardar('cs-branco', n + 1);
    await pedir({ tipo: 'cookie' });
    await dormir(1500 * (n + 1));
    location.assign(URL_CONSULTA);
    return;
  }
  guardar('cs-branco', null);

  // 2) resultado
  if (L.temResultado(textoDaPagina())) {
    let texto = textoDaPagina();
    const semEventos = () => !/Eventos? Futuros?/i.test(texto);
    if (semEventos()) {
      const mais = [...document.querySelectorAll('button, a')].find((b) => /mais informa/i.test(b.textContent));
      const envia = mais && mais.tagName === 'BUTTON' && mais.form && mais.type === 'submit';
      const navega = mais && mais.tagName === 'A' && !/^(#|javascript:|$)/.test(mais.getAttribute('href') || '');
      if (mais && !envia && !navega) {
        mais.click(); // só abre o quadro na própria página
        for (let i = 0; i < 10 && semEventos(); i++) {
          await dormir(150);
          texto = textoDaPagina();
        }
      }
    }
    // O resultado é mesmo do CNPJ pedido? (para uma filial, a Receita pode mostrar a matriz)
    const raiz = vez.cnpj.slice(0, 8);
    const naPagina = L.cnpjs(texto);
    const confere = naPagina.length ? naPagina.some((c) => c.slice(0, 8) === raiz) : lembrar('cs-enviado') === vez.cnpj;
    if (!confere) {
      faixa('Este resultado não é do CNPJ da vez e não foi anotado.', VERMELHO, { texto: 'Voltar', acao: () => location.assign(URL_CONSULTA) });
      return;
    }
    const dados = L.ler(texto);
    if (!dados.simples || !dados.ibs || !dados.cbs) {
      faixa('A página mudou e não consegui ler todos os campos. Nada foi anotado.', VERMELHO, pular);
      return;
    }
    guardar('cs-enviado', null);
    await proximo(await pedir({ tipo: 'resultado', cnpj: vez.cnpj, dados }));
    return;
  }

  // 3) formulário
  const botao = campo && [...document.querySelectorAll('button')].find((b) => /consultar/i.test(b.textContent));
  if (!botao) return;
  // O formulário não usa o cookie que cresce: apagar sempre, inclusive depois de captcha recusado ou resultado não anotado.
  await pedir({ tipo: 'cookie' }).catch(() => null);
  const erros = [
    ...new Set(
      [...document.querySelectorAll(ERROS)]
        .filter((x) => x.offsetParent)
        .map((x) => L.limpar(x.innerText.replace(/×/g, '')))
        .filter(Boolean)
    ),
  ];
  const tentou = lembrar('cs-enviado') === vez.cnpj;
  campo.value = vez.cnpj;
  campo.dispatchEvent(new Event('input', { bubbles: true }));
  window.addEventListener('pagehide', () => guardar('cs-enviado', campo.value)); // form.submit() não dispara "submit"
  // Um Enter por consulta: segurar a tecla não conta.
  document.addEventListener('keydown', (e) => e.key === 'Enter' && e.repeat && e.preventDefault(), true);
  // Sem rolar a página: o botão fica no mesmo ponto da janela em todos os CNPJs.
  window.scrollTo(0, 0);
  const focar = () => botao.focus({ preventScroll: true });
  focar();
  setTimeout(focar, 300);
  window.addEventListener('focus', focar);

  const posicao = `${vez.indice + 1} de ${vez.total}`;
  if (erros.some((e) => /captcha/i.test(e))) faixa(`${posicao}: a Receita recusou o captcha. Clique em Consultar de novo.`, VERMELHO, pular);
  else if (erros.length && tentou) faixa(`${posicao}: ${erros.join(' | ')}. Consultar tenta de novo.`, VERMELHO, pular);
  else faixa(`${posicao}: CNPJ ${vez.cnpj}. Clique em Consultar ou aperte Enter.`, VERDE);
})();
