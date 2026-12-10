/*
 * Repasse da Consulta Optantes da Receita pelo próprio site (rota /consultaoptantes, ver vercel.json).
 *
 * O navegador não deixa um site preencher nem ler uma página de outro endereço. Passando por aqui, a página da
 * Receita abre dentro do site com o endereço dele, e o site (js/optantes.js) cola o CNPJ e lê o resultado, como a
 * extensão fazia. Quem clica em Consultar e resolve o captcha continua sendo a pessoa: nada aqui mexe no captcha.
 *
 * Os cookies do portal ficam no navegador com o prefixo "receita-" e só valem em /consultaoptantes: os do site
 * nunca vão para a Receita, e os da Receita nunca se misturam aos do site.
 */
'use strict';

const ORIGEM = 'https://consopt.www8.receita.fazenda.gov.br';
const RAIZ = '/consultaoptantes';
const PREFIXO = 'receita-';
// A cada consulta o portal aumenta este cookie, até recusar a página (erro 431). O formulário não usa.
const COOKIE_QUE_CRESCE = '.AspNetCore.Mvc.CookieTempDataProvider';
const LIMITE_CORPO = 64 * 1024;
const ESPERA_MS = 25000;
const ESTATICO = /\.(css|js|png|jpe?g|gif|svg|ico|woff2?|ttf|eot|map)$/i;

/** Página curta que o site reconhece (id cs-erro) quando a da Receita não veio. */
function paginaDeErro(res, status, tipo, texto) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.end(`<!doctype html><meta charset="utf-8"><title>Consulta Optantes</title><p id="cs-erro" data-tipo="${tipo}">${texto}</p>`);
}

/**
 * Endereço na Receita do pedido, ou null se não for da Consulta Optantes.
 * `acao`: "novo" apaga o cookie que cresce; "zerar" apaga todos os do portal (depois de erro).
 */
function destino(urlPedido) {
  const u = new URL(urlPedido || '/', 'http://site.local');
  const via = u.searchParams.get('__caminho'); // a Vercel pode entregar o caminho por aqui (vercel.json)
  const acao = u.searchParams.get('__cs') || '';
  u.searchParams.delete('__caminho');
  u.searchParams.delete('__cs');
  const caminho = u.pathname === RAIZ || u.pathname.startsWith(`${RAIZ}/`) ? u.pathname : `${RAIZ}${via ? `/${via}` : ''}`;
  const alvo = new URL(caminho + u.search, ORIGEM); // resolve "..": o caminho é conferido depois disso
  if (alvo.origin !== ORIGEM || !(alvo.pathname === RAIZ || alvo.pathname.startsWith(`${RAIZ}/`))) return null;
  return { alvo, acao };
}

/** Cookies do portal guardados no navegador: [[nome na Receita, valor]]. */
function cookiesDoPortal(cabecalho) {
  return String(cabecalho || '')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.startsWith(PREFIXO))
    .map((s) => {
      const i = s.indexOf('=');
      return i < 0 ? [s.slice(PREFIXO.length), ''] : [s.slice(PREFIXO.length, i), s.slice(i + 1)];
    })
    .filter(([nome]) => nome);
}

const apagarCookie = (nome) => `${PREFIXO}${nome}=; Path=${RAIZ}; Max-Age=0; HttpOnly; SameSite=Strict`;

/** Cookie que a Receita mandou, guardado no navegador com o prefixo e só para /consultaoptantes. */
function guardarCookie(linha) {
  const [par, ...atributos] = String(linha).split(';').map((s) => s.trim());
  if (!par || !par.includes('=')) return null;
  const mantidos = atributos.filter((a) => a && !/^(domain|path)\s*=/i.test(a));
  return [`${PREFIXO}${par}`, `Path=${RAIZ}`, ...mantidos].join('; ');
}

/** Location da Receita apontando para o repasse (o mesmo caminho, sem o endereço da Receita). */
function ajustarLocation(valor, alvo) {
  if (!valor) return null;
  const u = new URL(valor, alvo);
  return u.origin === ORIGEM ? u.pathname + u.search + u.hash : u.href;
}

async function lerCorpo(req) {
  const partes = [];
  let tamanho = 0;
  for await (const parte of req) {
    tamanho += parte.length;
    if (tamanho > LIMITE_CORPO) return null;
    partes.push(typeof parte === 'string' ? Buffer.from(parte) : parte);
  }
  if (tamanho) return Buffer.concat(partes);
  // Se a Vercel já tiver lido o formulário, ele vem pronto em req.body.
  const b = req.body;
  if (typeof b === 'string' || Buffer.isBuffer(b)) return Buffer.from(b);
  if (b && typeof b === 'object') return Buffer.from(new URLSearchParams(b).toString());
  return Buffer.alloc(0);
}

function criarTratador({ buscar = (url, opcoes) => fetch(url, opcoes) } = {}) {
  return async function tratar(req, res) {
    // Só a própria página do site abre o repasse (a janela da verificação): links de fora e acesso direto, não.
    if (req.headers['sec-fetch-site'] !== 'same-origin') {
      return paginaDeErro(res, 403, 'bloqueado', 'Abra a Consulta Optantes pelo botão de verificação do site.');
    }
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) {
      res.setHeader('Allow', 'GET, HEAD, POST');
      return paginaDeErro(res, 405, 'metodo', 'Pedido não aceito.');
    }
    const d = destino(req.url);
    if (!d) return paginaDeErro(res, 404, 'caminho', 'Endereço fora da Consulta Optantes.');

    const descartados = [];
    const enviados = cookiesDoPortal(req.headers.cookie).filter(([nome]) => {
      const fora = d.acao === 'zerar' || (d.acao === 'novo' && nome.startsWith(COOKIE_QUE_CRESCE));
      if (fora) descartados.push(nome);
      return !fora;
    });

    const cabecalhos = {
      'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0',
      Accept: req.headers.accept || '*/*',
      'Accept-Language': req.headers['accept-language'] || 'pt-BR,pt;q=0.9',
    };
    if (enviados.length) cabecalhos.Cookie = enviados.map(([n, v]) => `${n}=${v}`).join('; ');
    let corpo;
    if (req.method === 'POST') {
      corpo = await lerCorpo(req);
      if (!corpo) return paginaDeErro(res, 413, 'tamanho', 'Pedido grande demais.');
      cabecalhos['Content-Type'] = req.headers['content-type'] || 'application/x-www-form-urlencoded';
      // O mesmo que o navegador mandaria com a página aberta direto na Receita.
      cabecalhos.Origin = ORIGEM;
      cabecalhos.Referer = `${ORIGEM}${RAIZ}`;
    }

    let r;
    try {
      r = await buscar(d.alvo.href, {
        method: req.method,
        headers: cabecalhos,
        body: corpo,
        redirect: 'manual', // o redirecionamento volta para o navegador, pelo repasse
        signal: AbortSignal.timeout(ESPERA_MS),
      });
    } catch (e) {
      const demorou = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
      return paginaDeErro(res, 502, demorou ? 'demora' : 'rede', demorou ? 'A Receita demorou demais para responder.' : 'Não deu para falar com a Receita.');
    }

    const cookies = [...descartados.map(apagarCookie)];
    for (const linha of typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : []) {
      const c = guardarCookie(linha);
      if (c) cookies.push(c);
    }
    // 431: os cookies cresceram demais. Já apaga todos, para a próxima tentativa abrir.
    if (r.status === 431) for (const [nome] of enviados) cookies.push(apagarCookie(nome));

    res.statusCode = r.status;
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
    const tipo = r.headers.get('content-type');
    if (tipo) res.setHeader('Content-Type', tipo);
    const local = ajustarLocation(r.headers.get('location'), d.alvo);
    if (local) res.setHeader('Location', local);
    const estatico = r.ok && ESTATICO.test(d.alvo.pathname);
    res.setHeader('Cache-Control', estatico ? 'public, max-age=3600, s-maxage=86400' : 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");

    if (req.method === 'HEAD') return res.end();
    let bytes = Buffer.from(await r.arrayBuffer());
    if (/text\/html/i.test(tipo || '')) {
      // Links absolutos da Receita passam a apontar para o repasse.
      bytes = Buffer.from(bytes.toString('utf8').replace(/https?:\/\/consopt\.www8\.receita\.fazenda\.gov\.br(?=\/consultaoptantes)/gi, ''));
    }
    res.end(bytes);
  };
}

module.exports = { criarTratador, destino, cookiesDoPortal, guardarCookie, ajustarLocation, ORIGEM, RAIZ, PREFIXO };
