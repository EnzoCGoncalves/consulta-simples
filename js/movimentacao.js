/*
 * Página Entradas e Faturamento (movimentacao.html): recebe o relatório de fornecedores e o Acompanhamento de Entradas,
 * mostra o cruzamento numa tabela dinâmica (grupo → fornecedores) com o crédito de CBS e IBS das compras, faz a conta
 * do imposto com o faturamento informado e baixa a planilha. O faturamento pode ser digitado ou vir do Acompanhamento
 * de Saídas (por CFOP: os de faturamento entram, com o ICMS, o IPI e o ISS saindo da base).
 * O Acompanhamento de Entradas agrupado por CFOP é opcional: não muda a conta, vai para a aba Entradas por CFOP da planilha.
 * A lógica fica em entradas.js, cfop.js e painel-excel.js (a aba Painel da planilha); tudo roda no navegador.
 * O relatório de fornecedores vem sozinho da Consulta em lote; um arquivo enviado aqui fica no lugar dele até
 * Limpar arquivos.
 * Os arquivos enviados aqui, os CFOPs marcados e os campos da conta ficam guardados na conta da empresa (guardados.js)
 * até Limpar arquivos: ao entrar de novo, em qualquer computador e mesmo depois de sair do sistema, tudo volta sozinho.
 * Na matriz de um grupo, o quadro "Matriz e filiais" mostra o resultado de cada empresa (com os relatórios que cada
 * uma guardou na conta dela) e o total, que também vai para o Painel (grupo.js).
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const E = window.Entradas;
  const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  const el = {
    zonaForn: $('zonaForn'),
    arquivoForn: $('arquivoForn'),
    statusForn: $('statusForn'),
    zonaEnt: $('zonaEnt'),
    arquivoEnt: $('arquivoEnt'),
    statusEnt: $('statusEnt'),
    zonaSai: $('zonaSai'),
    arquivoSai: $('arquivoSai'),
    statusSai: $('statusSai'),
    zonaEntCfop: $('zonaEntCfop'),
    arquivoEntCfop: $('arquivoEntCfop'),
    statusEntCfop: $('statusEntCfop'),
    avisoEntCfop: $('avisoEntCfop'),
    blocoCfop: $('blocoCfop'),
    corpoCfop: $('corpoCfop'),
    rodapeCfop: $('rodapeCfop'),
    erro: $('erro'),
    guardado: $('guardado'),
    limpar: $('limpar'),
    cartaoImposto: $('cartaoImposto'),
    periodo: $('periodo'),
    faturamento: $('faturamento'),
    dicaFaturamento: $('dicaFaturamento'),
    dicaDeducoes: $('dicaDeducoes'),
    avisoFaturamento: $('avisoFaturamento'),
    deducoes: $('deducoes'),
    aliquota: $('aliquota'),
    pctSimples: $('pctSimples'),
    erroImposto: $('erroImposto'),
    explicaDebito: $('explicaDebito'),
    debito: $('debito'),
    pctDebito: $('pctDebito'),
    credito: $('credito'),
    pctCredito: $('pctCredito'),
    linhaSaldo: $('linhaSaldo'),
    rotuloSaldo: $('rotuloSaldo'),
    saldo: $('saldo'),
    pctSaldo: $('pctSaldo'),
    carga: $('carga'),
    notasImposto: $('notasImposto'),
    cartao: $('cartaoResultado'),
    contagem: $('contagem'),
    confere: $('confere'),
    busca: $('busca'),
    abrirTodos: $('abrirTodos'),
    fecharTodos: $('fecharTodos'),
    baixar: $('baixar'),
    corpo: $('corpo'),
    rodape: $('rodape'),
    cartaoGrupo: $('cartaoGrupo'),
    contagemGrupo: $('contagemGrupo'),
    corpoGrupo: $('corpoGrupo'),
    rodapeGrupo: $('rodapeGrupo'),
    avisoGrupo: $('avisoGrupo'),
    atualizarGrupo: $('atualizarGrupo'),
  };

  // origemForn: de onde veio o relatório de fornecedores ('consulta' = Consulta em lote, 'arquivo' = enviado aqui).
  // abertos: grupos da tabela dinâmica que estão abertos (pelo nome da classificação).
  // entradasCfop: as entradas agrupadas por CFOP (de Entradas.lerEntradasCfop), só para a planilha.
  // saidas: o Acompanhamento de Saídas (de Entradas.lerSaidas); marcados: os CFOPs que entram no faturamento.
  const estado = {
    fornecedores: null,
    entradas: null,
    saidas: null,
    entradasCfop: null,
    nomeForn: '',
    nomeEnt: '',
    nomeSai: '',
    nomeEntCfop: '',
    origemForn: '',
    cruz: null,
    cred: null,
    abertos: new Set(),
    marcados: new Set(),
  };
  const numero = (n) => n.toLocaleString('pt-BR');
  const decimal = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
  const porcento = (v) => (v > 0 && v < 0.0005 ? '< 0,1%' : `${(v * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);
  const CNPJ_FORMATADO = '\\d{2}\\.\\d{3}\\.\\d{3}\\/\\d{4}-\\d{2}';
  const LISTA_LONGA = new RegExp(`((?:${CNPJ_FORMATADO}, ){3})((?:${CNPJ_FORMATADO}(?:, )?){2,})`);
  /** Observação na tabela: lista de CNPJs com mais de 4 fica nos 3 primeiros + "e mais N" (a planilha tem todos). */
  const encurtarNota = (nota) => String(nota || '').replace(LISTA_LONGA, (m, tres, resto) => `${tres.slice(0, -2)} e mais ${resto.split(', ').length}`);

  function mostrarErro(msg) {
    el.erro.textContent = msg || '';
    el.erro.hidden = !msg;
  }

  const QUADRO = {
    fornecedores: { status: 'statusForn', zona: 'zonaForn' },
    entradas: { status: 'statusEnt', zona: 'zonaEnt' },
    saidas: { status: 'statusSai', zona: 'zonaSai' },
    entradasCfop: { status: 'statusEntCfop', zona: 'zonaEntCfop' },
  };
  const alvo = (tipo) => el[QUADRO[tipo].status];
  function status(tipo, classe, msg) {
    alvo(tipo).textContent = msg;
    alvo(tipo).dataset.tipo = classe;
    el[QUADRO[tipo].zona].classList.toggle('pronta', classe === 'ok');
  }
  const reais = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function salvarArquivo(bytes, nome) {
    const url = URL.createObjectURL(new Blob([bytes], { type: MIME_XLSX }));
    const a = document.createElement('a');
    a.href = url;
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  /** Põe no seu quadro um arquivo já lido por E.identificar (enviado agora ou guardado de antes). */
  function colocar(r, nome) {
    if (r.tipo === 'entradas') {
      const x = r.entradas;
      estado.entradas = x;
      estado.nomeEnt = nome;
      const sobre = [x.empresa, x.periodo].filter(Boolean).join(', ');
      status('entradas', 'ok', `${nome}: ${sobre ? `${sobre}, ` : ''}${numero(x.blocos.length)} fornecedores.`);
    } else if (r.tipo === 'saidas') {
      // Os CFOPs de faturamento já vêm marcados; o faturamento e o ICMS deles vão para os campos.
      const x = r.saidas;
      estado.saidas = x;
      estado.nomeSai = nome;
      estado.marcados = new Set(x.cfops.filter((c) => c.entra).map((c) => c.cfop));
      preencherComSaidas();
      const sobre = [x.empresa, x.periodo].filter(Boolean).join(', ');
      const n = x.cfops.length;
      status('saidas', 'ok', `${nome}: ${sobre ? `${sobre}, ` : ''}${n} ${n === 1 ? 'CFOP' : 'CFOPs'}, ${estado.marcados.size} de faturamento.`);
    } else if (r.tipo === 'entradasCfop') {
      const x = r.entradasCfop;
      estado.entradasCfop = x;
      estado.nomeEntCfop = nome;
      const sobre = [x.empresa, x.periodo].filter(Boolean).join(', ');
      const n = x.cfops.length;
      status('entradasCfop', 'ok', `${nome}: ${sobre ? `${sobre}, ` : ''}${n} ${n === 1 ? 'CFOP' : 'CFOPs'}, ${x.cfops.filter((c) => c.credita).length} de compra com crédito.`);
    } else {
      const x = r.fornecedores;
      estado.fornecedores = x;
      estado.nomeForn = nome;
      estado.origemForn = 'arquivo';
      const n = x.fornecedores.length;
      status('fornecedores', 'ok', `${nome}: ${numero(n)} ${n === 1 ? 'fornecedor' : 'fornecedores'} com CNPJ (aba “${x.aba}”).`);
    }
  }

  /** Lê os arquivos e põe cada um no seu lugar, seja qual for o quadro em que foi solto. */
  async function receber(arquivos, onde) {
    mexeu = true;
    const erros = [];
    for (const arquivo of arquivos) {
      if (!/\.(xlsx|xlsm|xls)$/i.test(arquivo.name)) {
        erros.push(`“${arquivo.name}” não é uma planilha do Excel (.xlsx ou .xls).`);
        continue;
      }
      // Se der erro, ou se o arquivo for do outro quadro, este volta a mostrar o que mostrava.
      const antes = [alvo(onde).dataset.tipo || '', alvo(onde).textContent];
      status(onde, '', `Lendo ${arquivo.name}…`);
      try {
        if (!window.XLSX) throw new Error('A biblioteca de planilhas não carregou. Confira a internet e recarregue a página.');
        const bytes = new Uint8Array(await arquivo.arrayBuffer());
        const r = E.identificar(window.XLSX, bytes);
        if (r.tipo !== onde) status(onde, ...antes);
        colocar(r, arquivo.name);
        guardarArquivo(r.tipo, arquivo.name, bytes);
      } catch (e) {
        status(onde, ...antes);
        erros.push(`${arquivo.name}: ${e && e.message ? e.message : e}`);
      }
    }
    mostrarErro(erros.join('\n'));
    atualizar();
    guardarCampos(); // o Acompanhamento de Saídas preenche o faturamento e marca os CFOPs
  }

  /**
   * Põe no quadro o relatório da Consulta em lote, se houver (e esvazia o quadro se ela não tiver mais resultado).
   * Arquivo enviado aqui fica no lugar. Devolve true se o quadro mudou.
   * v: o relatório (o que a moldura das abas tem, se não for dado; o guardado na conta, ao entrar de novo).
   */
  function usarConsulta(v) {
    if (estado.origemForn === 'arquivo' || !window.AbaDoSite || !window.AbaDoSite.ler) return false;
    if (v === undefined) v = window.AbaDoSite.ler(CHAVE_CONSULTA);
    if (!v) {
      if (estado.origemForn !== 'consulta') return false;
      Object.assign(estado, { fornecedores: null, nomeForn: '', origemForn: '' });
      status('fornecedores', '', '');
      return true;
    }
    const nome = v.arquivo ? `Consulta em lote (${v.arquivo})` : 'Consulta em lote';
    try {
      if (!window.XLSX) throw new Error('A biblioteca de planilhas não carregou. Confira a internet e recarregue a página.');
      const x = E.lerFornecedores(window.XLSX, new Uint8Array(v.bytes)); // cópia: os bytes vêm de outra aba
      Object.assign(estado, { fornecedores: x, nomeForn: nome, origemForn: 'consulta' });
      const n = x.fornecedores.length;
      status('fornecedores', 'ok', `Da ${nome}: ${numero(n)} ${n === 1 ? 'fornecedor' : 'fornecedores'} com CNPJ.`);
    } catch (e) {
      Object.assign(estado, { fornecedores: null, nomeForn: '', origemForn: 'consulta' });
      status('fornecedores', 'erro', `Não deu para usar o resultado da ${nome}: ${e && e.message ? e.message : e}`);
    }
    return true;
  }

  /** Tira os arquivos enviados, o resultado e o faturamento; o relatório volta a ser o da Consulta em lote, se houver. */
  function limpar() {
    mexeu = true;
    clearTimeout(esperaCampos);
    if (guardados) guardados.apagar(...Object.values(G_ARQUIVO), G_CAMPOS);
    Object.keys(guardadoEm).forEach((tipo) => (guardadoEm[tipo] = ''));
    Object.assign(estado, { fornecedores: null, entradas: null, saidas: null, entradasCfop: null, nomeForn: '', nomeEnt: '', nomeSai: '', nomeEntCfop: '', origemForn: '', cruz: null, cred: null });
    estado.abertos.clear();
    estado.marcados.clear();
    for (const tipo of Object.keys(QUADRO)) status(tipo, '', '');
    mostrarFaturamentoArquivo({});
    mostrarCfops();
    mostrarErro('');
    el.faturamento.value = '';
    el.deducoes.value = '';
    el.busca.value = '';
    // Volta ao relatório da Consulta em lote: o de agora, ou o guardado de lá se ela ainda não abriu nesta visita.
    usarConsulta(window.AbaDoSite && window.AbaDoSite.ler && window.AbaDoSite.ler(CHAVE_CONSULTA) === undefined ? consultaGuardada : undefined);
    el.corpo.replaceChildren();
    el.rodape.replaceChildren();
    atualizar();
    el.arquivoForn.focus();
  }

  /**
   * Deixa o cruzamento e os valores da conta para o Painel Tributário (painel.html), pela moldura das abas.
   * Sem cruzamento, tira o que havia: o painel volta a pedir as planilhas.
   */
  function publicarPainel(p) {
    if (!window.AbaDoSite || !window.AbaDoSite.publicar) return;
    if (!estado.cruz) return window.AbaDoSite.publicar(CHAVE_PAINEL, null);
    window.AbaDoSite.publicar(CHAVE_PAINEL, {
      cruz: estado.cruz,
      parametros: { faturamento: p.faturamento, deducoes: p.deducoes, aliquota: p.aliquota, simples: p.simples },
      arquivos: { fornecedores: estado.nomeForn, entradas: estado.nomeEnt, saidas: estado.nomeSai },
      saidas: estado.saidas ? Object.assign({}, estado.saidas, { marcados: [...estado.marcados] }) : null,
      em: Date.now(),
    });
  }

  function atualizar() {
    el.limpar.hidden = estado.origemForn !== 'arquivo' && !estado.entradas && !estado.saidas && !estado.entradasCfop;
    mostrarGuardado();
    agendarGrupo();
    estado.cruz = null;
    estado.cred = null;
    mostrarAvisoEntCfop();
    if (!estado.fornecedores || !estado.entradas) {
      el.cartao.hidden = true;
      el.cartaoImposto.hidden = true;
      publicarPainel();
      return;
    }
    try {
      estado.cruz = E.cruzar(estado.entradas, estado.fornecedores);
    } catch (e) {
      mostrarErro(`Não deu para cruzar as planilhas: ${e && e.message ? e.message : e}`);
      el.cartao.hidden = true;
      el.cartaoImposto.hidden = true;
      publicarPainel();
      return;
    }
    mostrarAvisoEntCfop();
    // Arquivos novos: os grupos começam fechados, como na tabela dinâmica do Excel.
    estado.abertos.clear();
    mostrarConfere();
    mostrarCfops();
    recalcular();
    el.cartaoImposto.hidden = false;
    el.cartao.hidden = false;
  }

  // ---------------------------------------------------------------- faturamento e CBS/IBS

  /** Lê um campo de valor (R$) ou de porcentagem. */
  function lerCampo(input, pct) {
    const t = input.value.trim().replace(/%$/, '').trim();
    if (!t) return { vazio: true, valor: null };
    const v = E.numero(t);
    if (v == null || v < 0 || (pct && v > 100)) return { erro: true, valor: null };
    return { valor: v };
  }

  function parametros() {
    const campos = [
      [el.faturamento, false, 'Faturamento: escreva só o valor, como 1.250.000,00.'],
      [el.deducoes, false, 'ICMS, IPI e ISS das vendas: escreva só o valor, como 150.000,00.'],
      [el.aliquota, true, 'Alíquota: use um número de 0 a 100, como 10,5.'],
      [el.pctSimples, true, 'Crédito do Simples puro: use um número de 0 a 100, como 1,2.'],
    ];
    const erros = [];
    const [fat, ded, aliq, simp] = campos.map(([input, pct, msg]) => {
      const r = lerCampo(input, pct);
      input.setAttribute('aria-invalid', String(!!r.erro));
      if (r.erro) erros.push(msg);
      return r;
    });
    return {
      erros,
      faturamento: fat.valor,
      deducoes: ded.valor,
      aliquota: aliq.valor == null ? E.ALIQUOTA_2027 : aliq.valor,
      simples: simp.valor == null ? 0 : simp.valor,
    };
  }

  /** Refaz o crédito (depende da alíquota e do % do Simples puro), a tabela e a conta do imposto. */
  function recalcular() {
    if (!estado.cruz) return;
    const p = parametros();
    el.erroImposto.textContent = p.erros.join('\n');
    el.erroImposto.hidden = !p.erros.length;
    estado.cred = E.creditos(estado.cruz, p);
    mostrarTabela(p);
    mostrarImposto(p);
    mostrarFaturamentoArquivo(p);
    publicarPainel(p);
    agendarGrupo();
  }

  const DICA_FATURAMENTO = el.dicaFaturamento.textContent;
  const DICA_DEDUCOES = el.dicaDeducoes.textContent;
  const igual = (a, b) => Math.abs((a || 0) - (b || 0)) < 0.005;

  /** Põe nos campos o faturamento e o ICMS, IPI e ISS dos CFOPs marcados. */
  function preencherComSaidas() {
    const t = E.somarSaidas(estado.saidas, estado.marcados);
    el.faturamento.value = t.quantos ? reais(t.faturamento) : '';
    el.deducoes.value = t.quantos ? reais(t.deducoes) : '';
    el.faturamento.setAttribute('aria-invalid', 'false');
    el.deducoes.setAttribute('aria-invalid', 'false');
  }

  /** De onde vieram o faturamento e as deduções dos campos e os avisos de empresa ou período diferentes dos das entradas. */
  function mostrarFaturamentoArquivo(p) {
    const s = estado.saidas;
    el.dicaFaturamento.textContent = DICA_FATURAMENTO;
    el.dicaDeducoes.textContent = DICA_DEDUCOES;
    if (s) {
      const t = E.somarSaidas(s, estado.marcados);
      const n = t.quantos;
      el.dicaFaturamento.textContent = igual(p.faturamento, t.faturamento)
        ? `Soma ${n === 1 ? 'do CFOP marcado' : `dos ${n} CFOPs marcados`} nas saídas`
        : `Digitado; os CFOPs marcados dão ${E.dinheiro(t.faturamento)}`;
      el.dicaDeducoes.textContent = igual(p.deducoes, t.deducoes) ? 'Dos CFOPs marcados; saem da base' : `Digitado; os CFOPs marcados dão ${E.dinheiro(t.deducoes)}`;
    }
    const avisos = (s && estado.cruz ? E.conferirSaidas(s, estado.cruz) : []).map((a) => `Atenção: ${a.charAt(0).toLowerCase()}${a.slice(1)}`);
    el.avisoFaturamento.textContent = avisos.join('\n');
    el.avisoFaturamento.hidden = !avisos.length;
  }

  /** Entradas por CFOP de outra empresa ou período, ou com total diferente das entradas por fornecedor. */
  function mostrarAvisoEntCfop() {
    const avisos = estado.entradasCfop && estado.cruz ? E.conferirEntradasCfop(estado.entradasCfop, estado.cruz) : [];
    el.avisoEntCfop.textContent = avisos.map((a) => `Atenção: ${a.charAt(0).toLowerCase()}${a.slice(1)}`).join('\n');
    el.avisoEntCfop.hidden = !avisos.length;
  }

  // ---------------------------------------------------------------- CFOPs das saídas

  /** A tabela dos CFOPs do Acompanhamento de Saídas, com a caixa de cada um (marcada = entra no faturamento). */
  function mostrarCfops() {
    const s = estado.saidas;
    el.blocoCfop.hidden = !s;
    if (!s) {
      el.corpoCfop.replaceChildren();
      el.rodapeCfop.replaceChildren();
      return;
    }
    el.corpoCfop.replaceChildren(
      ...s.cfops.map((x) => {
        const id = `cfop-${x.cfop}`;
        const caixa = document.createElement('input');
        caixa.type = 'checkbox';
        caixa.id = id;
        caixa.checked = estado.marcados.has(x.cfop);
        caixa.addEventListener('change', () => marcarCfop(x.cfop, caixa.checked));
        const rotulo = (filhos) => {
          const l = document.createElement('label');
          l.htmlFor = id;
          l.append(...filhos);
          return l;
        };
        const tr = document.createElement('tr');
        tr.className = `cfop-${x.grupo}`;
        tr.classList.toggle('desmarcado', !caixa.checked);
        const tdCaixa = document.createElement('td');
        tdCaixa.append(caixa);
        const th = document.createElement('th');
        th.scope = 'row';
        th.append(rotulo([x.cfop]));
        const tdNome = document.createElement('td');
        tdNome.append(rotulo([celula('span', x.nome, 'cfop-nome'), x.motivo ? celula('span', x.motivo, 'cfop-motivo') : '']));
        tr.append(tdCaixa, th, tdNome, celula('td', E.dinheiro(x.valorContabil), 'valor'), celula('td', E.dinheiro(x.foraDaBase), 'valor'));
        return tr;
      })
    );
    mostrarTotaisCfop();
  }

  function mostrarTotaisCfop() {
    const s = estado.saidas;
    const t = E.somarSaidas(s, estado.marcados);
    const linha = (rotulo, vc, fora, css) => {
      const tr = document.createElement('tr');
      if (css) tr.className = css;
      const th = celula('th', rotulo);
      th.colSpan = 3;
      th.scope = 'row';
      tr.append(th, celula('td', E.dinheiro(vc), 'valor'), celula('td', E.dinheiro(fora), 'valor'));
      return tr;
    };
    const n = s.cfops.length;
    el.rodapeCfop.replaceChildren(
      linha(`Entram no faturamento (${t.quantos} de ${n} ${n === 1 ? 'CFOP' : 'CFOPs'})`, t.faturamento, t.deducoes, 'cfop-entram'),
      linha('Total do relatório', s.total, s.cfops.reduce((a, x) => a + x.foraDaBase, 0))
    );
  }

  /** Marca ou desmarca um CFOP: os campos voltam a ser a soma dos marcados e a conta se refaz. */
  function marcarCfop(cfop, entra) {
    if (entra) estado.marcados.add(cfop);
    else estado.marcados.delete(cfop);
    guardarCampos();
    const caixa = document.getElementById(`cfop-${cfop}`);
    if (caixa) caixa.closest('tr').classList.toggle('desmarcado', !entra);
    preencherComSaidas();
    mostrarTotaisCfop();
    recalcular();
  }

  function mostrarImposto(p) {
    const credito = estado.cred.total.credito;
    el.periodo.textContent = estado.cruz.periodo ? ` (${estado.cruz.periodo})` : '';
    el.credito.textContent = E.dinheiro(credito);
    if (p.faturamento == null) {
      el.debito.textContent = '—';
      el.explicaDebito.textContent = `${decimal(p.aliquota)}% do faturamento`;
      el.rotuloSaldo.textContent = '(=) CBS e IBS a pagar';
      el.saldo.textContent = '—';
      for (const pct of [el.pctDebito, el.pctCredito, el.pctSaldo]) pct.textContent = '';
      el.linhaSaldo.classList.remove('sobra');
      el.carga.textContent = 'Informe o faturamento para ver quanto fica para pagar.';
      return;
    }
    const a = E.apurar(credito, p);
    const sobre = a.deducoes ? `${E.dinheiro(a.baseVendas)} (faturamento sem ICMS, IPI e ISS)` : E.dinheiro(a.baseVendas);
    el.explicaDebito.textContent = `${decimal(p.aliquota)}% de ${sobre}`;
    el.debito.textContent = E.dinheiro(a.debito);
    const sobra = a.saldo < 0;
    el.linhaSaldo.classList.toggle('sobra', sobra);
    el.rotuloSaldo.textContent = sobra ? '(=) Crédito que sobra' : '(=) CBS e IBS a pagar';
    el.saldo.textContent = E.dinheiro(Math.abs(a.saldo));
    // A análise: cada parte sobre o faturamento e sobre o total do imposto.
    const temImposto = a.debito > 0;
    el.pctDebito.textContent = a.faturamento > 0 ? `${porcento(a.cargaBruta)} do faturamento` : '';
    el.pctCredito.textContent = temImposto ? `${porcento(a.cobre)} do imposto` : '';
    el.pctSaldo.textContent = temImposto && !sobra ? `${porcento(a.resta)} do imposto · ${porcento(a.carga)} do faturamento` : '';
    el.carga.textContent = [E.fraseDaCarga(a), sobra ? 'A sobra fica como crédito para os próximos períodos.' : ''].filter(Boolean).join(' ');
  }

  /** Formata o campo ao sair dele (1250000 → 1.250.000,00), se o valor for válido. */
  function formatarCampo(input, pct) {
    const r = lerCampo(input, pct);
    if (r.valor == null) return;
    input.value = pct ? decimal(r.valor) : r.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // ---------------------------------------------------------------- tabela dinâmica

  function mostrarConfere() {
    const c = estado.cruz;
    if (c.confere === true) {
      el.confere.textContent = `Total das entradas: ${E.dinheiro(c.total)}, igual ao Total Geral do Acompanhamento de Entradas.`;
      el.confere.className = 'dica';
    } else if (c.confere === false) {
      el.confere.textContent = `Atenção: o total (${E.dinheiro(c.total)}) é diferente do Total Geral do Acompanhamento de Entradas (${E.dinheiro(c.totalGeral)}).`;
      el.confere.className = 'dica atencao-texto';
    } else {
      el.confere.textContent = `Total das entradas: ${E.dinheiro(c.total)}. O Acompanhamento de Entradas não tem a linha Total Geral para conferir.`;
      el.confere.className = 'dica';
    }
  }

  const soDigitos = (t) => String(t || '').replace(/\D/g, '');
  const normal = (t) => window.Nucleo.normalizarCabecalho(t);

  const RE_CNPJ = /\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g;

  /** Itens que batem com a busca: pelo nome, ou pelos números do CNPJ (os de um nome com vários CNPJs estão na observação). */
  function filtrar(itens, busca) {
    if (!busca) return itens;
    const termo = normal(busca);
    const digitos = soDigitos(busca);
    return itens.filter(({ linha }) => {
      if (termo && normal(linha.nome).includes(termo)) return true;
      if (digitos.length < 3) return false;
      const cnpjs = [linha.cnpj].concat(String(linha.nota || '').match(RE_CNPJ) || []);
      return cnpjs.some((c) => soDigitos(c).includes(digitos));
    });
  }

  function textoRegra(g, p) {
    if (g.regra === 'integral') return 'Crédito integral';
    if (g.regra === 'simples') return p.simples ? `Crédito de ${decimal(p.simples)}% da compra (o que vai no DAS)` : 'Crédito só do que vai no DAS: informe o % acima';
    if (g.semCnpj) return 'Sem crédito na conta: pessoa física ou CNPJ não consultado';
    if (!estado.cruz.tituloClasse) return 'Sem crédito na conta: a planilha de fornecedores não tem a coluna Classificação';
    return 'Sem crédito na conta';
  }

  function celula(tag, texto, css) {
    const x = document.createElement(tag);
    x.textContent = texto == null ? '' : String(texto);
    if (css) x.className = css;
    return x;
  }

  function linhaValores(tr, x, total) {
    tr.append(
      celula('td', E.dinheiro(x.compras), 'valor'),
      celula('td', total ? porcento(x.compras / total) : '—', 'valor'),
      celula('td', E.dinheiro(x.base), 'valor'),
      celula('td', E.dinheiro(x.credito), 'valor credito')
    );
  }

  function mostrarTabela(p) {
    const busca = el.busca.value.trim();
    const total = estado.cruz.total;
    const grupos = estado.cred.grupos.map((g, i) => {
      const itens = filtrar(g.itens, busca);
      const soma = itens === g.itens ? g : somar(itens);
      return Object.assign({}, g, soma, { i, itens });
    });
    const visiveis = busca ? grupos.filter((g) => g.itens.length) : grupos;
    const n = estado.cred.total.fornecedores;
    const achados = visiveis.reduce((s, g) => s + g.itens.length, 0);
    const varios = estado.cruz.nomesComVarios;
    el.contagem.textContent = busca
      ? `${numero(achados)} de ${numero(n)} fornecedores`
      : `${numero(n)} fornecedores${varios ? ` (${numero(varios)} ${varios === 1 ? 'nome tem' : 'nomes têm'} mais de um CNPJ)` : ''}`;

    const linhas = [];
    for (const g of visiveis) {
      const aberto = !!busca || estado.abertos.has(g.classe);
      const tr = document.createElement('tr');
      tr.className = `grupo regra-${g.regra}`;
      const th = document.createElement('th');
      th.scope = 'row';
      const botao = document.createElement('button');
      botao.type = 'button';
      botao.className = 'abre';
      botao.dataset.grupo = String(g.i);
      botao.setAttribute('aria-expanded', String(aberto));
      const sinal = celula('span', aberto ? '−' : '+', 'sinal');
      sinal.setAttribute('aria-hidden', 'true');
      botao.append(sinal, celula('span', g.classe));
      botao.addEventListener('click', () => alternar(g.classe, botao));
      th.append(botao, celula('span', textoRegra(g, p), 'regra'));
      tr.append(th, celula('td', numero(g.itens.length), 'valor'));
      linhaValores(tr, g, total);
      linhas.push(tr);
      for (const x of g.itens) {
        const f = document.createElement('tr');
        f.className = 'forn';
        f.dataset.grupo = String(g.i);
        f.hidden = !aberto;
        const nome = document.createElement('td');
        nome.append(celula('span', x.linha.nome, 'forn-nome'));
        // Nome com vários CNPJs: a observação já diz quantos e quais.
        const info = [x.linha.varios ? '' : x.linha.cnpj, encurtarNota(x.linha.nota)].filter(Boolean).join(' · ');
        if (info) {
          const span = celula('span', info, 'forn-info');
          if (info.length < String(x.linha.nota || '').length) span.title = x.linha.nota;
          nome.append(span);
        }
        f.append(nome, celula('td', '', 'valor'));
        linhaValores(f, { compras: x.linha.valorContabil, base: x.base, credito: x.credito }, total);
        linhas.push(f);
      }
    }
    if (!visiveis.length) {
      const tr = document.createElement('tr');
      const x = celula('td', busca ? 'Nenhum fornecedor com esse nome ou CNPJ.' : 'Nenhum fornecedor aqui.');
      x.colSpan = 6;
      tr.append(x);
      linhas.push(tr);
    }
    el.corpo.replaceChildren(...linhas);

    const soma = busca ? somar(visiveis.flatMap((g) => g.itens)) : estado.cred.total;
    const tr = document.createElement('tr');
    tr.append(celula('th', busca ? 'Total dos encontrados' : 'Total'), celula('td', numero(soma.fornecedores), 'valor'));
    linhaValores(tr, soma, total);
    el.rodape.replaceChildren(tr);
  }

  function somar(itens) {
    const c = (v) => Math.round(v * 100) / 100;
    return {
      fornecedores: itens.length,
      compras: c(itens.reduce((s, x) => s + x.linha.valorContabil, 0)),
      base: c(itens.reduce((s, x) => s + x.base, 0)),
      credito: c(itens.reduce((s, x) => s + x.credito, 0)),
    };
  }

  /** Abre ou fecha um grupo sem redesenhar a tabela (o foco fica no botão). */
  function alternar(classe, botao) {
    const abrir = botao.getAttribute('aria-expanded') !== 'true';
    if (abrir) estado.abertos.add(classe);
    else estado.abertos.delete(classe);
    botao.setAttribute('aria-expanded', String(abrir));
    botao.querySelector('.sinal').textContent = abrir ? '−' : '+';
    for (const tr of el.corpo.querySelectorAll(`tr.forn[data-grupo="${botao.dataset.grupo}"]`)) tr.hidden = !abrir;
  }

  function abrirTodos(abrir) {
    if (!estado.cred) return;
    if (el.busca.value.trim()) {
      el.busca.value = ''; // com busca, tudo já está aberto: "Fechar todos" volta à tabela inteira
    }
    estado.abertos.clear();
    if (abrir) for (const g of estado.cred.grupos) estado.abertos.add(g.classe);
    mostrarTabela(parametros());
  }

  async function baixar() {
    if (!estado.cruz) return;
    el.baixar.disabled = true;
    mostrarErro('');
    try {
      const hoje = new Date();
      const data = hoje.toLocaleDateString('pt-BR');
      const p = parametros();
      const imposto = { faturamento: p.faturamento, deducoes: p.deducoes, aliquota: p.aliquota, simples: p.simples };
      const saidas = estado.saidas ? { dados: estado.saidas, marcados: estado.marcados } : null;
      const bytes = await E.gerar(window.JSZip, estado.cruz, {
        data,
        arquivoFornecedores: estado.nomeForn,
        arquivoEntradas: estado.nomeEnt,
        arquivoSaidas: estado.nomeSai,
        arquivoEntradasCfop: estado.nomeEntCfop,
        imposto,
        saidas,
        entradasCfop: estado.entradasCfop,
      });
      salvarArquivo(bytes, E.nomeArquivo(hoje));
    } catch (e) {
      mostrarErro(`Não deu para gerar a planilha: ${e && e.message ? e.message : e}`);
    } finally {
      el.baixar.disabled = false;
    }
  }

  // Arrastar e soltar nos quadros; fora deles, o navegador não abre o arquivo.
  ['dragover', 'drop'].forEach((tipo) => window.addEventListener(tipo, (e) => e.preventDefault()));
  for (const [zona, input, onde] of [
    [el.zonaForn, el.arquivoForn, 'fornecedores'],
    [el.zonaEnt, el.arquivoEnt, 'entradas'],
    [el.zonaSai, el.arquivoSai, 'saidas'],
    [el.zonaEntCfop, el.arquivoEntCfop, 'entradasCfop'],
  ]) {
    let profundidade = 0;
    zona.addEventListener('dragenter', (e) => {
      e.preventDefault();
      profundidade++;
      zona.classList.add('arrastando');
    });
    zona.addEventListener('dragleave', () => {
      profundidade = Math.max(0, profundidade - 1);
      if (!profundidade) zona.classList.remove('arrastando');
    });
    zona.addEventListener('drop', (e) => {
      e.preventDefault();
      profundidade = 0;
      zona.classList.remove('arrastando');
      const arquivos = e.dataTransfer && e.dataTransfer.files ? [...e.dataTransfer.files] : [];
      if (arquivos.length) receber(arquivos, onde);
    });
    input.addEventListener('change', () => {
      const arquivos = [...(input.files || [])];
      input.value = ''; // permite reenviar o mesmo arquivo
      if (arquivos.length) receber(arquivos, onde);
    });
  }
  for (const [input, pct] of [
    [el.faturamento, false],
    [el.deducoes, false],
    [el.aliquota, true],
    [el.pctSimples, true],
  ]) {
    input.addEventListener('input', () => {
      recalcular();
      guardarCampos();
    });
    input.addEventListener('change', () => {
      formatarCampo(input, pct);
      guardarCampos();
    });
  }
  el.notasImposto.replaceChildren(...E.NOTAS_CBS_IBS.map((t) => celula('li', t)));
  el.busca.addEventListener('input', () => estado.cred && mostrarTabela(parametros()));
  el.abrirTodos.addEventListener('click', () => abrirTodos(true));
  el.fecharTodos.addEventListener('click', () => abrirTodos(false));
  el.baixar.addEventListener('click', baixar);
  el.limpar.addEventListener('click', limpar);

  // ---------------------------------------------------------------- guardado na conta da empresa

  /** O que fica guardado para a empresa (guardados.js), quando o login terminar. */
  let guardados = null;
  /** A pessoa já enviou ou limpou algo nesta página: o que estava guardado não volta por cima. */
  let mexeu = false;
  let esperaCampos = 0;
  /** O relatório da Consulta em lote guardado lá (para quando ela ainda não abriu nesta visita). */
  let consultaGuardada;
  const G_ARQUIVO = { fornecedores: 'mov:fornecedores', entradas: 'mov:entradas', saidas: 'mov:saidas', entradasCfop: 'mov:entradas-cfop' };
  const G_CAMPOS = 'mov:campos';
  /**
   * Onde cada arquivo da tela ficou guardado: 'nuvem' (na conta, vale em qualquer computador), 'local' (só neste
   * navegador: o servidor não respondeu) ou '' (em lugar nenhum: janela anônima, espaço cheio).
   */
  const guardadoEm = { fornecedores: '', entradas: '', saidas: '', entradasCfop: '' };
  const ondeGuardou = (g) => (!g ? '' : g.nuvem ? 'nuvem' : 'local');

  function mostrarGuardado() {
    const na = [
      estado.origemForn === 'arquivo' && guardadoEm.fornecedores,
      estado.entradas && guardadoEm.entradas,
      estado.saidas && guardadoEm.saidas,
      estado.entradasCfop && guardadoEm.entradasCfop,
    ].filter(Boolean);
    el.guardado.textContent = !na.length
      ? ''
      : na.every((o) => o === 'nuvem')
        ? 'Os arquivos ficam guardados na conta da sua empresa: abrem em qualquer computador, mesmo depois de sair do sistema, até alguém clicar em Limpar arquivos.'
        : 'Algum arquivo ficou guardado só neste navegador: o servidor não guardou desta vez. Ele tenta de novo na próxima vez que a aba abrir.';
    el.guardado.hidden = !na.length;
  }

  async function guardarArquivo(tipo, nome, bytes) {
    if (!guardados || !G_ARQUIVO[tipo]) return;
    guardadoEm[tipo] = ondeGuardou(await guardados.gravar(G_ARQUIVO[tipo], { nome, bytes }));
    mostrarGuardado();
  }

  /** Guarda os CFOPs marcados e os campos da conta (um pouco depois de parar de digitar). */
  function guardarCampos() {
    clearTimeout(esperaCampos);
    esperaCampos = setTimeout(() => {
      if (!guardados) return;
      guardados.gravar(G_CAMPOS, {
        faturamento: el.faturamento.value,
        deducoes: el.deducoes.value,
        aliquota: el.aliquota.value,
        pctSimples: el.pctSimples.value,
        marcados: [...estado.marcados],
      });
    }, 400);
  }

  /** Ao abrir a aba: traz de volta os arquivos, os CFOPs marcados e os campos que a empresa deixou da outra vez. */
  async function restaurar() {
    const r = await window.Sessao.pronto;
    if (!r || !window.Guardados) return;
    guardados = window.Guardados.abrir(r.perfil.empresa.id);
    const tipos = Object.keys(G_ARQUIVO);
    const [campos, consulta, ...arquivos] = await Promise.all([G_CAMPOS, CHAVE_CONSULTA, ...tipos.map((t) => G_ARQUIVO[t])].map((n) => guardados.ler(n)));
    if (mexeu) return;
    const estragados = [];
    arquivos.forEach((g, i) => {
      if (!g || !g.bytes) return;
      try {
        if (!window.XLSX) throw new Error('sem a biblioteca de planilhas');
        const lido = E.identificar(window.XLSX, new Uint8Array(g.bytes));
        if (lido.tipo !== tipos[i]) throw new Error(`guardado como ${tipos[i]}, mas é ${lido.tipo}`);
        colocar(lido, g.nome || 'Planilha');
        guardadoEm[tipos[i]] = ondeGuardou(g);
      } catch (e) {
        console.warn('Arquivo guardado:', e);
        if (window.XLSX) estragados.push(G_ARQUIVO[tipos[i]]); // sem a biblioteca, tenta de novo da próxima vez
      }
    });
    if (estragados.length) guardados.apagar(...estragados);
    // O relatório da Consulta em lote guardado lá, se ela ainda não abriu (e entregou o de agora) nesta visita.
    consultaGuardada = consulta || undefined;
    if (!estado.fornecedores && consulta && window.AbaDoSite && window.AbaDoSite.ler && window.AbaDoSite.ler(CHAVE_CONSULTA) === undefined) {
      usarConsulta(consulta);
    }
    if (campos) {
      if (estado.saidas && Array.isArray(campos.marcados)) {
        const existem = new Set(estado.saidas.cfops.map((c) => c.cfop));
        estado.marcados = new Set(campos.marcados.filter((c) => existem.has(c)));
      }
      for (const nome of ['faturamento', 'deducoes', 'aliquota', 'pctSimples']) {
        if (typeof campos[nome] === 'string') el[nome].value = campos[nome];
      }
    }
    atualizar();
  }

  // ---------------------------------------------------------------- matriz e filiais

  /*
   * Na matriz de um grupo (Sessao.grupo), cada filial é lida da conta dela (os mesmos arquivos que a aba Entradas e
   * Faturamento dela guardou) e a matriz vem da tela, ao vivo. O total vai para o Painel (chave 'painel-grupo').
   */
  const G = window.Grupo;
  const CHAVE_GRUPO = 'painel-grupo';
  const grupo = { info: null, empresaId: '', lidos: new Map(), carregando: false, espera: 0 };

  function agendarGrupo() {
    if (!grupo.info) return;
    clearTimeout(grupo.espera);
    grupo.espera = setTimeout(desenharGrupo, 250);
  }

  /** Os relatórios que uma filial guardou na conta dela, já lidos. */
  async function lerMembro(empresa) {
    const g = window.Guardados.abrir(empresa.id);
    const [forn, consulta, ent, sai, campos] = await Promise.all(['mov:fornecedores', CHAVE_CONSULTA, 'mov:entradas', 'mov:saidas', 'mov:campos'].map((n) => g.ler(n)));
    const lidos = { fornecedores: null, entradas: null, saidas: null };
    const arquivos = {};
    const erros = [];
    const abrir = (v, tipo, nome) => {
      try {
        const x = E.identificar(window.XLSX, new Uint8Array(v.bytes));
        if (x.tipo !== tipo) throw new Error('o arquivo guardado é de outro tipo');
        arquivos[tipo] = nome;
        return x[tipo];
      } catch (e) {
        erros.push(`${empresa.nome}: não deu para ler ${nome} (${e && e.message ? e.message : e}).`);
        return null;
      }
    };
    if (forn && forn.bytes) lidos.fornecedores = abrir(forn, 'fornecedores', forn.nome || 'o relatório de fornecedores');
    else if (consulta && consulta.bytes) {
      try {
        lidos.fornecedores = E.lerFornecedores(window.XLSX, new Uint8Array(consulta.bytes));
        arquivos.fornecedores = consulta.arquivo ? `Consulta em lote (${consulta.arquivo})` : 'Consulta em lote';
      } catch (e) {
        erros.push(`${empresa.nome}: não deu para ler o relatório da Consulta em lote (${e && e.message ? e.message : e}).`);
      }
    }
    if (ent && ent.bytes) lidos.entradas = abrir(ent, 'entradas', ent.nome || 'o Acompanhamento de Entradas');
    if (sai && sai.bytes) lidos.saidas = abrir(sai, 'saidas', sai.nome || 'o Acompanhamento de Saídas');
    return { lidos, campos, arquivos, erros };
  }

  async function carregarFiliais() {
    if (!grupo.info || !window.XLSX) return;
    grupo.carregando = true;
    el.atualizarGrupo.disabled = true;
    desenharGrupo();
    const outras = grupo.info.membros.filter((e) => e.id !== grupo.empresaId);
    await Promise.all(
      outras.map(async (e) => {
        try {
          grupo.lidos.set(e.id, await lerMembro(e));
        } catch (err) {
          grupo.lidos.set(e.id, { lidos: {}, campos: null, arquivos: {}, erros: [`${e.nome}: não deu para ler os relatórios guardados.`] });
        }
      })
    );
    grupo.carregando = false;
    el.atualizarGrupo.disabled = false;
    desenharGrupo();
  }

  /** A conta da empresa desta página, com o que está na tela agora. */
  function analiseDaTela() {
    const p = parametros();
    return G.analisar(
      { fornecedores: estado.fornecedores, entradas: estado.entradas, saidas: estado.saidas },
      {
        p: { faturamento: p.faturamento, deducoes: p.deducoes, aliquota: p.aliquota, simples: p.simples },
        marcados: [...estado.marcados],
        cruz: estado.cruz || undefined,
        arquivos: { fornecedores: estado.nomeForn, entradas: estado.nomeEnt, saidas: estado.nomeSai },
      }
    );
  }

  function desenharGrupo() {
    if (!grupo.info) return;
    clearTimeout(grupo.espera);
    const nomeGrupo = `${grupo.info.matriz.nome} e filiais`;
    const membros = grupo.info.membros.map((e) => {
      const atual = e.id === grupo.empresaId;
      const m = atual ? null : grupo.lidos.get(e.id);
      let analise;
      if (atual) analise = analiseDaTela();
      else if (m) analise = G.analisar(m.lidos, { campos: m.campos, arquivos: m.arquivos });
      else analise = { ok: false, falta: [], carregando: true };
      const tem = atual
        ? { fornecedores: !!estado.fornecedores, entradas: !!estado.entradas, saidas: !!estado.saidas }
        : m
          ? { fornecedores: !!m.lidos.fornecedores, entradas: !!m.lidos.entradas, saidas: !!m.lidos.saidas }
          : null;
      return { id: e.id, nome: e.nome, atual, analise, tem, erros: (m && m.erros) || [] };
    });
    const total = G.juntar(membros.filter((m) => !m.analise.carregando), nomeGrupo);

    const relatorios = (tem) => {
      const td = celula('td', '', 'grupo-relatorios');
      if (!tem) {
        td.textContent = 'Carregando…';
        return td;
      }
      const partes = [['fornecedores', 'Fornecedores'], ['entradas', 'Entradas'], ['saidas', 'Saídas']].map(([k, nome]) =>
        tem[k] ? celula('span', `${nome} ✓`, 'tem') : celula('span', `sem ${nome}`)
      );
      partes.forEach((s, i) => td.append(i ? ' · ' : '', s));
      return td;
    };
    const valores = (tr, cred, conta) => {
      const aPagar = conta ? (conta.saldo < 0 ? `sobra ${E.dinheiro(-conta.saldo)}` : E.dinheiro(conta.saldo)) : '—';
      tr.append(
        celula('td', conta ? E.dinheiro(conta.faturamento) : '—', 'valor'),
        celula('td', conta ? E.dinheiro(conta.debito) : '—', 'valor'),
        celula('td', cred ? E.dinheiro(cred.total.credito) : '—', 'valor'),
        celula('td', aPagar, 'valor'),
        celula('td', conta ? porcento(Math.max(0, conta.carga)) : '—', 'valor')
      );
    };
    el.corpoGrupo.replaceChildren(
      ...membros.map((m) => {
        const tr = document.createElement('tr');
        const th = celula('th', m.nome);
        th.scope = 'row';
        th.append(celula('span', m.atual ? (m.id === grupo.info.matriz.id ? 'matriz · esta página' : 'esta página') : m.id === grupo.info.matriz.id ? 'matriz' : 'filial', 'grupo-aqui'));
        const rel = relatorios(m.tem);
        if (m.tem && !m.analise.ok && m.analise.falta.length) rel.append(celula('span', ` · falta ${m.analise.falta.join(' e ')}`, 'grupo-falta'));
        tr.append(th, rel);
        valores(tr, m.analise.ok ? m.analise.cred : null, m.analise.ok ? m.analise.conta : null);
        const acao = document.createElement('td');
        if (!m.atual) {
          const abrir = document.createElement('button');
          abrir.type = 'button';
          abrir.className = 'botao pequeno';
          abrir.textContent = 'Abrir';
          abrir.setAttribute('aria-label', `Abrir ${m.nome} para enviar ou ver os relatórios`);
          abrir.addEventListener('click', () => {
            abrir.disabled = true;
            window.Sessao.trabalharEm(m.id, 'movimentacao');
          });
          acao.append(abrir);
        }
        tr.append(acao);
        return tr;
      })
    );
    const trTotal = document.createElement('tr');
    const thTotal = celula('th', `Total do grupo${total.incluidas < membros.length ? ` (${total.incluidas} de ${membros.length} empresas)` : ''}`);
    thTotal.scope = 'row';
    thTotal.colSpan = 2;
    trTotal.append(thTotal);
    valores(trTotal, total.cred, total.conta);
    trTotal.append(document.createElement('td'));
    el.rodapeGrupo.replaceChildren(trTotal);
    el.contagemGrupo.textContent = `${membros.length} empresas${grupo.carregando ? ' · lendo os relatórios das filiais…' : ''}`;
    const avisos = [...total.avisos.filter(() => !grupo.carregando), ...membros.flatMap((m) => m.erros)];
    el.avisoGrupo.textContent = avisos.join('\n');
    el.avisoGrupo.hidden = !avisos.length;

    if (window.AbaDoSite && window.AbaDoSite.publicar && !grupo.carregando) {
      window.AbaDoSite.publicar(CHAVE_GRUPO, {
        nome: nomeGrupo,
        membros: membros.map((m) => ({ id: m.id, nome: m.nome, atual: m.atual, ok: !!m.analise.ok, falta: m.analise.falta || [], dados: m.atual ? null : m.analise.dados || null })),
        total: total.dados,
        em: Date.now(),
      });
    }
  }

  async function iniciarGrupo() {
    const r = await window.Sessao.pronto;
    if (!r || !G || !window.Guardados || !window.Sessao.grupo) return;
    const info = await window.Sessao.grupo(r.perfil);
    if (!info) return;
    grupo.info = info;
    grupo.empresaId = r.perfil.empresa.id;
    el.cartaoGrupo.hidden = false;
    await carregarFiliais();
  }
  el.atualizarGrupo.addEventListener('click', carregarFiliais);

  // O relatório da Consulta em lote: o que já existe ao abrir esta aba e cada mudança depois.
  const CHAVE_CONSULTA = 'relatorio-consulta';
  const CHAVE_PAINEL = 'painel-tributario';
  window.addEventListener('aba:dado', (e) => {
    if (e.detail === CHAVE_CONSULTA && usarConsulta()) atualizar();
  });
  if (usarConsulta()) atualizar();
  restaurar();
  iniciarGrupo();
})();
