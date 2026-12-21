/*
 * Interface da Consulta em lote (consulta.html): uma planilha por vez, mais os CNPJs digitados no formulário.
 * A lógica (CNPJ, APIs, Excel) fica em nucleo.js; os resultados salvos, no servidor, em base.js; a planilha guardada
 * na conta da empresa (vale em qualquer computador) até Limpar arquivo, em guardados.js.
 */
(function () {
  'use strict';

  const N = window.Nucleo;
  const R = window.Relatorio;
  const B = window.Base;
  const $ = (id) => document.getElementById(id);
  const el = {
    zona: $('zona'),
    arquivo: $('arquivo'),
    modelo: $('modelo'),
    resumo: $('resumo'),
    guardado: $('guardado'),
    limparArquivo: $('limparArquivo'),
    erro: $('erro'),
    iniciar: $('iniciar'),
    cancelar: $('cancelar'),
    baixar: $('baixar'),
    pausa: $('pausa'),
    simultaneas: $('simultaneas'),
    consultarDeNovo: $('consultarDeNovo'),
    limparCache: $('limparCache'),
    infoCache: $('infoCache'),
    avisoBase: $('avisoBase'),
    // CNPJ digitado
    formNovo: $('formNovo'),
    novoCnpj: $('novoCnpj'),
    novoNome: $('novoNome'),
    avisoNovo: $('avisoNovo'),
    progresso: $('progresso'),
    barra: $('barra'),
    barraTrilho: $('barraTrilho'),
    textoProgresso: $('textoProgresso'),
    detalhe: $('detalhe'),
    cartaoRelatorio: $('cartaoRelatorio'),
    relTotal: $('relTotal'),
    relGrupos: $('relGrupos'),
    relAviso: $('relAviso'),
    cartaoTabela: $('cartaoTabela'),
    contagem: $('contagem'),
    corpo: $('corpo'),
    receitaStatus: $('receitaStatus'),
    receitaAbrir: $('receitaAbrir'),
    cartaoSemi: $('cartaoSemi'),
    semiContagem: $('semiContagem'),
    semiBarra: $('semiBarra'),
    semiTrilho: $('semiTrilho'),
    semiRolagem: $('semiRolagem'),
    semiCorpo: $('semiCorpo'),
  };

  const estado = {
    nomeArquivo: '',
    nomeAba: '',
    linhas: [], // uma por linha da planilha
    unicos: [], // CNPJs válidos sem repetição, na ordem em que aparecem
    porCnpj: new Map(), // cnpj → linhas da planilha com esse CNPJ
    porRaiz: new Map(), // raiz do CNPJ → CNPJs da mesma empresa (matriz primeiro)
    consultas: new Map(), // cnpj → resposta da consulta principal (Simples/SIMEI)
    receita: new Map(), // raiz do CNPJ → resultado da Consulta Optantes (verificação automática)
    verificacao: { total: 0, indice: 0, rodando: false, atual: null, pulados: [] }, // a janela da Receita (optantes.js)
    clique: null, // clique automático no Consultar (Administração), quando o login terminar
    abertaEm: Date.now(),
    rodando: false,
    faseSimples: false, // true enquanto a consulta principal está em andamento
    executou: false,
    cancelado: false,
    filtro: '', // grupo do relatório mostrado na tabela ('' = todos)
    controle: null,
    consultor: N.criarConsultor(), // um só por página: guarda o horário da próxima vez da CNPJá
    base: null, // resultados salvos da empresa (base.js), quando o login terminar
    empresa: null, // { id, nome, cnpj } da empresa logada
    salvos: null, // quantos CNPJs a empresa tem salvos e valendo (null = não sei)
    perfil: null, // usuário logado (para o registro de uso)
    receitaContada: new Set(), // resultados da Receita já registrados no uso (cnpj:instante)
    ocupado: false, // lendo a planilha
    bytesArquivo: null, // a planilha enviada, para guardar na conta da empresa
  };

  /** O que fica guardado na conta da empresa (guardados.js), quando o login terminar. */
  let guardados = null;
  const G_CONSULTA = 'consulta'; // a planilha, os CNPJs digitados e se já foi consultada
  const G_RELATORIO = 'relatorio-consulta'; // o relatório que vai para Entradas e Faturamento

  /** Abre a base da empresa assim que o login é confirmado. null se foi para a tela de login. */
  const basePronta = (async () => {
    const r = await window.Sessao.pronto;
    if (!r) return null;
    estado.perfil = r.perfil;
    estado.empresa = r.perfil.empresa;
    if (window.Guardados) guardados = window.Guardados.abrir(r.perfil.empresa.id);
    B.lerClique(window.Sessao.obterCliente()).then((c) => (estado.clique = c.clique));
    estado.base = await B.abrir({
      sb: window.Sessao.obterCliente(),
      empresaId: r.perfil.empresa.id,
      grupo: window.Sessao.idsDoGrupo ? await window.Sessao.idsDoGrupo(r.perfil.empresa.id) : null, // matriz e filiais: os resultados valem no grupo
      validarReceita: N.validarReceita,
      aoFalhar: avisarFalhaBase,
    });
    return estado.base;
  })();

  const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  // ------------------------------------------------------------ utilidades

  function mostrarErro(msg) {
    el.erro.textContent = msg;
    el.erro.hidden = !msg;
  }

  function bibliotecasCarregadas() {
    if (typeof window.XLSX === 'undefined') {
      mostrarErro(
        'Não foi possível carregar a biblioteca de planilhas (SheetJS). Verifique a conexão com a internet e recarregue a página.'
      );
      return false;
    }
    return true;
  }

  function formatarDuracao(ms) {
    const s = Math.max(1, Math.round(ms / 1000));
    if (s < 60) return `${s} s`;
    const min = Math.round(s / 60);
    return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
  }

  function salvarArquivo(bytes, nome) {
    const blob = new Blob([bytes], { type: MIME_XLSX });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function numero(input, padrao, min, max) {
    const v = parseFloat(String(input.value).replace(',', '.'));
    return Number.isFinite(v) ? Math.min(Math.max(v, min), max) : padrao;
  }
  const pausaMs = () => Math.round(numero(el.pausa, 0.5, 0, 10) * 1000);
  const simultaneas = () => Math.round(numero(el.simultaneas, 3, 1, 5));
  /** Marcou "Consultar tudo de novo": não usa nada salvo antes de abrir esta página. */
  const forcar = () => !!(el.consultarDeNovo && el.consultarDeNovo.checked);
  const plural = (n, s, p) => (n === 1 ? s : p);

  function erroCancelado() {
    const e = new Error('Consulta cancelada');
    e.name = 'AbortError';
    return e;
  }

  // ------------------------------------------------------------ resultados salvos (servidor)

  const falhasAvisadas = new Set();
  function avisarFalhaBase(tipo, e) {
    console.warn(`Resultados salvos (${tipo}):`, e);
    if (falhasAvisadas.has(tipo) || !el.avisoBase) return;
    falhasAvisadas.add(tipo);
    const textos = {
      ler: 'Não deu para ler os resultados salvos da empresa: tudo será consultado de novo. A consulta funciona normalmente.',
      gravar: 'Não deu para salvar os resultados no servidor. Eles valem nesta página, mas não ficam salvos para a próxima vez.',
    };
    el.avisoBase.textContent = [el.avisoBase.textContent, textos[tipo]].filter(Boolean).join(' ');
    el.avisoBase.hidden = false;
  }

  function atualizarInfoCache() {
    const n = estado.salvos;
    if (n == null) el.infoCache.textContent = '';
    else if (!n) el.infoCache.textContent = 'Nenhum resultado salvo para a empresa.';
    else {
      el.infoCache.textContent = `${n} ${plural(n, 'CNPJ com resultado salvo', 'CNPJs com resultado salvo')} para a empresa, valendo até ${B.paraBR(
        estado.base.venceHoje()
      )}.`;
    }
    el.limparCache.disabled = estado.rodando || !estado.base || n === 0;
  }

  /** Pergunta ao servidor quantos resultados a empresa tem salvos (depois que as gravações terminam). */
  async function contarSalvos() {
    if (!estado.base) return;
    await estado.base.descarregar();
    estado.salvos = await estado.base.contar();
    atualizarInfoCache();
  }

  // ------------------------------------------------------------ carregar planilha

  async function carregarArquivo(arquivo) {
    if (!arquivo || estado.rodando || estado.ocupado) return;
    mostrarErro('');
    if (!bibliotecasCarregadas()) return;
    if (!/\.(xlsx|xlsm|xls)$/i.test(arquivo.name)) {
      mostrarErro('Envie um arquivo do Excel (.xlsx ou .xls).');
      return;
    }
    estado.ocupado = true;
    atualizarBotoes();
    try {
      const dados = new Uint8Array(await arquivo.arrayBuffer());
      const lido = N.lerPlanilha(window.XLSX, dados);
      if (!lido.linhas.length) {
        throw new Error(
          lido.ignorados.length
            ? `A planilha só tem CPF, CEI, CAEPF ou CNPJ zerado (${lido.ignorados.length}), que são ignorados. Não há CNPJ para consultar.`
            : 'A planilha não tem nenhuma linha preenchida abaixo do cabeçalho.'
        );
      }
      if (!(await basePronta)) return;
      await prepararLinhas(arquivo.name, lido);
      estado.bytesArquivo = dados;
      if (guardados) guardados.apagar(G_RELATORIO); // planilha nova: o relatório antigo não vale mais
      guardar();
    } catch (e) {
      mostrarErro(e && e.message ? e.message : 'Não consegui ler esta planilha.');
    } finally {
      estado.ocupado = false;
      atualizarBotoes();
    }
  }

  /** Monta os índices (CNPJs sem repetição, linhas de cada CNPJ, CNPJs de cada empresa) a partir de estado.linhas. */
  function indexar() {
    estado.unicos = [];
    estado.porCnpj = new Map();
    estado.porRaiz = new Map();
    for (const l of estado.linhas) {
      if (!l.valido) continue;
      if (!estado.porCnpj.has(l.cnpj)) {
        estado.porCnpj.set(l.cnpj, []);
        estado.unicos.push(l.cnpj);
      }
      estado.porCnpj.get(l.cnpj).push(l);
    }
    for (const c of estado.unicos) {
      const raiz = N.raizCnpj(c);
      if (!estado.porRaiz.has(raiz)) estado.porRaiz.set(raiz, []);
      if (c.slice(8, 12) === '0001') estado.porRaiz.get(raiz).unshift(c);
      else estado.porRaiz.get(raiz).push(c);
    }
  }

  /**
   * Traz do servidor o que a empresa já tem salvo e valendo destes CNPJs. A Consulta Optantes entra na hora;
   * o Simples/SIMEI, ao consultar (reaproveitado, sem consultar de novo).
   */
  async function trazerSalvos(cnpjs) {
    if (forcar() || !cnpjs.length) return;
    await estado.base.carregar(cnpjs);
    const raizes = new Set(cnpjs.map(N.raizCnpj));
    for (const raiz of raizes) {
      const r = estado.base.lerReceita(raiz);
      const atual = estado.receita.get(raiz);
      if (r && (!atual || atual.em < r.em)) estado.receita.set(raiz, r);
    }
  }

  async function prepararLinhas(nomeArquivo, lido) {
    estado.nomeArquivo = nomeArquivo;
    estado.nomeAba = lido.nomeAba;
    estado.linhas = lido.linhas.map((l) => Object.assign({}, l, { tr: null, consultando: false }));
    estado.consultas = new Map();
    estado.receita = new Map();
    estado.executou = false;
    estado.cancelado = false;
    estado.filtro = '';
    indexar();
    await trazerSalvos(estado.unicos);
    caixa(el.avisoNovo, '', '');

    const invalidos = estado.linhas.filter((l) => !l.valido).length;
    const validos = estado.linhas.length - invalidos;
    const repetidos = validos - estado.unicos.length;
    const estimativa = Math.ceil(estado.unicos.length / simultaneas()) * (pausaMs() + 400);

    el.resumo.replaceChildren();
    const titulo = document.createElement('strong');
    titulo.textContent = nomeArquivo;
    el.resumo.append(titulo, ` — aba “${lido.nomeAba}”`);
    const lista = document.createElement('ul');
    const plural = (n, s, p) => (n === 1 ? s : p);
    const nomeColuna = (c) => `coluna ${c.letra} (${c.titulo ? `“${c.titulo}”` : 'reconhecida pelo conteúdo'})`;
    const itens = [
      `CNPJ: ${nomeColuna(lido.colunaCnpj)} · Nome da empresa: ` +
        (lido.colunaEmpresa ? nomeColuna(lido.colunaEmpresa) : 'coluna não encontrada, ficará em branco'),
      `${estado.linhas.length} ${plural(estado.linhas.length, 'linha', 'linhas')} com dados`,
      `${estado.unicos.length} ${plural(estado.unicos.length, 'CNPJ', 'CNPJs')} para consultar` +
        (estado.unicos.length ? ` (Simples e SIMEI em ≈ ${formatarDuracao(estimativa)})` : ''),
    ];
    if (repetidos) itens.push(`${repetidos} ${plural(repetidos, 'repetido (consultado uma vez só)', 'repetidos (consultados uma vez só)')}`);
    if (invalidos) itens.push(`${invalidos} ${plural(invalidos, 'CNPJ inválido (não será consultado)', 'CNPJs inválidos (não serão consultados)')}`);
    for (const tipo of ['CPF', 'CEI/CNO', 'CAEPF', 'CNPJ zerado']) {
      const quem = lido.ignorados.filter((i) => i.tipo === tipo).map((i) => i.linha);
      if (!quem.length) continue;
      const quais = quem.length > 15 ? `${quem.slice(0, 15).join(', ')}…` : quem.join(', ');
      itens.push(
        `${quem.length} ${tipo} ${plural(quem.length, 'ignorado', 'ignorados')} — ` +
          `${plural(quem.length, 'linha', 'linhas')} ${quais}; não ${plural(quem.length, 'entra', 'entram')} no resultado`
      );
    }
    const talvez = estado.linhas.filter((l) => l.talvezCpf).length;
    if (talvez) itens.push(`${talvez} ${plural(talvez, 'número vale', 'números valem')} como CPF e como CNPJ: ${plural(talvez, 'será consultado', 'serão consultados')} como CNPJ`);
    const enfeites = lido.linhasRelatorio.length;
    if (enfeites) itens.push(`${enfeites} ${plural(enfeites, 'linha de título ou total do relatório ignorada', 'linhas de título ou total do relatório ignoradas')}`);
    if (lido.outrasAbas.length) itens.push(`Só esta aba foi lida. Também há CNPJs em: ${lido.outrasAbas.map((a) => `“${a}”`).join(', ')}`);
    for (const t of itens) {
      const li = document.createElement('li');
      li.textContent = t;
      lista.append(li);
    }
    el.resumo.append(lista);
    el.resumo.hidden = false;

    renderizarTabela();
    el.progresso.hidden = true;
    atualizarBotoes();
  }

  /**
   * Consulta em lote: tira a planilha e os resultados da tela, para começar de novo com outra.
   * O que já foi consultado continua salvo para a empresa: se a planilha voltar, sai na hora.
   */
  function limparArquivo() {
    if (estado.rodando || estado.ocupado || estado.verificacao.rodando) return;
    Object.assign(estado, { nomeArquivo: '', nomeAba: '', linhas: [], consultas: new Map(), receita: new Map(), executou: false, cancelado: false, filtro: '', bytesArquivo: null });
    if (guardados) guardados.apagar(G_CONSULTA, G_RELATORIO);
    mostrarGuardado(null);
    indexar();
    el.resumo.replaceChildren();
    el.resumo.hidden = true;
    mostrarErro('');
    caixa(el.avisoNovo, '', '');
    el.progresso.hidden = true;
    renderizarTabela();
    atualizarBotoes();
    el.arquivo.focus();
  }

  // ------------------------------------------------------------ guardado na conta da empresa

  /*
   * A planilha e os CNPJs digitados ficam guardados na conta da empresa (guardados.js), até Limpar arquivo: ao entrar
   * de novo, em qualquer computador e mesmo depois de sair do sistema, eles voltam para a tela com os resultados já
   * salvos no servidor, sem consultar nada. O que ainda não tinha resultado fica para "Consultar pendentes".
   */

  /** Avisa, embaixo do resumo, desde quando o que está na tela está guardado (g: { em, nuvem }; null = não está). */
  function mostrarGuardado(g) {
    if (!el.guardado) return;
    const em = g && g.em;
    el.guardado.textContent = !em
      ? ''
      : g.nuvem
        ? `Guardado na conta da sua empresa (${window.Guardados.quando(em)}). Abre em qualquer computador, mesmo depois de sair do sistema, até alguém clicar em Limpar arquivo.`
        : `Guardado só neste navegador (${window.Guardados.quando(em)}): o servidor não guardou desta vez. Ele tenta de novo na próxima vez que a aba abrir.`;
    el.guardado.hidden = !em;
  }

  /** Guarda o que está na tela: a planilha, os CNPJs digitados e se a consulta já foi feita. */
  async function guardar() {
    if (!guardados) return;
    const digitados = estado.linhas.filter((l) => l.digitado).map((l) => ({ cnpj: l.cnpj, nome: l.empresa || '' }));
    if (!estado.bytesArquivo && !digitados.length) return;
    const g = await guardados.gravar(G_CONSULTA, { nome: estado.nomeArquivo, bytes: estado.bytesArquivo, digitados, consultou: estado.executou });
    if (estado.linhas.length) mostrarGuardado(g); // se limparam enquanto gravava, o aviso não volta
  }

  /** Põe na tabela os resultados já salvos para a empresa, sem consultar nada. Devolve quantos CNPJs tinham. */
  function usarSalvos() {
    let n = 0;
    for (const cnpj of estado.unicos) {
      const c = estado.base.lerConsulta(cnpj);
      if (!c) continue;
      estado.consultas.set(cnpj, c);
      n++;
    }
    // Mesma regra da consulta: um Simples mais novo que contradiz a Receita manda a empresa de volta para a verificação.
    for (const [raiz, r] of [...estado.receita]) if (!daSessao(r) && semConfirmacao(raiz, r)) estado.receita.delete(raiz);
    if (n) estado.executou = true;
    nomearDigitados();
    return n;
  }

  /** Traz de volta o que a empresa deixou guardado na conta (ao abrir a aba), de qualquer computador. */
  async function restaurar() {
    if (!guardados || estado.linhas.length || estado.rodando || estado.ocupado) return;
    estado.ocupado = true;
    atualizarBotoes();
    let g = null;
    try {
      g = await guardados.ler(G_CONSULTA);
      if (!g) return;
      if (g.bytes) {
        if (!bibliotecasCarregadas()) return;
        const dados = new Uint8Array(g.bytes);
        const lido = N.lerPlanilha(window.XLSX, dados);
        if (!lido.linhas.length) throw new Error('planilha guardada sem linhas');
        await prepararLinhas(g.nome || 'Planilha', lido);
        estado.bytesArquivo = dados;
      }
      const novos = [];
      for (const d of Array.isArray(g.digitados) ? g.digitados : []) {
        const t = d && N.tratarCnpj(String(d.cnpj || ''));
        if (!t || !t.valido || estado.porCnpj.has(t.cnpj) || novos.includes(t.cnpj)) continue;
        const linha = estado.linhas.reduce((m, l) => Math.max(m, l.linhaExcel), 0) + 1;
        const nome = String(d.nome || '').trim().slice(0, 200);
        estado.linhas.push({ linhaExcel: linha, empresa: nome, cnpj: t.cnpj, cnpjBruto: t.cnpj, valido: true, digitado: true, tr: null, consultando: false });
        novos.push(t.cnpj);
      }
      if (!estado.linhas.length) throw new Error('nada guardado para mostrar');
      if (novos.length) {
        indexar();
        await trazerSalvos(novos);
      }
      if (g.consultou) usarSalvos();
      // Sem nenhum resultado salvo valendo (venceram), o relatório guardado de antes também não vale.
      if (!estado.executou) guardados.apagar(G_RELATORIO);
      renderizarTabela();
      mostrarGuardado(g);
    } catch (e) {
      console.warn('Planilha guardada:', e);
      Object.assign(estado, { nomeArquivo: '', nomeAba: '', linhas: [], consultas: new Map(), receita: new Map(), executou: false, filtro: '', bytesArquivo: null });
      indexar();
      el.resumo.replaceChildren();
      el.resumo.hidden = true;
      renderizarTabela();
      if (g) {
        guardados.apagar(G_CONSULTA, G_RELATORIO);
        mostrarErro('Não deu para abrir a planilha que estava guardada. Envie de novo.');
      }
    } finally {
      estado.ocupado = false;
      atualizarBotoes();
    }
  }

  // ------------------------------------------------------------ o que falta consultar

  function pendentesSimples() {
    return estado.unicos.filter((c) => {
      const r = estado.consultas.get(c);
      return !r || (r.tipo === 'falha' && !estado.receita.has(N.raizCnpj(c)));
    });
  }

  // ------------------------------------------------------------ Consulta Optantes (janela da Receita no site)

  const janelaReceita = window.ConsultaOptantes.criar({
    obterClique: () => estado.clique,
    aoResultado: (r) => receberDaReceita([r]),
    aoMudar: (s) => {
      estado.verificacao = s;
      atualizarReceita();
      agendarPublicacao(); // a verificação terminou: o relatório de Entradas e Faturamento pega o IBS/CBS
    },
  });

  /** Falta alguma coisa deste CNPJ? (falhou, não foi encontrado ou ficou sem resposta de IBS/CBS) */
  /** A pessoa está vendo esta página: a aba do navegador está na frente e, no site, esta aba está aberta. */
  const naTela = () => !document.hidden && (!window.AbaDoSite || window.AbaDoSite.aparecendo());

  /** Roda fn assim que a pessoa estiver vendo a página (na hora, se já estiver). */
  function quandoNaTela(fn) {
    if (naTela()) return fn();
    const ver = () => {
      if (!naTela()) return;
      window.removeEventListener('aba:apareceu', ver);
      document.removeEventListener('visibilitychange', ver);
      fn();
    };
    window.addEventListener('aba:apareceu', ver);
    document.addEventListener('visibilitychange', ver);
  }

  /**
   * Um botão faz tudo: terminou a consulta pelo botão, a Verificação Automática começa sozinha com quem ficou sem
   * resposta. Se a pessoa estiver em outra aba, a janela da Receita só abre quando ela voltar. O botão da verificação
   * continua lá para retomar se a janela for fechada.
   */
  function verificarEmSeguida() {
    if (!estado.executou || estado.cancelado) return;
    const linhas = estado.linhas;
    quandoNaTela(() => {
      if (estado.linhas !== linhas || estado.rodando || estado.ocupado || estado.verificacao.rodando) return;
      const lista = pendentesReceita();
      if (lista.length) janelaReceita.iniciar(lista);
    });
  }

  function semResposta(cnpj) {
    const r = resultadoDe(cnpj);
    if (!r) return false;
    if (r.tipo !== 'ok') return true;
    return r.ibs === N.TEXTO.regimeVerificar || r.cbs === N.TEXTO.regimeVerificar;
  }

  /** Um CNPJ por empresa (matriz, se estiver na planilha) que ainda não foi consultado na Receita. */
  function pendentesReceita() {
    const lista = [];
    for (const [raiz, cnpjs] of estado.porRaiz) {
      if (!estado.receita.has(raiz) && cnpjs.some(semResposta)) lista.push(cnpjs[0]);
    }
    return lista;
  }

  /** A 2ª tabela: as empresas que faltam e as que já foram resolvidas pela verificação automática. */
  function atualizarReceita() {
    const x = estado.verificacao;
    const pronto = estado.executou && !estado.faseSimples;
    const pend = pronto ? new Set(pendentesReceita().map(N.raizCnpj)) : new Set();
    const raizes = pronto ? [...estado.porRaiz.keys()].filter((r) => pend.has(r) || (estado.receita.has(r) && estado.porRaiz.get(r).some((c) => estado.consultas.has(c)))) : [];
    const feitas = raizes.length - pend.size;
    const rodando = x.rodando;

    el.cartaoSemi.hidden = !raizes.length;
    el.semiContagem.textContent = raizes.length ? `${feitas} de ${raizes.length} ${raizes.length === 1 ? 'verificada' : 'verificadas'}` : '';
    mostrarBarra(el.semiBarra, el.semiTrilho, feitas, raizes.length);

    let t;
    if (rodando) t = `Janela da Receita aberta: ${x.indice} de ${x.total}. Clique em Consultar ou aperte Enter a cada CNPJ.`;
    else if (pend.size) t = `${pend.size} ${pend.size === 1 ? 'empresa' : 'empresas'} para verificar.`;
    else t = 'Verificação concluída. A tabela de cima já está atualizada; é só baixar o relatório.';
    el.receitaStatus.textContent = t;
    el.receitaAbrir.disabled = rodando || !pend.size;
    el.receitaAbrir.textContent = `${feitas || rodando ? 'Continuar' : 'Iniciar'} Verificação Automática${pend.size ? ` (${pend.size})` : ''}`;

    const naVez = rodando && x.atual ? N.raizCnpj(x.atual) : '';
    const pulados = new Set(x.pulados.map(N.raizCnpj));
    const frag = document.createDocumentFragment();
    let trNaVez = null;
    for (const raiz of raizes) {
      const cnpjs = estado.porRaiz.get(raiz);
      const linhas = cnpjs.flatMap((c) => estado.porCnpj.get(c));
      const receita = estado.receita.get(raiz);
      const r = resultadoDe(cnpjs.find((c) => estado.consultas.has(c)));
      let sit = 'Pendente';
      if (receita) sit = r.avisoReceita ? `Verificada, com aviso: ${r.avisoReceita}` : 'Verificada na Receita';
      else if (raiz === naVez) sit = 'Na vez: clique em Consultar na janela';
      else if (pulados.has(raiz)) sit = 'Pulada: ainda pendente';
      const tr = document.createElement('tr');
      tr.className = receita ? 'ok' : raiz === naVez ? 'consultando' : 'pendente';
      const valores = [linhas.map((l) => l.linhaExcel).sort((a, b) => a - b).join(', '), linhas[0].empresa, receita ? receita.cnpj : cnpjs[0], r.simples, r.simei, r.ibs, r.cbs, sit];
      valores.forEach((v, i) => {
        const td = document.createElement('td');
        td.textContent = v;
        if (i === 0) td.className = 'num';
        else if (i === 2) td.className = 'cnpj';
        else if (i >= 3 && i <= 6) td.className = classeValor(v);
        else if (i === 7) td.className = receita ? (r.avisoReceita ? 'atencao' : 'sim') : 'obs';
        tr.append(td);
      });
      if (raiz === naVez) trNaVez = tr;
      frag.append(tr);
    }
    el.semiCorpo.replaceChildren(frag);
    if (trNaVez) el.semiRolagem.scrollTop = Math.max(0, trNaVez.offsetTop - el.semiRolagem.clientHeight / 2);
  }

  /** Consultado na Receita depois que esta página abriu. */
  const daSessao = (r) => r.em >= estado.abertaEm;
  /**
   * Uma consulta do Simples MAIS NOVA que o resultado `r` da Receita não o confirma: falhou, não achou a empresa ou
   * diz outra coisa sobre o Simples ou o SIMEI (saiu ou entrou). Aí vale a mais nova. No mesmo dia, vale a Receita.
   */
  const semConfirmacao = (raiz, r) =>
    (estado.porRaiz.get(raiz) || []).some((c) => {
      const s = estado.consultas.get(c);
      if (!s || !(s.consultadoEm > B.diaISO(r.em))) return false;
      const atual = N.montarResultado(s);
      return atual.tipo !== 'ok' || atual.optanteSimples !== /^optante/i.test(r.simples) || atual.mei !== /^enquadrad/i.test(r.simei);
    });

  function receberDaReceita(lista) {
    let novas = 0; // verificadas na Receita agora (para o registro de uso)
    for (const bruto of Array.isArray(lista) ? lista : []) {
      const r = N.validarReceita(bruto);
      if (!r) continue;
      const raiz = N.raizCnpj(r.cnpj);
      if (!estado.porRaiz.has(raiz) || !estado.base) continue;
      // Resultado de antes desta página: só se ainda não venceu e se a consulta de agora não o contradiz.
      if (!daSessao(r) && (forcar() || !estado.base.receitaVale(r) || semConfirmacao(raiz, r))) continue;
      const atual = estado.receita.get(raiz);
      if (atual && atual.em >= r.em) continue;
      estado.receita.set(raiz, r);
      estado.base.gravarReceita(raiz, r);
      const chave = `${r.cnpj}:${r.em}`;
      if (daSessao(r) && !estado.receitaContada.has(chave)) {
        estado.receitaContada.add(chave);
        novas++;
      }
      if (estado.linhas.length) atualizarLinhasDaEmpresa(raiz);
    }
    if (novas && estado.perfil) window.Sessao.registrarUso(estado.perfil, 'receita', { pagina: 'lote', consultados: novas });
    atualizarContagem();
    atualizarBotoes();
  }

  // ------------------------------------------------------------ tabela

  function resultadoDe(cnpj) {
    const c = estado.consultas.get(cnpj);
    if (!c) return null;
    const receita = estado.receita.get(N.raizCnpj(cnpj));
    if (receita) return N.montarResultado(Object.assign({}, c, { receita }));
    return N.montarResultado(c);
  }

  /** Até quando o resultado do CNPJ fica salvo: o da Receita, se houver; senão o do Simples. '' = não fica salvo (falha). */
  function venceEm(cnpj) {
    if (!estado.base) return '';
    const receita = estado.receita.get(N.raizCnpj(cnpj));
    if (receita) return estado.base.venceReceita(receita);
    const c = estado.consultas.get(cnpj);
    return c && c.tipo === 'ok' && c.consultadoEm ? estado.base.venceSimples(c.consultadoEm) : '';
  }

  /** As 7 colunas de saída de uma linha. */
  function valoresSaida(l) {
    const obs = [];
    let cols = ['', '', '', ''];
    if (!l.valido) {
      obs.push(l.erro);
    } else {
      const r = resultadoDe(l.cnpj);
      const iguais = estado.porCnpj.get(l.cnpj) || [];
      if (iguais.length > 1) obs.push(`CNPJ repetido na planilha (linhas ${iguais.map((x) => x.linhaExcel).join(', ')})`);
      if (r) {
        cols = [r.simples, r.simei, r.ibs, r.cbs];
        obs.push(r.observacao);
        const vence = venceEm(l.cnpj);
        if (vence) obs.push(`Vale até ${B.paraBR(vence)}`);
        if (l.talvezCpf && r.tipo === 'nao_encontrado') {
          obs.push('o número também é um CPF válido: se for pessoa física, pode ignorar esta linha');
        }
      } else if (estado.cancelado) {
        obs.push('Não consultado (consulta cancelada)');
      } else {
        obs.push(l.consultando ? 'Consultando…' : 'Aguardando consulta');
      }
    }
    return [l.empresa, l.cnpj || l.cnpjBruto, cols[0], cols[1], cols[2], cols[3], obs.filter(Boolean).join('; ')];
  }

  function classeValor(texto) {
    if (/^(Optante|Enquadrado|Opção)/.test(texto)) return 'sim';
    if (/^(NÃO|Não optante)/.test(texto)) return 'nao';
    if (/^(Verificar|Evento futuro)/.test(texto)) return 'atencao';
    return '';
  }

  function criarLinhaTabela(l) {
    const tr = document.createElement('tr');
    const tdNum = document.createElement('td');
    tdNum.className = 'num';
    tdNum.textContent = l.linhaExcel;
    tr.append(tdNum);
    for (let i = 0; i < 7; i++) tr.append(document.createElement('td'));
    tr.children[2].className = 'cnpj';
    l.tr = tr;
    atualizarLinhaTabela(l);
    return tr;
  }

  function atualizarLinhaTabela(l) {
    const v = valoresSaida(l);
    const c = l.valido ? estado.consultas.get(l.cnpj) : null;
    const tds = l.tr.children;
    for (let i = 0; i < 7; i++) {
      const td = tds[i + 1];
      td.textContent = v[i];
      if (i >= 2 && i <= 5) td.className = classeValor(v[i]);
    }
    let situacao = 'pendente';
    if (!l.valido) situacao = 'invalido';
    else if (c) situacao = c.tipo === 'ok' || estado.receita.has(N.raizCnpj(l.cnpj)) ? 'ok' : 'erro';
    else if (l.consultando) situacao = 'consultando';
    else if (estado.cancelado) situacao = 'erro';
    l.tr.className = situacao;
    tds[7].className = situacao === 'invalido' || situacao === 'erro' ? 'obs erro' : 'obs';
  }

  function atualizarLinhasDoCnpj(cnpj) {
    for (const l of estado.porCnpj.get(cnpj) || []) atualizarLinhaTabela(l);
  }

  function atualizarLinhasDaEmpresa(raiz) {
    for (const c of estado.porRaiz.get(raiz) || []) atualizarLinhasDoCnpj(c);
  }

  function renderizarTabela() {
    const frag = document.createDocumentFragment();
    for (const l of estado.linhas) frag.append(criarLinhaTabela(l));
    el.corpo.replaceChildren(frag);
    el.cartaoTabela.hidden = !estado.linhas.length;
    atualizarContagem();
  }

  function atualizarContagem() {
    let sim = 0;
    let nao = 0;
    let erros = 0;
    for (const [cnpj, c] of estado.consultas) {
      const receita = estado.receita.get(N.raizCnpj(cnpj));
      if (receita) {
        if (N.montarResultado(Object.assign({}, c, { receita })).optanteSimples) sim++;
        else nao++;
      } else if (c.tipo !== 'ok') erros++;
      else if (N.optanteHoje(c)) sim++;
      else nao++;
    }
    const partes = [];
    if (sim) partes.push(`${sim} optante${sim === 1 ? '' : 's'}`);
    if (nao) partes.push(`${nao} não optante${nao === 1 ? '' : 's'}`);
    if (erros) partes.push(`${erros} com erro`);
    el.contagem.textContent = partes.length ? `${partes.join(' · ')} (por CNPJ)` : '';
  }

  // ------------------------------------------------------------ relatório

  /** Um item por CNPJ (as repetidas contam uma vez) e um por linha com CNPJ inválido. */
  function itensDoRelatorio() {
    const itens = estado.unicos.map((cnpj) => {
      const linhas = estado.porCnpj.get(cnpj);
      const c = estado.consultas.get(cnpj);
      const receita = estado.receita.get(N.raizCnpj(cnpj));
      const daPlanilha = linhas.find((l) => l.empresa);
      return {
        valido: true,
        cnpj,
        nome: (daPlanilha && daPlanilha.empresa) || (c && c.dados && c.dados.razaoSocial) || (receita && receita.nome) || '',
        linhas: linhas.map((l) => l.linhaExcel),
        resultado: resultadoDe(cnpj),
        observacao: valoresSaida(linhas[0])[6],
      };
    });
    for (const l of estado.linhas) {
      if (!l.valido) itens.push({ valido: false, nome: l.empresa, cnpjBruto: l.cnpjBruto, linhas: [l.linhaExcel], resultado: null, observacao: l.erro });
    }
    return itens;
  }

  /** Os grupos na tela: quantos fornecedores em cada um; clicar mostra só o grupo na tabela. */
  function atualizarRelatorio() {
    const pronto = !el.baixar.disabled;
    el.cartaoRelatorio.hidden = !pronto;
    if (!pronto) estado.filtro = '';
    const grupoDaLinha = new Map();
    if (pronto) {
      const itens = itensDoRelatorio();
      const total = Object.fromEntries(R.GRUPOS.map((g) => [g.id, 0]));
      for (const i of itens) {
        const grupo = i.valido ? R.classificar(i.resultado).grupo : 'conferir';
        total[grupo]++;
        for (const n of i.linhas) grupoDaLinha.set(n, grupo);
      }
      if (estado.filtro && !total[estado.filtro]) estado.filtro = '';
      el.relTotal.textContent = `${itens.length} ${itens.length === 1 ? 'fornecedor' : 'fornecedores'} (um por CNPJ)`;
      el.relAviso.textContent = total.conferir
        ? `${total.conferir} ainda ${total.conferir === 1 ? 'precisa' : 'precisam'} de conferência. As que estão sem resposta de IBS e CBS se resolvem na Verificação Automática abaixo.`
        : 'Todos os fornecedores estão classificados.';
      const opcoes = [{ id: '', nome: 'Todos', n: itens.length }].concat(R.GRUPOS.map((g) => ({ id: g.id, nome: g.nome, n: total[g.id] })));
      const focado = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.grupo : undefined;
      el.relGrupos.replaceChildren(
        ...opcoes.map((g) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'rel-grupo';
          b.dataset.grupo = g.id;
          b.disabled = !g.n;
          b.setAttribute('aria-pressed', String(estado.filtro === g.id));
          const nome = document.createElement('span');
          nome.textContent = g.nome;
          const n = document.createElement('strong');
          n.textContent = g.n.toLocaleString('pt-BR');
          const pct = document.createElement('small');
          pct.textContent = itens.length ? `${((g.n / itens.length) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%` : '';
          b.append(nome, n, pct);
          b.addEventListener('click', () => {
            estado.filtro = g.id;
            atualizarRelatorio();
          });
          return b;
        })
      );
      const voltar = focado !== undefined && [...el.relGrupos.children].find((b) => b.dataset.grupo === focado);
      if (voltar) voltar.focus({ preventScroll: true });
    }
    for (const l of estado.linhas) if (l.tr) l.tr.hidden = !!estado.filtro && grupoDaLinha.get(l.linhaExcel) !== estado.filtro;
  }

  // ------------------------------------------------------------ botões

  function atualizarBotoes() {
    const temArquivo = estado.linhas.length > 0;
    const faltam = pendentesSimples().length;
    const parado = estado.rodando || estado.ocupado;
    el.iniciar.hidden = estado.rodando;
    el.cancelar.hidden = !estado.rodando;
    el.iniciar.disabled = !temArquivo || faltam === 0 || parado;
    if (!temArquivo || !estado.executou) el.iniciar.textContent = 'Iniciar consulta';
    else if (faltam) el.iniciar.textContent = `Consultar pendentes (${faltam})`;
    else el.iniciar.textContent = 'Consulta concluída';
    el.baixar.disabled = !temArquivo || estado.rodando || (!estado.executou && estado.unicos.length > 0);
    for (const c of [el.simultaneas, el.consultarDeNovo, el.arquivo]) c.disabled = parado;
    el.zona.classList.toggle('bloqueada', parado);
    if (el.limparArquivo) {
      el.limparArquivo.hidden = !temArquivo;
      el.limparArquivo.disabled = parado;
    }
    el.formNovo.querySelector('button').disabled = parado || !estado.base;
    atualizarInfoCache();
    atualizarReceita();
    atualizarRelatorio();
    agendarPublicacao();
  }

  // ------------------------------------------------------------ progresso

  function mostrarBarra(barra, trilho, feitos, total) {
    const pct = total ? Math.round((feitos / total) * 100) : 100;
    barra.style.width = `${pct}%`;
    trilho.setAttribute('aria-valuenow', String(pct));
  }

  // ------------------------------------------------------------ consulta

  /** Consulta o que falta. `somente`: só estes CNPJs (ex.: o CNPJ que acabou de ser digitado). */
  async function executarConsulta(somente) {
    if (estado.rodando || !(await basePronta)) return;
    const filaSimples = somente ? pendentesSimples().filter((c) => somente.includes(c)) : pendentesSimples();
    if (!filaSimples.length) return;

    // Os CNPJs desta consulta: a contagem e as falhas no fim são só deles.
    const alvo = somente ? new Set(filaSimples) : null;
    const faltando = () => pendentesSimples().filter((c) => !alvo || alvo.has(c)).length;
    const total = alvo ? alvo.size : estado.unicos.length;
    const jaFeitos = total - filaSimples.length;
    let feitos = jaFeitos;
    let consultasReais = 0;
    let reaproveitados = 0;
    let semResultado = 0; // falha ou "não encontrado"
    let limite = Math.min(simultaneas(), Math.max(filaSimples.length, 1));
    let proximo = 0;
    const inicio = Date.now();

    estado.rodando = true;
    estado.faseSimples = filaSimples.length > 0;
    estado.executou = true;
    estado.cancelado = false;
    estado.controle = new AbortController();
    const signal = estado.controle.signal;
    for (const l of estado.linhas) if (l.tr) atualizarLinhaTabela(l);
    mostrarErro('');
    el.progresso.hidden = false;
    el.detalhe.textContent = estado.faseSimples ? `Consultando na Minha Receita, ${limite} ao mesmo tempo…` : '';
    atualizarBotoes();

    function progressoSimples() {
      mostrarBarra(el.barra, el.barraTrilho, feitos, total);
      if (estado.faseSimples) {
        let t = `Consultando ${Math.min(feitos + 1, total)} de ${total}…`;
        const nestaRodada = feitos - jaFeitos;
        if (nestaRodada > 0 && nestaRodada < filaSimples.length) {
          t += ` (faltam ≈ ${formatarDuracao(((Date.now() - inicio) / nestaRodada) * (filaSimples.length - nestaRodada))})`;
        }
        el.textoProgresso.textContent = t;
      } else {
        const falhas = faltando();
        el.textoProgresso.textContent =
          `Simples Nacional e SIMEI: ${total - falhas} de ${total} CNPJs consultados` +
          (reaproveitados ? ` (${reaproveitados} reaproveitado${reaproveitados === 1 ? '' : 's'})` : '') +
          (falhas ? `; ${falhas} com falha.` : '.');
      }
    }

    function avisoSimples(ev) {
      const seg = (ms) => Math.ceil(ms / 1000);
      if (ev.tipo === 'nova_tentativa') {
        let t = `${ev.api}: ${ev.motivo}. Nova tentativa em ${seg(ev.ms)} s (${ev.tentativa} de ${ev.total})…`;
        if (ev.limite && ev.api !== 'CNPJá') {
          // A API pediu calma: passa a consultar uma por vez e aumenta a pausa.
          limite = 1;
          const nova = Math.min(pausaMs() / 1000 + 1, 10);
          el.pausa.value = String(nova);
          t += ` Passando a consultar uma por vez, com pausa de ${nova} s.`;
        }
        el.detalhe.textContent = t;
      } else if (ev.tipo === 'reserva') {
        el.detalhe.textContent = ev.naoEncontrado
          ? `${ev.api} não encontrou um CNPJ; conferindo na ${ev.proxima}…`
          : `${ev.api} não respondeu; tentando a reserva ${ev.proxima}…`;
      } else if (ev.tipo === 'espera') {
        el.detalhe.textContent = `Aguardando ${seg(ev.ms)} s para usar a ${ev.api} (limite de 5 consultas por minuto)…`;
      }
    }

    /** Devolve true se consultou de verdade (false se reaproveitou). */
    async function processarSimples(cnpj) {
      const linhas = estado.porCnpj.get(cnpj);
      let consulta = forcar() ? null : estado.base.lerConsulta(cnpj);
      if (consulta) {
        reaproveitados++;
      } else {
        for (const l of linhas) {
          l.consultando = true;
          atualizarLinhaTabela(l);
        }
        try {
          consulta = await estado.consultor.consultar(cnpj, { signal, avisar: avisoSimples });
        } catch (e) {
          if (e && e.name === 'AbortError') throw e;
          consulta = { tipo: 'falha', falhas: [e && e.message ? e.message : 'erro inesperado'] };
        } finally {
          for (const l of linhas) l.consultando = false;
        }
        consulta.consultadoEm = N.hojeISO();
        estado.base.gravarConsulta(cnpj, consulta); // só guarda respostas corretas
        consultasReais++;
        if (consulta.tipo !== 'ok') semResultado++;
      }
      estado.consultas.set(cnpj, consulta);
      feitos++;
      const raiz = N.raizCnpj(cnpj);
      const antiga = estado.receita.get(raiz);
      if (antiga && !daSessao(antiga) && semConfirmacao(raiz, antiga)) {
        estado.receita.delete(raiz); // volta para a verificação na Receita
        atualizarLinhasDaEmpresa(raiz);
      }
      atualizarLinhasDoCnpj(cnpj);
      atualizarContagem();
      progressoSimples();
      return !consulta.doCache;
    }

    async function trabalhadorSimples(id) {
      while (proximo < filaSimples.length) {
        if (signal.aborted) throw erroCancelado();
        if (id >= limite) return; // a API pediu calma: menos consultas ao mesmo tempo
        const cnpj = filaSimples[proximo++];
        const consultou = await processarSimples(cnpj);
        if (consultou && proximo < filaSimples.length) await N.esperar(pausaMs(), signal);
      }
    }

    progressoSimples();

    try {
      try {
        const trabalhadores = [];
        for (let i = 0; i < limite; i++) trabalhadores.push(trabalhadorSimples(i));
        await Promise.all(trabalhadores);
      } finally {
        estado.faseSimples = false;
      }
      const falhas = faltando();
      el.textoProgresso.textContent =
        `Consulta concluída: ${total} de ${total} CNPJs` +
        (reaproveitados ? ` (${reaproveitados} reaproveitado${reaproveitados === 1 ? '' : 's'}, ${consultasReais} consultado${consultasReais === 1 ? '' : 's'} agora)` : '') +
        '.' +
        (falhas ? ` ${falhas} com falha — clique em “Consultar pendentes” para tentar de novo.` : '');
      el.detalhe.textContent = 'O relatório está logo abaixo: confira os grupos e clique em “Baixar relatório em Excel”.';
    } catch (e) {
      if (!e || e.name !== 'AbortError') throw e;
      estado.cancelado = true;
      for (const l of estado.linhas) if (l.tr) atualizarLinhaTabela(l);
      const ok = total - faltando();
      el.textoProgresso.textContent = `Consulta cancelada: ${ok} de ${total} CNPJs consultados.`;
      el.detalhe.textContent = 'Você já pode baixar o relatório com o que foi consultado, ou clicar em “Consultar pendentes” para continuar.';
    } finally {
      estado.rodando = false;
      estado.faseSimples = false;
      estado.controle = null;
      if (consultasReais + reaproveitados > 0 && estado.perfil) {
        window.Sessao.registrarUso(estado.perfil, 'consulta', {
          pagina: 'lote',
          consultados: consultasReais,
          reaproveitados,
          falhas: semResultado,
        });
      }
      nomearDigitados();
      for (const l of estado.linhas) if (l.tr) atualizarLinhaTabela(l);
      atualizarBotoes();
      contarSalvos();
      guardar(); // da próxima vez, a planilha volta já com os resultados
    }
  }

  // ------------------------------------------------------------ downloads

  /** O relatório em Excel: o do botão Baixar, e o que vai para Entradas e Faturamento. */
  function gerarRelatorio() {
    return R.gerar(window.JSZip, R.montarFornecedores(itensDoRelatorio()), {
      arquivo: estado.nomeArquivo,
      data: new Date().toLocaleDateString('pt-BR'),
      colunas: N.COLUNAS_SAIDA,
      linhas: estado.linhas.map((l) => valoresSaida(l)),
    });
  }

  async function baixarResultado() {
    if (!estado.linhas.length) return;
    try {
      salvarArquivo(await gerarRelatorio(), R.nomeArquivo());
    } catch (e) {
      mostrarErro(`Não foi possível gerar o relatório: ${e && e.message ? e.message : e}`);
    }
  }

  // ------------------------------------------------------------ relatório para Entradas e Faturamento

  /*
   * O resultado vai sozinho para o quadro "Relatório de fornecedores" de Entradas e Faturamento: o mesmo Excel do
   * botão Baixar, levado pela moldura das abas (js/abas.js). Sai de novo quando o resultado muda (fim da consulta,
   * CNPJ digitado, fim da Verificação Automática). Sem resultado (planilha ainda não consultada, Limpar arquivo),
   * sai null e o quadro de lá esvazia.
   */
  const CHAVE_RELATORIO = 'relatorio-consulta';
  let publicado = ''; // o resultado que já foi entregue ('' = nenhum)
  let vezPublicacao = 0;
  let esperaPublicacao = 0;

  /** Marca curta de um texto (para saber se o resultado mudou). */
  function assinatura(texto) {
    let a = 0x811c9dc5;
    let b = 0x9e3779b1;
    for (let i = 0; i < texto.length; i++) {
      const c = texto.charCodeAt(i);
      a = Math.imul(a ^ c, 0x01000193);
      b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13);
    }
    return `r${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}-${texto.length}`;
  }

  function agendarPublicacao() {
    if (!window.AbaDoSite || !window.AbaDoSite.publicar) return;
    clearTimeout(esperaPublicacao);
    esperaPublicacao = setTimeout(publicarRelatorio, 400);
  }

  async function publicarRelatorio() {
    // Consultando ou na Verificação Automática: espera terminar (o fim chama de novo), para não pesar na consulta.
    if (estado.rodando || estado.ocupado || estado.verificacao.rodando) return;
    const pronto = estado.linhas.length > 0 && estado.executou;
    const resultado = pronto ? [estado.nomeArquivo, ...estado.linhas.map((l) => valoresSaida(l).join('\t'))].join('\n') : '';
    if (resultado === publicado) return;
    publicado = resultado;
    const vez = ++vezPublicacao;
    let valor = null;
    if (pronto) {
      try {
        valor = { bytes: await gerarRelatorio(), arquivo: estado.nomeArquivo };
      } catch (e) {
        console.warn('Relatório para Entradas e Faturamento:', e);
        publicado = null; // tenta de novo na próxima mudança
        return;
      }
    }
    if (vez !== vezPublicacao) return;
    window.AbaDoSite.publicar(CHAVE_RELATORIO, valor);
    // Guardado também, para Entradas e Faturamento achar o relatório quando abrir antes desta aba (ao entrar de novo).
    // A assinatura é o próprio resultado: o Excel sai com outros bytes a cada vez, e o mesmo resultado não sobe de novo.
    if (guardados) {
      if (valor) guardados.gravar(G_RELATORIO, { bytes: valor.bytes, arquivo: valor.arquivo, assinatura: assinatura(resultado) });
      else guardados.apagar(G_RELATORIO);
    }
  }

  async function baixarModelo(ev) {
    ev.preventDefault();
    if (!bibliotecasCarregadas()) return;
    const bytes = await N.gerarXlsx(window.XLSX, window.JSZip, ['EMPRESA', 'CNPJ'], [], {
      nomeAba: 'Empresas',
      colunaTexto: 1,
      larguraMinima: [40, 22],
    });
    salvarArquivo(bytes, 'modelo_consulta_simples.xlsx');
  }

  // ------------------------------------------------------------ eventos

  el.arquivo.addEventListener('change', () => {
    const f = el.arquivo.files && el.arquivo.files[0];
    if (f) carregarArquivo(f);
    el.arquivo.value = ''; // permite reenviar o mesmo arquivo
  });

  // Evita que o navegador abra o arquivo se ele for solto fora da área.
  ['dragover', 'drop'].forEach((tipo) => window.addEventListener(tipo, (e) => e.preventDefault()));
  let profundidadeArraste = 0;
  el.zona.addEventListener('dragenter', (e) => {
    e.preventDefault();
    if (estado.rodando) return;
    profundidadeArraste++;
    el.zona.classList.add('arrastando');
  });
  el.zona.addEventListener('dragleave', () => {
    profundidadeArraste = Math.max(0, profundidadeArraste - 1);
    if (!profundidadeArraste) el.zona.classList.remove('arrastando');
  });
  el.zona.addEventListener('drop', (e) => {
    e.preventDefault();
    profundidadeArraste = 0;
    el.zona.classList.remove('arrastando');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) carregarArquivo(f);
  });

  el.iniciar.addEventListener('click', () => {
    executarConsulta().then(verificarEmSeguida, (e) => {
      mostrarErro(`Erro inesperado: ${e && e.message ? e.message : e}`);
    });
  });
  el.cancelar.addEventListener('click', () => {
    if (estado.controle) estado.controle.abort();
  });
  el.baixar.addEventListener('click', baixarResultado);
  el.modelo.addEventListener('click', baixarModelo);
  if (el.limparArquivo) el.limparArquivo.addEventListener('click', limparArquivo);
  el.receitaAbrir.addEventListener('click', () => janelaReceita.iniciar(pendentesReceita()));
  el.limparCache.addEventListener('click', async () => {
    if (!estado.base) return;
    const n = estado.salvos;
    const quantos = n ? `os ${n === 1 ? 'resultados de 1 CNPJ' : `resultados de ${n} CNPJs`}` : 'os resultados';
    if (!confirm(`Apagar ${quantos} salvos para a empresa? Vale para todos os usuários dela: na próxima consulta, tudo é consultado de novo (inclusive na Receita).`)) return;
    el.limparCache.disabled = true;
    try {
      await estado.base.limpar();
      estado.salvos = 0;
      atualizarInfoCache();
      el.infoCache.textContent = 'Resultados salvos apagados.';
    } catch (e) {
      console.warn(e);
      el.infoCache.textContent = 'Não deu para apagar os resultados salvos. Tente de novo.';
      el.limparCache.disabled = false;
    }
  });
  el.consultarDeNovo.addEventListener('change', () => {
    if (!el.consultarDeNovo.checked || estado.rodando) return;
    // Tira da tela o que veio salvo de antes; o que foi consultado nesta página continua valendo.
    for (const [cnpj, c] of estado.consultas) if (c.doCache) estado.consultas.delete(cnpj);
    for (const [raiz, r] of estado.receita) if (!daSessao(r)) estado.receita.delete(raiz);
    for (const l of estado.linhas) if (l.tr) atualizarLinhaTabela(l);
    atualizarContagem();
    atualizarBotoes();
  });
  window.addEventListener('beforeunload', (e) => {
    if (estado.rodando || estado.ocupado || (estado.base && estado.base.pendente())) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // ------------------------------------------------------------ CNPJ digitado

  function caixa(alvo, tipo, texto) {
    alvo.className = tipo === 'ok' ? 'ok-caixa' : 'erro-caixa';
    alvo.textContent = texto || '';
    alvo.hidden = !texto;
  }

  /** Mostra a linha do CNPJ na tabela (tira o filtro do relatório, se esconder). */
  function destacar(cnpj) {
    const l = (estado.porCnpj.get(cnpj) || [])[0];
    if (!l || !l.tr) return;
    if (l.tr.hidden) {
      estado.filtro = '';
      atualizarRelatorio();
    }
    l.tr.scrollIntoView({ behavior: 'smooth', block: 'center' });
    l.tr.classList.add('destaque');
    setTimeout(() => l.tr && l.tr.classList.remove('destaque'), 2500);
  }

  /** CNPJ digitado no formulário: exige os 14 caracteres (sem completar com zeros) e recusa CPF. */
  function lerCnpjDigitado(valor) {
    const texto = String(valor || '').trim();
    if (!texto) return { erro: 'Digite o CNPJ.' };
    if (N.classificarCpf(texto) === 'cpf' || (/^\d{11}$/.test(texto.replace(/\D/g, '')) && N.cpfValido(texto.replace(/\D/g, '')))) {
      return { erro: 'Isto é um CPF. Só CNPJs são consultados.' };
    }
    if (texto.toUpperCase().replace(/[^0-9A-Z]/g, '').length !== 14) return { erro: 'O CNPJ tem 14 caracteres. Confira o número.' };
    const t = N.tratarCnpj(texto);
    return t.valido ? { cnpj: t.cnpj } : { erro: `${t.erro || 'CNPJ inválido'}.`.replace(/\.\.$/, '.') };
  }

  /**
   * Adicionar e consultar: o CNPJ entra no fim da tabela (com ou sem planilha) e só ele é consultado na hora.
   * Fica guardado no navegador junto com a planilha; Limpar arquivo ou outra planilha tiram ele da tela, como o resto.
   */
  async function adicionarCnpj(ev) {
    ev.preventDefault();
    if (estado.rodando || estado.ocupado || !estado.base) return;
    caixa(el.avisoNovo, '', '');
    mostrarErro('');
    const lido = lerCnpjDigitado(el.novoCnpj.value);
    if (lido.erro) {
      caixa(el.avisoNovo, 'erro', lido.erro);
      el.novoCnpj.focus();
      return;
    }
    const ja = (estado.porCnpj.get(lido.cnpj) || [])[0];
    if (ja) {
      caixa(el.avisoNovo, 'erro', `Este CNPJ já está na tabela (linha ${ja.linhaExcel}${ja.empresa ? `, ${ja.empresa}` : ''}).`);
      destacar(lido.cnpj);
      return;
    }
    const nome = el.novoNome.value.trim().replace(/\s+/g, ' ').slice(0, 200);
    const linha = estado.linhas.reduce((m, l) => Math.max(m, l.linhaExcel), 0) + 1;
    estado.linhas.push({ linhaExcel: linha, empresa: nome, cnpj: lido.cnpj, cnpjBruto: lido.cnpj, valido: true, digitado: true, tr: null, consultando: false });
    indexar();
    estado.ocupado = true;
    atualizarBotoes();
    try {
      await trazerSalvos([lido.cnpj]);
    } catch (e) {
      console.warn(e); // sem o salvo, consulta de novo
    } finally {
      estado.ocupado = false;
    }
    renderizarTabela();
    atualizarBotoes();
    guardar();
    el.formNovo.reset();
    el.novoCnpj.focus();
    const quem = nome || N.formatarCnpj(lido.cnpj);
    destacar(lido.cnpj);
    caixa(el.avisoNovo, 'ok', `${quem} foi adicionado. Consultando…`);
    try {
      await executarConsulta([lido.cnpj]);
    } catch (e) {
      mostrarErro(`Erro inesperado: ${e && e.message ? e.message : e}`);
    }
    const r = resultadoDe(lido.cnpj);
    const l = (estado.porCnpj.get(lido.cnpj) || [])[0];
    if (!l) return; // a tabela foi limpa no meio
    const final = l.empresa || quem;
    const c = estado.consultas.get(lido.cnpj);
    if (!r) caixa(el.avisoNovo, 'erro', `${final} foi adicionado, mas a consulta foi cancelada: clique em Consultar pendentes.`);
    else if (r.tipo === 'ok') caixa(el.avisoNovo, 'ok', `${final} foi adicionado e consultado${c && c.doCache ? ' (resultado salvo)' : ''}: ${r.simples}.`);
    else caixa(el.avisoNovo, 'erro', `${final} foi adicionado, mas a consulta não deu certo: ${r.observacao || 'tente de novo em Consultar pendentes'}.`);
    destacar(lido.cnpj);
  }

  /** CNPJ digitado sem nome fica com a razão social da consulta. */
  function nomearDigitados() {
    for (const l of estado.linhas) {
      if (!l.digitado || l.empresa) continue;
      const c = estado.consultas.get(l.cnpj);
      const nome = c && c.tipo === 'ok' && c.dados && String(c.dados.razaoSocial || '').trim().slice(0, 200);
      if (nome) l.empresa = nome;
    }
  }

  el.formNovo.addEventListener('submit', adicionarCnpj);

  // ------------------------------------------------------------ início

  bibliotecasCarregadas();
  atualizarBotoes();
  basePronta.then((base) => {
    if (!base) return;
    atualizarBotoes();
    restaurar().then(contarSalvos);
  });
})();
