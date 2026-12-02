/* Aba Downloads: monta o .zip da extensão com os arquivos publicados junto com o site, então ele nunca fica velho. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const PASTA = 'extensao/';
  const NOME_ZIP = 'consulta-simples-extensao.zip';
  // Não aparece no manifesto: o fundo.js coloca a ponte.js na aba quando você clica no ícone.
  const FORA_DO_MANIFESTO = ['ponte.js'];

  const edge = /\bEdg\//.test(navigator.userAgent);
  const ENDERECO = edge ? 'edge://extensions' : 'chrome://extensions';

  async function buscar(caminho) {
    const r = await fetch(PASTA + caminho, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`${caminho} não foi encontrado (erro ${r.status})`);
    return r;
  }

  /** Todos os arquivos que a extensão usa, a partir do manifesto. */
  function arquivosDaExtensao(m) {
    const lista = ['manifest.json', m.background && m.background.service_worker, ...FORA_DO_MANIFESTO];
    for (const c of m.content_scripts || []) lista.push(...(c.js || []), ...(c.css || []));
    const icone = m.action && m.action.default_icon;
    for (const v of [m.icons, icone]) {
      if (typeof v === 'string') lista.push(v);
      else if (v) lista.push(...Object.values(v));
    }
    return [...new Set(lista.filter(Boolean))];
  }

  let pedido = null;
  function manifesto() {
    if (!pedido) {
      pedido = buscar('manifest.json').then((r) => r.json());
      pedido.catch(() => (pedido = null)); // tenta de novo no próximo clique
    }
    return pedido;
  }

  function salvar(blob, nome) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function status(texto, erro) {
    const p = $('statusExtensao');
    p.textContent = texto;
    p.style.color = erro ? 'var(--erro)' : '';
  }

  async function baixar() {
    const botao = $('baixarExtensao');
    botao.disabled = true;
    status('Preparando o arquivo…');
    try {
      if (!window.JSZip) throw new Error('a biblioteca de compactação não carregou; confira a internet e recarregue a página');
      const zip = new window.JSZip();
      const arquivos = arquivosDaExtensao(await manifesto());
      // Os arquivos vão na raiz do .zip: ao extrair, a pasta criada já é a que o Chrome pede.
      await Promise.all(arquivos.map(async (c) => zip.file(c, await (await buscar(c)).arrayBuffer())));
      salvar(await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/zip' }), NOME_ZIP);
      status(`Pronto: ${NOME_ZIP} foi para a pasta Downloads. Agora é o passo 2.`);
    } catch (e) {
      const local = location.protocol === 'file:' ? ' Com o site aberto direto do computador o navegador bloqueia isso: abra pelo endereço publicado.' : '';
      status(`Não deu para montar o arquivo: ${(e && e.message) || e}.${local}`, true);
    } finally {
      botao.disabled = false;
    }
  }

  async function copiar() {
    const botao = $('copiarEndereco');
    try {
      await navigator.clipboard.writeText(ENDERECO);
      botao.textContent = 'Copiado!';
    } catch (e) {
      // Sem acesso à área de transferência: deixa o texto selecionado para o Ctrl+C.
      const faixa = document.createRange();
      faixa.selectNodeContents($('endereco'));
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(faixa);
      botao.textContent = 'Aperte Ctrl+C';
    }
    setTimeout(() => (botao.textContent = 'Copiar'), 2500);
  }

  $('endereco').textContent = ENDERECO;
  $('baixarExtensao').addEventListener('click', baixar);
  $('copiarEndereco').addEventListener('click', copiar);
  manifesto().then(
    (m) => ($('versao').textContent = `Versão ${m.version}`),
    () => {} // o erro aparece se a pessoa clicar em Baixar
  );
})();
