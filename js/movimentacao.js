/*
 * Página Entradas e Faturamento (movimentacao.html): recebe o relatório de fornecedores e o Acompanhamento de Entradas,
 * mostra o cruzamento numa tabela dinâmica (grupo → fornecedores) com o crédito de CBS e IBS das compras, faz a conta
 * do imposto com o faturamento informado e baixa a planilha. O faturamento pode ser digitado ou vir do Acompanhamento
 * de Saídas (por CFOP: os de faturamento entram, com o ICMS, o IPI e o ISS saindo da base). O Demonstrativo de
 * Faturamento, opcional, dá os meses para o Painel Tributário e só preenche o campo se não houver Saídas.
 * A lógica fica em entradas.js e cfop.js; tudo roda no navegador.
 * O relatório de fornecedores vem sozinho da Consulta em lote; um arquivo enviado aqui fica no lugar dele até
 * Limpar arquivos.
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
    blocoCfop: $('blocoCfop'),
    corpoCfop: $('corpoCfop'),
    rodapeCfop: $('rodapeCfop'),
    zonaFat: $('zonaFat'),
    arquivoFat: $('arquivoFat'),
    statusFat: $('statusFat'),
    erro: $('erro'),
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
    credito: $('credito'),
    linhaSaldo: $('linhaSaldo'),
    rotuloSaldo: $('rotuloSaldo'),
    saldo: $('saldo'),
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
  };

  // origemForn: de onde veio o relatório de fornecedores ('consulta' = Consulta em lote, 'arquivo' = enviado aqui).
  // abertos: grupos da tabela dinâmica que estão abertos (pelo nome da classificação).
  // fat: o Demonstrativo de Faturamento (de Entradas.lerFaturamento), se foi enviado.
  // saidas: o Acompanhamento de Saídas (de Entradas.lerSaidas); marcados: os CFOPs que entram no faturamento.
  const estado = {
    fornecedores: null,
    entradas: null,
    saidas: null,
    fat: null,
    nomeForn: '',
    nomeEnt: '',
    nomeSai: '',
    nomeFat: '',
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
    faturamento: { status: 'statusFat', zona: 'zonaFat' },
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

  /** Lê os arquivos e põe cada um no seu lugar, seja qual for o quadro em que foi solto. */
  async function receber(arquivos, onde) {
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
        const r = E.identificar(window.XLSX, new Uint8Array(await arquivo.arrayBuffer()));
        if (r.tipo !== onde) status(onde, ...antes);
        if (r.tipo === 'entradas') {
          const x = r.entradas;
          estado.entradas = x;
          estado.nomeEnt = arquivo.name;
          const sobre = [x.empresa, x.periodo].filter(Boolean).join(', ');
          status('entradas', 'ok', `${arquivo.name}: ${sobre ? `${sobre}, ` : ''}${numero(x.blocos.length)} fornecedores.`);
        } else if (r.tipo === 'saidas') {
          // Os CFOPs de faturamento já vêm marcados; o faturamento e o ICMS deles vão para os campos.
          const x = r.saidas;
          estado.saidas = x;
          estado.nomeSai = arquivo.name;
          estado.marcados = new Set(x.cfops.filter((c) => c.entra).map((c) => c.cfop));
          preencherComSaidas();
          const sobre = [x.empresa, x.periodo].filter(Boolean).join(', ');
          const n = x.cfops.length;
          status('saidas', 'ok', `${arquivo.name}: ${sobre ? `${sobre}, ` : ''}${n} ${n === 1 ? 'CFOP' : 'CFOPs'}, ${estado.marcados.size} de faturamento.`);
        } else if (r.tipo === 'faturamento') {
          // Sem o Acompanhamento de Saídas, o total do relatório (saídas, serviços e outros) vai para o campo.
          const x = r.faturamento;
          estado.fat = x;
          estado.nomeFat = arquivo.name;
          if (!estado.saidas) {
            el.faturamento.value = reais(x.total);
            el.faturamento.setAttribute('aria-invalid', 'false');
          }
          const sobre = [x.empresa, x.periodo].filter(Boolean).join(', ');
          const n = x.meses.length;
          status('faturamento', 'ok', `${arquivo.name}: ${sobre ? `${sobre}, ` : ''}${n} ${n === 1 ? 'mês' : 'meses'}, total ${E.dinheiro(x.total)}.`);
        } else {
          const x = r.fornecedores;
          estado.fornecedores = x;
          estado.nomeForn = arquivo.name;
          estado.origemForn = 'arquivo';
          const n = x.fornecedores.length;
          status('fornecedores', 'ok', `${arquivo.name}: ${numero(n)} ${n === 1 ? 'fornecedor' : 'fornecedores'} com CNPJ (aba “${x.aba}”).`);
        }
      } catch (e) {
        status(onde, ...antes);
        erros.push(`${arquivo.name}: ${e && e.message ? e.message : e}`);
      }
    }
    mostrarErro(erros.join('\n'));
    atualizar();
  }

  /**
   * Põe no quadro o relatório da Consulta em lote, se houver (e esvazia o quadro se ela não tiver mais resultado).
   * Arquivo enviado aqui fica no lugar. Devolve true se o quadro mudou.
   */
  function usarConsulta() {
    if (estado.origemForn === 'arquivo' || !window.AbaDoSite || !window.AbaDoSite.ler) return false;
    const v = window.AbaDoSite.ler(CHAVE_CONSULTA);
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
    Object.assign(estado, { fornecedores: null, entradas: null, saidas: null, fat: null, nomeForn: '', nomeEnt: '', nomeSai: '', nomeFat: '', origemForn: '', cruz: null, cred: null });
    estado.abertos.clear();
    estado.marcados.clear();
    for (const tipo of Object.keys(QUADRO)) status(tipo, '', '');
    mostrarFaturamentoArquivo({});
    mostrarCfops();
    mostrarErro('');
    el.faturamento.value = '';
    el.deducoes.value = '';
    el.busca.value = '';
    usarConsulta();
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
      arquivos: { fornecedores: estado.nomeForn, entradas: estado.nomeEnt, saidas: estado.nomeSai, faturamento: estado.nomeFat },
      faturamento: estado.fat, // meses do Demonstrativo de Faturamento, para o gráfico mês a mês
      saidas: estado.saidas ? Object.assign({}, estado.saidas, { marcados: [...estado.marcados] }) : null,
      em: Date.now(),
    });
  }

  function atualizar() {
    el.limpar.hidden = estado.origemForn !== 'arquivo' && !estado.entradas && !estado.saidas && !estado.fat;
    estado.cruz = null;
    estado.cred = null;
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
    const f = estado.fat;
    el.dicaFaturamento.textContent = DICA_FATURAMENTO;
    el.dicaDeducoes.textContent = DICA_DEDUCOES;
    if (s) {
      const t = E.somarSaidas(s, estado.marcados);
      const n = t.quantos;
      el.dicaFaturamento.textContent = igual(p.faturamento, t.faturamento)
        ? `Soma ${n === 1 ? 'do CFOP marcado' : `dos ${n} CFOPs marcados`} nas saídas`
        : `Digitado; os CFOPs marcados dão ${E.dinheiro(t.faturamento)}`;
      el.dicaDeducoes.textContent = igual(p.deducoes, t.deducoes) ? 'Dos CFOPs marcados; saem da base' : `Digitado; os CFOPs marcados dão ${E.dinheiro(t.deducoes)}`;
    } else if (f) {
      const n = f.meses.length;
      el.dicaFaturamento.textContent =
        p.faturamento != null && igual(p.faturamento, f.total)
          ? `Total do Demonstrativo de Faturamento (${n} ${n === 1 ? 'mês' : 'meses'})`
          : `Digitado; o Demonstrativo de Faturamento dá ${E.dinheiro(f.total)}`;
    }
    const avisos = (s && estado.cruz ? E.conferirSaidas(s, estado.cruz) : [])
      .concat(f && estado.cruz ? E.conferirFaturamento(f, estado.cruz) : [])
      .map((a) => `Atenção: ${a.charAt(0).toLowerCase()}${a.slice(1)}`);
    el.avisoFaturamento.textContent = avisos.join('\n');
    el.avisoFaturamento.hidden = !avisos.length;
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
    if (sobra) el.carga.textContent = 'O crédito das compras é maior que o imposto do faturamento: a sobra fica como crédito para os próximos períodos.';
    else el.carga.textContent = a.faturamento > 0 ? `Equivale a ${porcento(a.carga)} do faturamento.` : '';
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
      const bytes = await E.gerar(window.JSZip, estado.cruz, { data, arquivoFornecedores: estado.nomeForn, arquivoEntradas: estado.nomeEnt, arquivoSaidas: estado.nomeSai, imposto, saidas });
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
    [el.zonaFat, el.arquivoFat, 'faturamento'],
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
    input.addEventListener('input', recalcular);
    input.addEventListener('change', () => formatarCampo(input, pct));
  }
  el.notasImposto.replaceChildren(...E.NOTAS_CBS_IBS.map((t) => celula('li', t)));
  el.busca.addEventListener('input', () => estado.cred && mostrarTabela(parametros()));
  el.abrirTodos.addEventListener('click', () => abrirTodos(true));
  el.fecharTodos.addEventListener('click', () => abrirTodos(false));
  el.baixar.addEventListener('click', baixar);
  el.limpar.addEventListener('click', limpar);

  // O relatório da Consulta em lote: o que já existe ao abrir esta aba e cada mudança depois.
  const CHAVE_CONSULTA = 'relatorio-consulta';
  const CHAVE_PAINEL = 'painel-tributario';
  window.addEventListener('aba:dado', (e) => {
    if (e.detail === CHAVE_CONSULTA && usarConsulta()) atualizar();
  });
  if (usarConsulta()) atualizar();
})();
