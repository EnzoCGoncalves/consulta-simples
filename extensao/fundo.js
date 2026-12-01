/* Guarda a fila e os resultados, abre a janela da Receita e conecta a extensão ao site (só quando você clica no ícone). */
const URL_CONSULTA = 'https://consopt.www8.receita.fazenda.gov.br/consultaoptantes';
const HOST = 'consopt.www8.receita.fazenda.gov.br';
// A cada consulta o portal aumenta este cookie, até o servidor recusar a página (erro 431, tela em branco).
const COOKIE_QUE_CRESCE = '.AspNetCore.Mvc.CookieTempDataProvider';
const CNPJ = /^[0-9A-Z]{12}\d{2}$/;

const lerEstado = () => chrome.storage.local.get({ fila: [], indice: 0, rodando: false, janela: null, pulados: [] });

// Os cookies do portal não são "secure": sem a permissão http:// no manifesto, o Chrome os esconde daqui.
/** `tudo`: apaga todos os cookies desta página da Receita (só depois de um erro; o formulário cria os dele de novo). */
async function limparCookie(tudo) {
  const todos = await chrome.cookies.getAll({ domain: HOST });
  await Promise.all(
    todos
      .filter((c) => tudo || c.name.startsWith(COOKIE_QUE_CRESCE))
      .map((c) => chrome.cookies.remove({ url: `https://${c.domain.replace(/^\./, '')}${c.path}`, name: c.name }))
  );
}

const TENTATIVAS = 3;
const recuperando = new Set();

/** No erro 431 o Chrome mostra a página de erro dele, onde o receita.js não roda: quem limpa e volta é daqui. */
async function recuperarErro(abaId) {
  if (recuperando.has(abaId)) return;
  recuperando.add(abaId);
  try {
    const { janela, rodando, falhas } = await chrome.storage.local.get({ janela: null, rodando: false, falhas: 0 });
    const aba = await chrome.tabs.get(abaId);
    if (!rodando || aba.windowId !== janela || !(aba.url || '').startsWith(`https://${HOST}/`)) return;
    try {
      await chrome.scripting.executeScript({ target: { tabId: abaId }, func: () => true });
      return; // é a página normal
    } catch (e) {
      if (!/error page/i.test(String(e && e.message))) return;
    }
    if (falhas >= TENTATIVAS) {
      await chrome.storage.local.set({ rodando: false, falhas: 0 }); // o site volta a oferecer "Continuar"
      return;
    }
    await chrome.storage.local.set({ falhas: falhas + 1 });
    await limparCookie(true);
    await new Promise((r) => setTimeout(r, 1000 * (falhas + 1)));
    await chrome.tabs.update(abaId, { url: URL_CONSULTA });
  } catch (e) {
    /* a aba foi fechada */
  } finally {
    recuperando.delete(abaId);
  }
}

chrome.tabs.onUpdated.addListener((abaId, mudou) => {
  if (mudou.status === 'complete') recuperarErro(abaId);
});

async function abrirJanela() {
  const { janela } = await lerEstado();
  if (janela != null) {
    try {
      const [aba] = await chrome.tabs.query({ windowId: janela });
      if (aba) {
        await chrome.windows.update(janela, { focused: true });
        await chrome.tabs.update(aba.id, { url: URL_CONSULTA });
        return;
      }
    } catch (e) {
      /* a janela não existe mais */
    }
  }
  const w = await chrome.windows.create({ url: 'about:blank', type: 'popup', width: 760, height: 720, focused: true });
  await chrome.storage.local.set({ janela: w.id }); // antes de carregar o portal, para a página se reconhecer
  await chrome.tabs.update(w.tabs[0].id, { url: URL_CONSULTA });
}

async function chavesDeResultado() {
  const tudo = await chrome.storage.local.get(null);
  return Object.keys(tudo).filter((k) => k.startsWith('r:')).map((k) => [k, tudo[k]]);
}

async function tratarSite(msg) {
  if (msg.tipo === 'iniciar') {
    const fila = (Array.isArray(msg.fila) ? msg.fila : []).filter((c) => typeof c === 'string' && CNPJ.test(c)).slice(0, 50000);
    if (!fila.length) return { erro: 'lista vazia' };
    await chrome.storage.local.set({ fila, indice: 0, rodando: true, pulados: [], falhas: 0 });
    await limparCookie(true);
    await abrirJanela();
    return { total: fila.length };
  }
  if (msg.tipo === 'situacao') {
    const e = await lerEstado();
    return { total: e.fila.length, indice: e.indice, rodando: e.rodando, atual: e.rodando ? e.fila[e.indice] || null : null, pulados: e.pulados };
  }
  if (msg.tipo === 'resultados') return (await chavesDeResultado()).map(([, v]) => v);
  if (msg.tipo === 'limpar') {
    await chrome.storage.local.remove((await chavesDeResultado()).map(([k]) => k));
    await chrome.storage.local.set({ fila: [], indice: 0, rodando: false, pulados: [] });
  }
  return {};
}

/** Mensagens da página da Receita: só valem as da janela que a extensão abriu. */
async function tratarReceita(msg, aba) {
  const e = await lerEstado();
  if (!aba || aba.windowId !== e.janela) return { minha: false };
  const item = e.rodando ? e.fila[e.indice] : null;
  if (msg.tipo === 'vez') {
    await chrome.storage.local.set({ falhas: 0 }); // a página abriu
    return { minha: true, cnpj: item || null, indice: e.indice, total: e.fila.length };
  }
  if (msg.tipo === 'cookie') {
    await limparCookie();
    return {};
  }
  if ((msg.tipo === 'resultado' || msg.tipo === 'pular') && item && msg.cnpj === item) {
    const indice = e.indice + 1;
    const novo = { indice, rodando: indice < e.fila.length };
    if (msg.tipo === 'resultado') novo[`r:${item.slice(0, 8)}`] = Object.assign({}, msg.dados, { cnpj: item, em: Date.now() });
    else novo.pulados = e.pulados.concat(item);
    await chrome.storage.local.set(novo);
    await limparCookie();
    return { cnpj: e.fila[indice] || null, indice, total: e.fila.length };
  }
  return { recusado: true };
}

// Uma mensagem por vez, para duas respostas não mexerem na fila ao mesmo tempo.
let corrente = Promise.resolve();
chrome.runtime.onMessage.addListener((msg, sender, responder) => {
  const daReceita = !!(sender.url && sender.url.startsWith(`https://${HOST}/`));
  corrente = corrente
    .then(() => (daReceita ? tratarReceita(msg || {}, sender.tab) : tratarSite(msg || {})))
    .then(responder, (e) => responder({ erro: String((e && e.message) || e) }));
  return true;
});

chrome.windows.onRemoved.addListener(async (id) => {
  const { janela } = await lerEstado();
  if (id === janela) await chrome.storage.local.set({ janela: null, rodando: false });
});

chrome.action.onClicked.addListener(async (aba) => {
  let ok = false;
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: aba.id }, files: ['ponte.js'] });
    ok = !!(r && r.result);
  } catch (e) {
    ok = false;
  }
  chrome.action.setBadgeBackgroundColor({ color: ok ? '#2e7d32' : '#c62828' });
  chrome.action.setBadgeText({ tabId: aba.id, text: ok ? 'OK' : '?' });
});
