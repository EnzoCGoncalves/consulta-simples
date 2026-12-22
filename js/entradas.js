/*
 * Movimentação dos fornecedores: cruza o relatório de fornecedores (CNPJ e situação no Simples)
 * com o Acompanhamento de Entradas do Domínio (valores por fornecedor, sem CNPJ) e monta uma
 * tabela só, com os fornecedores que tiveram movimentação.
 * Não usa DOM: funciona no navegador (window.Entradas) e no Node, para poder ser testado.
 */
(function (raiz, fabrica) {
  const node = typeof module === 'object' && module.exports;
  const api = node ? fabrica(require('./nucleo.js'), require('./relatorio.js'), require('./cfop.js'), require('./painel-excel.js')) : fabrica(raiz.Nucleo, raiz.Relatorio, raiz.Cfop, raiz.PainelExcel);
  if (node) module.exports = api;
  else raiz.Entradas = api;
})(typeof self !== 'undefined' ? self : this, function (N, R, C, PainelExcel) {
  'use strict';

  const MEDIDAS = [
    { id: 'base', titulo: 'Base de cálculo', cab: /^BASE\b/ },
    { id: 'valor', titulo: 'Valor', cab: /^VALOR$/ },
    { id: 'isentas', titulo: 'Isentas', cab: /^ISENTA/ },
    { id: 'outras', titulo: 'Outras', cab: /^OUTRA/ },
  ];
  const SEM_CNPJ = 'Sem CNPJ no relatório';
  const CONFERIR = 'A conferir';
  // Colunas do relatório que não interessam aqui (a última fica oculta, só serve à tabela dinâmica).
  const COLUNAS_FORA = ['LINHA NA PLANILHA', 'FORNECEDOR E CNPJ'];

  const texto = (v) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim();
  // Como o ARRED do Excel: meio centavo vai para longe do zero, sem o erro da conta binária (1234,565 → 1234,57).
  const centavos = (v) => (Math.sign(v) * Math.round(Number(Math.abs(v * 100).toPrecision(15)))) / 100 || 0;
  const chaveNome = (nome) => N.normalizarCabecalho(nome);
  // Mesmas palavras em outra ordem: "(APELIDO) NOME LTDA" = "NOME LTDA (APELIDO)".
  const chavePalavras = (nome) => chaveNome(nome).split(' ').sort().join(' ');

  /** 1234.5, "1.234,50", "1234,5" → número; vazio ou texto → null. */
  function numero(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const t = texto(v).replace(/^R\$\s*/i, '');
    if (!t) return null;
    if (/^-?\d{1,3}(\.\d{3})*(,\d+)?$/.test(t) || /^-?\d+,\d+$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.'));
    return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
  }

  function matrizDaAba(XLSX, ws) {
    return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: true });
  }

  /** Abre a pasta de trabalho (ou devolve a que já veio aberta, para identificar() não ler o arquivo três vezes). */
  function abrir(XLSX, dados) {
    if (dados && dados.SheetNames && dados.Sheets) return dados;
    return XLSX.read(N.corrigirXls(XLSX, dados), { type: 'array', cellDates: false, cellNF: true });
  }

  // ---------------------------------------------------------------- Acompanhamento de Entradas

  const ROTULO_FORNECEDOR = /^fornecedor\s*:/i;
  const primeiroTexto = (linha) => texto((linha || []).find((v) => texto(v)));

  /** Valor ao lado de um rótulo do topo ("CNPJ:", "Período:"), nas primeiras linhas. */
  function rotulo(matriz, re, ate) {
    for (let r = 0; r < Math.min(ate, matriz.length); r++) {
      const linha = matriz[r] || [];
      const c = linha.findIndex((v) => re.test(N.normalizarCabecalho(v)) && /:\s*$/.test(texto(v)));
      if (c < 0) continue;
      const valor = linha.slice(c + 1).find((v) => texto(v));
      if (valor != null) return texto(valor);
    }
    return '';
  }

  function cabecalhoEntradas(matriz) {
    for (let r = 0; r < matriz.length; r++) {
      const nomes = (matriz[r] || []).map((v) => N.normalizarCabecalho(v));
      const iTipo = nomes.indexOf('TIPO');
      const iContabil = nomes.findIndex((n) => /^VALOR CONTABIL$/.test(n));
      if (iTipo < 0 || iContabil < 0) continue;
      const col = { linha: r, tipo: iTipo, contabil: iContabil };
      for (const m of MEDIDAS) col[m.id] = nomes.findIndex((n, c) => c !== iContabil && m.cab.test(n));
      return col;
    }
    return null;
  }

  /** CNPJ completo e válido escrito na linha do fornecedor (alguns relatórios mostram). */
  function cnpjNaLinha(linha) {
    for (const v of linha || []) {
      const m = /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/.exec(texto(v));
      if (m) {
        const t = N.tratarCnpj(m[0]);
        if (t.valido) return t.cnpj;
      }
    }
    return '';
  }

  /** A aba do Acompanhamento (de Entradas ou de Saídas) agrupada pelo rótulo `re` ("Fornecedor:", "CFOP:"). */
  function abaDoAcompanhamento(XLSX, wb, re) {
    for (const nome of wb.SheetNames) {
      const ws = wb.Sheets[nome];
      if (!ws || !ws['!ref']) continue;
      const m = matrizDaAba(XLSX, ws);
      const c = cabecalhoEntradas(m);
      if (c && m.some((l) => re.test(primeiroTexto(l)))) return { matriz: m, col: c };
    }
    return null;
  }

  /** Lê o "Acompanhamento de Entradas" do Domínio: um bloco por fornecedor, com o valor contábil e os tributos. */
  function lerEntradas(XLSX, dados) {
    const aba = abaDoAcompanhamento(XLSX, abrir(XLSX, dados), ROTULO_FORNECEDOR);
    if (!aba) {
      throw new Error(
        'Não reconheci o Acompanhamento de Entradas: faltam as linhas “Fornecedor:” e o cabeçalho com “Valor Contábil” e “Tipo”. ' +
          'Gere o relatório no Domínio agrupado por fornecedor e salve em Excel.'
      );
    }
    const r = blocosDoAcompanhamento(aba.matriz, aba.col, ROTULO_FORNECEDOR);
    if (!r.blocos.length) throw new Error('O Acompanhamento de Entradas não tem nenhum fornecedor.');
    return r;
  }

  /**
   * Os blocos do Acompanhamento, um por rótulo (fornecedor ou CFOP): valor contábil e tributos (base, valor, isentas e
   * outras de cada tipo), mais empresa, CNPJ, período e o Total Geral do relatório.
   */
  function blocosDoAcompanhamento(matriz, col, re) {
    const blocos = [];
    const tipos = [];
    let atual = null;
    let noTotal = false;
    let totalGeral = null;
    for (let r = 0; r < matriz.length; r++) {
      const linha = matriz[r] || [];
      const primeiro = primeiroTexto(linha);
      if (re.test(primeiro)) {
        const nome = primeiro.replace(re, '').trim() || texto(linha.slice(linha.findIndex((v) => texto(v)) + 1).find((v) => texto(v)));
        atual = { nome, cnpj: cnpjNaLinha(linha), linha: r + 1, valorContabil: 0, tributos: {}, ordem: [] };
        blocos.push(atual);
        noTotal = false;
        continue;
      }
      if (/^total geral\b/i.test(primeiro)) {
        atual = null;
        noTotal = true;
        continue;
      }
      const tipo = texto(linha[col.tipo]);
      if (!tipo || N.normalizarCabecalho(tipo) === 'TIPO') continue; // linha em branco, título de página ou cabeçalho repetido
      const contabil = numero(linha[col.contabil]);
      if (noTotal) {
        if (totalGeral == null && contabil != null) totalGeral = contabil;
        continue;
      }
      // Antes do primeiro fornecedor, ou subtotal ("Total ..."), não é movimento de ninguém.
      if (!atual || (typeof linha.find((v) => texto(v)) === 'string' && /^total\b/i.test(primeiro))) continue;
      if (contabil != null) atual.valorContabil += contabil;
      if (!atual.tributos[tipo]) {
        atual.tributos[tipo] = { base: 0, valor: 0, isentas: 0, outras: 0 };
        atual.ordem.push(tipo);
      }
      if (!tipos.includes(tipo)) tipos.push(tipo);
      for (const m of MEDIDAS) {
        const v = col[m.id] >= 0 ? numero(linha[col[m.id]]) : null;
        if (v != null) atual.tributos[tipo][m.id] += v;
      }
    }
    for (const b of blocos) {
      b.valorContabil = centavos(b.valorContabil);
      for (const t of Object.values(b.tributos)) for (const m of MEDIDAS) t[m.id] = centavos(t[m.id]);
    }
    return {
      empresa: primeiroTexto(matriz[0]),
      cnpjEmpresa: rotulo(matriz, /^CNPJ$/, col.linha),
      periodo: rotulo(matriz, /^PERIODO$/, col.linha),
      blocos,
      tipos,
      totalGeral: totalGeral == null ? null : centavos(totalGeral),
    };
  }

  // ---------------------------------------------------------------- Acompanhamento de Saídas

  const ROTULO_CFOP = /^cfop\s*:/i;
  const FORA_DA_BASE = /^(ICMS|IPI|ISS|PIS|COFINS)/;

  /** Soma dos tributos que não entram na base da CBS e do IBS (ICMS, IPI, ISS, PIS e Cofins). */
  function tributosForaDaBase(tributos) {
    let fora = 0;
    for (const tipo of Object.keys(tributos || {})) if (FORA_DA_BASE.test(N.normalizarCabecalho(tipo))) fora += tributos[tipo].valor;
    return centavos(fora);
  }

  /**
   * Um Acompanhamento (de Saídas ou de Entradas) agrupado por CFOP: um item por CFOP, com o valor contábil, os tributos e o
   * que `classificar` (Cfop.saida ou Cfop.entrada) diz da operação. O mesmo CFOP em dois blocos (quebra de página, por
   * exemplo) vira um só.
   */
  function juntarPorCfop(r, classificar) {
    const porCfop = new Map();
    for (const b of r.blocos) {
      const info = classificar(b.nome);
      const chave = info.cfop || b.nome;
      if (!porCfop.has(chave)) porCfop.set(chave, Object.assign({}, info, { cfop: chave, valorContabil: 0, tributos: {}, ordem: [] }));
      const x = porCfop.get(chave);
      x.valorContabil = centavos(x.valorContabil + b.valorContabil);
      somarTributos(x.tributos, b.tributos, x.ordem);
    }
    const cfops = [...porCfop.values()].sort((a, b) => a.cfop.localeCompare(b.cfop));
    for (const x of cfops) x.foraDaBase = tributosForaDaBase(x.tributos);
    const soma = centavos(cfops.reduce((s, x) => s + x.valorContabil, 0));
    return {
      empresa: r.empresa,
      cnpjEmpresa: r.cnpjEmpresa,
      periodo: r.periodo,
      cfops,
      tipos: r.tipos,
      total: soma,
      totalGeral: r.totalGeral,
      confere: r.totalGeral == null ? null : Math.abs(r.totalGeral - soma) < 0.005,
    };
  }

  /** Os blocos "CFOP:" de um Acompanhamento, ou null se a planilha não é agrupada por CFOP. */
  function blocosPorCfop(XLSX, dados) {
    const aba = abaDoAcompanhamento(XLSX, abrir(XLSX, dados), ROTULO_CFOP);
    return aba && blocosDoAcompanhamento(aba.matriz, aba.col, ROTULO_CFOP);
  }
  const temSaida = (r) => r.blocos.some((b) => C.ehSaida(b.nome));

  /**
   * Lê o "Acompanhamento de Saídas" resumido do Domínio: um bloco por CFOP, com o valor contábil e os tributos.
   * Cada CFOP vem separado (Cfop.saida): faturamento entra na conta; exportação e o resto (transferência, devolução de
   * compra, remessa…) ficam fora. ICMS, IPI e ISS de cada CFOP saem da base da CBS e do IBS.
   */
  function lerSaidas(XLSX, dados) {
    const r = blocosPorCfop(XLSX, dados);
    if (!r) {
      throw new Error(
        'Não reconheci o Acompanhamento de Saídas: faltam as linhas “CFOP:” e o cabeçalho com “Valor Contábil” e “Tipo”. ' +
          'Gere o relatório resumido no Domínio, agrupado por CFOP, e salve em Excel.'
      );
    }
    if (!r.blocos.length) throw new Error('O Acompanhamento de Saídas não tem nenhum CFOP.');
    if (!temSaida(r)) throw new Error('Os CFOPs deste Acompanhamento são de entrada. Para o faturamento, envie o Acompanhamento de Saídas.');
    return juntarPorCfop(r, C.saida);
  }

  /**
   * Lê o "Acompanhamento de Entradas" agrupado por CFOP: as mesmas compras do agrupado por fornecedor, separadas pela
   * operação (Cfop.entrada): compra que dá crédito, devolução de venda ou sem crédito (transferência, remessa, retorno…).
   * Serve para conferir o crédito na planilha; a conta continua pelo tipo do fornecedor.
   */
  function lerEntradasCfop(XLSX, dados) {
    const r = blocosPorCfop(XLSX, dados);
    if (!r) {
      throw new Error(
        'Não reconheci o Acompanhamento de Entradas por CFOP: faltam as linhas “CFOP:” e o cabeçalho com “Valor Contábil” e “Tipo”. ' +
          'Gere o relatório resumido no Domínio, agrupado por CFOP, e salve em Excel.'
      );
    }
    if (!r.blocos.length) throw new Error('O Acompanhamento de Entradas por CFOP não tem nenhum CFOP.');
    if (temSaida(r)) throw new Error('Os CFOPs deste Acompanhamento são de saída. Para as compras, envie o Acompanhamento de Entradas agrupado por CFOP.');
    const e = juntarPorCfop(r, C.entrada);
    for (const x of e.cfops) {
      x.base = baseCbsIbs(x);
      x.credita = x.grupo === 'credito';
    }
    return e;
  }

  /**
   * Faturamento e tributos fora da base dos CFOPs marcados (conjunto de códigos; sem ele, os que o site separou).
   * Devolve { faturamento, deducoes, quantos }.
   */
  function somarSaidas(saidas, marcados) {
    const entra = (x) => (marcados ? marcados.has(x.cfop) : x.entra);
    const lista = saidas.cfops.filter(entra);
    return {
      faturamento: centavos(lista.reduce((s, x) => s + x.valorContabil, 0)),
      deducoes: centavos(lista.reduce((s, x) => s + x.foraDaBase, 0)),
      quantos: lista.length,
    };
  }

  // ---------------------------------------------------------------- relatório de fornecedores

  /** Valor da célula como aparece no Excel: datas viram "dd/mm/aaaa". */
  function valorExibido(XLSX, ws, r, c, bruto) {
    const cel = ws[XLSX.utils.encode_cell({ r, c })];
    if (cel && cel.t === 'n' && cel.z && XLSX.SSF.is_date(cel.z)) return XLSX.SSF.format('dd/mm/yyyy', cel.v);
    if (cel && cel.t === 'd' && cel.v instanceof Date) return XLSX.SSF.format('dd/mm/yyyy', cel.v);
    return typeof bruto === 'string' ? texto(bruto) : bruto;
  }

  /**
   * Lê a lista de fornecedores: o relatório da Consulta em lote ou outra planilha com CNPJ
   * e nome. Escolhe a aba com mais CNPJs e, no empate, a com mais colunas.
   */
  function lerFornecedores(XLSX, dados) {
    const wb = abrir(XLSX, dados);
    let melhor = null;
    for (const nome of wb.SheetNames) {
      const ws = wb.Sheets[nome];
      if (!ws || !ws['!ref']) continue;
      const matriz = matrizDaAba(XLSX, ws);
      const cab = N.localizarColunas(matriz);
      if (!cab || !cab.cnpjs) continue;
      const titulos = cab.linha >= 0 ? (matriz[cab.linha] || []).filter((v) => texto(v)).length : 0;
      if (!melhor || cab.cnpjs > melhor.cab.cnpjs || (cab.cnpjs === melhor.cab.cnpjs && titulos > melhor.titulos)) melhor = { nome, ws, matriz, cab, titulos };
    }
    if (!melhor) {
      throw new Error('Não encontrei nenhuma coluna com CNPJ nesta planilha. Use o relatório de fornecedores da Consulta em lote.');
    }
    const { ws, matriz, cab } = melhor;
    const inicio = XLSX.utils.decode_range(ws['!ref']).s;
    const largura = matriz.reduce((m, l) => Math.max(m, (l || []).length), 0);
    const ocultas = ws['!cols'] || [];
    const cabecalho = cab.linha >= 0 ? matriz[cab.linha] || [] : [];
    const colunas = [];
    for (let c = 0; c < largura; c++) {
      const titulo = texto(cabecalho[c]);
      if (c === cab.iCnpj || c === cab.iEmpresa) continue;
      if (!titulo || COLUNAS_FORA.includes(N.normalizarCabecalho(titulo))) continue;
      if (ocultas[inicio.c + c] && ocultas[inicio.c + c].hidden) continue;
      colunas.push({ c, titulo });
    }

    const lista = [];
    const vistos = new Set();
    for (let r = cab.linha + 1; r < matriz.length; r++) {
      const linha = matriz[r] || [];
      const t = N.tratarCnpj(linha[cab.iCnpj]);
      if (!t.valido || vistos.has(t.cnpj)) continue;
      vistos.add(t.cnpj);
      const campos = {};
      for (const k of colunas) campos[k.titulo] = valorExibido(XLSX, ws, inicio.r + r, inicio.c + k.c, linha[k.c]);
      lista.push({ cnpj: t.cnpj, nome: cab.iEmpresa >= 0 ? texto(linha[cab.iEmpresa]) : '', campos });
    }
    if (!lista.length) throw new Error('A planilha de fornecedores não tem nenhum CNPJ válido.');
    return { aba: melhor.nome, colunas: colunas.map((k) => k.titulo), fornecedores: lista, temNome: cab.iEmpresa >= 0 };
  }

  // ---------------------------------------------------------------- qual planilha é

  /** O Relatório (Demonstrativo) de Faturamento do Domínio, que o site não usa mais: só para avisar quem enviar. */
  function ehRelatorioDeFaturamento(XLSX, wb) {
    return wb.SheetNames.some((nome) => {
      const ws = wb.Sheets[nome];
      if (!ws || !ws['!ref']) return false;
      return matrizDaAba(XLSX, ws)
        .slice(0, 6)
        .some((l) => (l || []).some((v) => /^(RELATORIO|DEMONSTRATIVO) DE FATURAMENTO$/.test(N.normalizarCabecalho(v))));
    });
  }

  /** Diz qual planilha é: Acompanhamento de Entradas (por fornecedor ou por CFOP), Acompanhamento de Saídas ou lista de fornecedores. */
  function identificar(XLSX, dados) {
    const wb = abrir(XLSX, dados);
    try {
      return { tipo: 'entradas', entradas: lerEntradas(XLSX, wb) };
    } catch (e) {
      if (!/^Não reconheci o Acompanhamento/.test(e.message)) throw e;
    }
    const porCfop = blocosPorCfop(XLSX, wb);
    if (porCfop && porCfop.blocos.length && !temSaida(porCfop)) return { tipo: 'entradasCfop', entradasCfop: lerEntradasCfop(XLSX, wb) };
    if (porCfop) return { tipo: 'saidas', saidas: lerSaidas(XLSX, wb) };
    if (ehRelatorioDeFaturamento(XLSX, wb)) {
      throw new Error('Este é o Relatório de Faturamento, que o site não usa mais: o faturamento vem do Acompanhamento de Saídas, agrupado por CFOP, que traz o ICMS.');
    }
    return { tipo: 'fornecedores', fornecedores: lerFornecedores(XLSX, wb) };
  }

  /** Datas "dd/mm/aaaa" de um período, para comparar o das saídas com o das entradas. */
  const datasDoPeriodo = (t) => String(t || '').match(/\d{2}\/\d{2}\/\d{4}/g) || [];

  /** Avisos quando um relatório por CFOP é de outra empresa (pelo CNPJ) ou de outro período que o das entradas, ou não fecha com o Total Geral dele. */
  function conferirPorCfop(x, cruz, nome, curto) {
    const avisos = [];
    const cnpj = (t) => {
      const y = N.tratarCnpj(t);
      return y && y.valido ? y.cnpj : '';
    };
    const a = cnpj(x.cnpjEmpresa);
    const b = cnpj(cruz.cnpjEmpresa);
    if (a && b && a !== b) {
      avisos.push(
        `O ${nome} é de outra empresa: ${x.empresa || 'sem nome'} (CNPJ ${N.formatarCnpj(a)}). ` +
          `As entradas são de ${cruz.empresa || 'outra empresa'} (CNPJ ${N.formatarCnpj(b)}).`
      );
    }
    const pf = datasDoPeriodo(x.periodo);
    const pe = datasDoPeriodo(cruz.periodo);
    if (pf.length && pe.length && (pf[0] !== pe[0] || pf[pf.length - 1] !== pe[pe.length - 1])) {
      avisos.push(`O período das ${curto} (${x.periodo}) é diferente do das entradas (${cruz.periodo}).`);
    }
    if (x.confere === false) avisos.push(`A soma dos CFOPs (${dinheiro(x.total)}) é diferente do Total Geral do ${nome} (${dinheiro(x.totalGeral)}).`);
    return avisos;
  }

  /** saidas: de lerSaidas; cruz: de cruzar. */
  const conferirSaidas = (saidas, cruz) => conferirPorCfop(saidas, cruz, 'Acompanhamento de Saídas', 'saídas');

  /** porCfop: de lerEntradasCfop. São as mesmas compras do agrupado por fornecedor, então os totais têm de ser iguais. */
  function conferirEntradasCfop(porCfop, cruz) {
    const avisos = conferirPorCfop(porCfop, cruz, 'Acompanhamento de Entradas por CFOP', 'entradas por CFOP');
    if (Math.abs(porCfop.total - cruz.total) >= 0.005) {
      avisos.push(`As entradas por CFOP somam ${dinheiro(porCfop.total)}, e as entradas por fornecedor, ${dinheiro(cruz.total)}. Gere os dois relatórios com os mesmos filtros.`);
    }
    return avisos;
  }

  // ---------------------------------------------------------------- cruzamento

  const somarTributos = (destino, origem, ordem) => {
    for (const tipo of Object.keys(origem)) {
      if (!destino[tipo]) {
        destino[tipo] = { base: 0, valor: 0, isentas: 0, outras: 0 };
        if (ordem && !ordem.includes(tipo)) ordem.push(tipo);
      }
      for (const m of MEDIDAS) destino[tipo][m.id] = centavos(destino[tipo][m.id] + origem[tipo][m.id]);
    }
  };

  function juntarBlocos(blocos) {
    const g = { valorContabil: 0, tributos: {}, ordem: [] };
    for (const b of blocos) {
      g.valorContabil = centavos(g.valorContabil + b.valorContabil);
      somarTributos(g.tributos, b.tributos, g.ordem);
    }
    return g;
  }

  /**
   * entradas: de lerEntradas; lista: de lerFornecedores. O Acompanhamento de Entradas não mostra o CNPJ,
   * então o cruzamento é pelo nome (igual, sem acento e pontuação; ou com as mesmas palavras em outra ordem).
   * Nome com mais de um CNPJ no relatório vira uma linha só, com os valores somados.
   */
  function cruzar(entradas, lista) {
    const porCnpj = new Map(lista.fornecedores.map((f) => [f.cnpj, f]));
    const indice = (chave) => {
      const m = new Map();
      for (const f of lista.fornecedores) {
        const k = chave(f.nome);
        if (!k) continue;
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(f);
      }
      return m;
    };
    const porNome = indice(chaveNome);
    const porPalavras = indice(chavePalavras);

    const grupos = new Map();
    const fora = new Map();
    for (const b of entradas.blocos) {
      let candidatos = [];
      let como = 'nome';
      if (b.cnpj) {
        como = 'cnpj';
        if (porCnpj.has(b.cnpj)) candidatos = [porCnpj.get(b.cnpj)];
      } else if (porNome.has(chaveNome(b.nome))) {
        candidatos = porNome.get(chaveNome(b.nome));
      } else if (porPalavras.has(chavePalavras(b.nome))) {
        candidatos = porPalavras.get(chavePalavras(b.nome));
        como = 'palavras';
      }
      if (!candidatos.length) {
        const k = b.cnpj || chaveNome(b.nome);
        if (!fora.has(k)) fora.set(k, { nome: b.nome, cnpj: b.cnpj, blocos: [] });
        fora.get(k).blocos.push(b);
        continue;
      }
      const k = candidatos.map((f) => f.cnpj).sort().join(',');
      if (!grupos.has(k)) grupos.set(k, { fornecedores: candidatos, blocos: [], como, nomesEntradas: [] });
      const g = grupos.get(k);
      g.blocos.push(b);
      if (!g.nomesEntradas.includes(b.nome)) g.nomesEntradas.push(b.nome);
      if (como === 'palavras') g.como = 'palavras';
    }

    const linhas = [...grupos.values()].map((g) => {
      const soma = juntarBlocos(g.blocos);
      const varios = g.fornecedores.length > 1;
      const f0 = g.fornecedores[0];
      const campos = {};
      for (const t of lista.colunas) {
        const valores = [...new Set(g.fornecedores.map((f) => f.campos[t] == null ? '' : String(f.campos[t])))];
        if (valores.length === 1) campos[t] = f0.campos[t];
        else campos[t] = N.normalizarCabecalho(t) === 'CLASSIFICACAO' ? CONFERIR : 'Vários';
      }
      const notas = [];
      if (varios) {
        const raizes = [...new Set(g.fornecedores.map((f) => N.raizCnpj(f.cnpj)))];
        const daRaiz = raizes.length === 1 ? `, todos da raiz ${N.formatarCnpj(f0.cnpj).slice(0, 10)}` : '';
        notas.push(
          `${g.fornecedores.length} CNPJs com este nome no relatório${daRaiz}. O Acompanhamento de Entradas não mostra o CNPJ, então os valores são a soma deles: ` +
            g.fornecedores.map((f) => N.formatarCnpj(f.cnpj)).join(', ')
        );
      }
      if (g.como === 'palavras') notas.push(`Achado pelas palavras do nome, em outra ordem (no Acompanhamento de Entradas: ${g.nomesEntradas.join('; ')}).`);
      if (!varios && g.blocos.length > 1) notas.push(`${g.blocos.length} cadastros com este nome no Acompanhamento de Entradas; os valores foram somados.`);
      return {
        nome: varios ? g.nomesEntradas[0] : f0.nome || g.nomesEntradas[0],
        cnpj: varios ? `Vários (${g.fornecedores.length})` : N.formatarCnpj(f0.cnpj),
        varios,
        campos,
        valorContabil: soma.valorContabil,
        tributos: soma.tributos,
        ordem: soma.ordem,
        nota: notas.join(' '),
      };
    });

    const semCnpj = [...fora.values()].map((x) => {
      const soma = juntarBlocos(x.blocos);
      return {
        nome: x.nome,
        cnpj: x.cnpj ? N.formatarCnpj(x.cnpj) : '',
        valorContabil: soma.valorContabil,
        tributos: soma.tributos,
        ordem: soma.ordem,
        nota:
          (x.cnpj ? 'CNPJ fora do relatório de fornecedores.' : 'Nome fora do relatório de fornecedores: pessoa física (CPF) ou CNPJ que não foi consultado.') +
          (x.blocos.length > 1 ? ` ${x.blocos.length} cadastros com este nome; os valores foram somados.` : ''),
      };
    });

    // Colunas de valores: só as que têm algum número diferente de zero no arquivo.
    const medidas = [];
    for (const tipo of entradas.tipos) {
      for (const m of MEDIDAS) {
        if (entradas.blocos.some((b) => b.tributos[tipo] && b.tributos[tipo][m.id])) medidas.push({ tipo, medida: m.id, titulo: `${tipo} – ${m.titulo}` });
      }
    }

    // Ordem: grupo (na ordem em que aparecem no relatório), depois o maior valor primeiro.
    const tituloClasse = lista.colunas.find((t) => N.normalizarCabecalho(t) === 'CLASSIFICACAO') || '';
    const ordemClasse = [];
    for (const f of lista.fornecedores) {
      const c = tituloClasse ? texto(f.campos[tituloClasse]) : '';
      if (c && !ordemClasse.includes(c)) ordemClasse.push(c);
    }
    if (tituloClasse && !ordemClasse.includes(CONFERIR)) ordemClasse.push(CONFERIR);
    const classe = (l) => (tituloClasse ? texto(l.campos[tituloClasse]) : '');
    const posicao = (l) => {
      const i = ordemClasse.indexOf(classe(l));
      return i < 0 ? ordemClasse.length : i;
    };
    linhas.sort((a, b) => posicao(a) - posicao(b) || b.valorContabil - a.valorContabil || a.nome.localeCompare(b.nome, 'pt-BR'));
    semCnpj.sort((a, b) => b.valorContabil - a.valorContabil || a.nome.localeCompare(b.nome, 'pt-BR'));

    // Resumo por classificação.
    const resumo = [];
    const porClasse = new Map();
    for (const l of linhas) {
      const c = classe(l) || 'Com CNPJ no relatório';
      if (!porClasse.has(c)) porClasse.set(c, { classe: c, fornecedores: 0, valor: 0 });
      const x = porClasse.get(c);
      x.fornecedores++;
      x.valor = centavos(x.valor + l.valorContabil);
    }
    for (const c of ordemClasse) if (porClasse.has(c)) resumo.push(porClasse.get(c));
    for (const [c, x] of porClasse) if (!ordemClasse.includes(c)) resumo.push(x);
    if (semCnpj.length) resumo.push({ classe: SEM_CNPJ, fornecedores: semCnpj.length, valor: centavos(semCnpj.reduce((s, l) => s + l.valorContabil, 0)), semCnpj: true });
    const total = centavos(resumo.reduce((s, x) => s + x.valor, 0));

    return {
      linhas,
      semCnpj,
      medidas,
      colunas: lista.colunas,
      tituloClasse,
      resumo,
      total,
      totalGeral: entradas.totalGeral,
      confere: entradas.totalGeral == null ? null : Math.abs(entradas.totalGeral - total) < 0.005,
      cnpjsComMovimento: linhas.reduce((s, l) => s + (l.varios ? 0 : 1), 0),
      nomesComVarios: linhas.filter((l) => l.varios).length,
      empresa: entradas.empresa,
      cnpjEmpresa: entradas.cnpjEmpresa,
      periodo: entradas.periodo,
    };
  }

  // ---------------------------------------------------------------- CBS e IBS

  /*
   * Estimativa da CBS e do IBS com as regras de 2027 (Reforma Tributária):
   * - alíquota padrão de 10,5%: CBS de 10,4% (a referência de 10,5% da Resolução do Senado nº 61/2026, menos o redutor
   *   de 0,1 ponto de 2027 e 2028) mais o IBS de teste, de 0,1%;
   * - base: valor da operação sem ICMS, ISS, PIS/Cofins e IPI (LC 214/2025, art. 12, § 2º, II e V);
   * - crédito: integral de quem paga CBS e IBS pelo regime regular; de quem paga pelo DAS (Simples puro), só o devido
   *   no Simples (art. 47, § 9º), que depende da faixa de cada fornecedor e por isso entra como um % da compra.
   */
  const ALIQUOTA_2027 = 10.5;
  const CREDITO = { 'NAO E SIMPLES NACIONAL': 'integral', 'SIMPLES NACIONAL COM IBS E CBS': 'integral', 'SIMPLES NACIONAL PURO': 'simples' };
  const COM_CNPJ = 'Com CNPJ no relatório';

  /** 'integral', 'simples' ou 'nenhum' (A conferir, Sem CNPJ, planilha sem classificação). */
  const regraCredito = (classe) => CREDITO[N.normalizarCabecalho(classe)] || 'nenhum';

  /** Valor da compra sem os tributos que não entram na base da CBS e do IBS. */
  function baseCbsIbs(l) {
    return centavos(Math.max(0, l.valorContabil - tributosForaDaBase(l.tributos)));
  }

  function somarGrupo(g, itens) {
    g.fornecedores = itens.length;
    g.compras = centavos(itens.reduce((s, x) => s + x.linha.valorContabil, 0));
    g.base = centavos(itens.reduce((s, x) => s + x.base, 0));
    g.credito = centavos(itens.reduce((s, x) => s + x.credito, 0));
    return g;
  }

  /**
   * Crédito de CBS e IBS das compras, por grupo (na ordem do resumo), para a tabela dinâmica e a planilha.
   * p: { aliquota, simples } em % (10.5 = 10,5%). Cada item: { linha (de cruzar), base, credito }.
   * Linha com `taxas` (total de matriz e filiais, js/grupo.js) usa as da empresa de onde veio, e não as de p.
   */
  function creditos(cruz, p) {
    const taxa = { integral: (p.aliquota || 0) / 100, simples: (p.simples || 0) / 100, nenhum: 0 };
    const classe = (l) => (cruz.tituloClasse ? texto(l.campos[cruz.tituloClasse]) : '') || COM_CNPJ;
    const grupos = cruz.resumo.map((x) => {
      const regra = x.semCnpj ? 'nenhum' : regraCredito(x.classe);
      const itens = (x.semCnpj ? cruz.semCnpj : cruz.linhas.filter((l) => classe(l) === x.classe)).map((linha) => {
        const base = baseCbsIbs(linha);
        return { linha, base, credito: centavos(base * (linha.taxas ? linha.taxas[regra] || 0 : taxa[regra])) };
      });
      return somarGrupo({ classe: x.classe, regra, semCnpj: !!x.semCnpj, itens }, itens);
    });
    const total = somarGrupo({}, grupos.reduce((t, g) => t.concat(g.itens), []));
    return { grupos, total };
  }

  /**
   * Imposto do período: débito sobre o faturamento menos o crédito das compras.
   * p: { faturamento, deducoes (ICMS, IPI e ISS das vendas, que saem da base), aliquota em % }. Saldo negativo = crédito que sobra.
   * As porcentagens da análise (0,084 = 8,4%): carga = saldo sobre o faturamento; cargaBruta = imposto antes do crédito
   * sobre o faturamento; cobre = parte do imposto que o crédito paga; resta = saldo sobre o imposto.
   */
  function apurar(credito, p) {
    const faturamento = p.faturamento || 0;
    const deducoes = p.deducoes || 0;
    const baseVendas = centavos(Math.max(0, faturamento - deducoes));
    const debito = centavos((baseVendas * (p.aliquota || 0)) / 100);
    const saldo = centavos(debito - credito);
    const sobre = (v, total) => (total > 0 ? v / total : 0);
    return {
      faturamento,
      deducoes,
      baseVendas,
      debito,
      credito,
      saldo,
      carga: sobre(saldo, faturamento),
      cargaBruta: sobre(debito, faturamento),
      cobre: sobre(credito, debito),
      resta: sobre(saldo, debito),
    };
  }

  /** A análise em uma frase, para quem não é da contabilidade: quanto do faturamento vai para o imposto (conta: de apurar). */
  function fraseDaCarga(conta) {
    if (!(conta.faturamento > 0)) return '';
    const emCem = (v) => dinheiro(v * 100);
    if (conta.saldo < 0) {
      const frase = 'O crédito das compras passa o imposto: não há CBS e IBS a pagar.';
      return conta.debito > 0 ? `${frase} Sem o crédito, seriam ${emCem(conta.cargaBruta)} de cada R$ 100 de faturamento.` : frase;
    }
    const frase = `De cada R$ 100 de faturamento, ${emCem(conta.carga)} vão para a CBS e o IBS.`;
    return conta.credito > 0 ? `${frase} Sem o crédito das compras, seriam ${emCem(conta.cargaBruta)}.` : frase;
  }

  // ---------------------------------------------------------------- planilha

  const tributosTexto = (l) => l.ordem.join(', ');
  const valorMedida = (l, m) => (l.tributos[m.tipo] ? l.tributos[m.tipo][m.medida] : 0);

  /** Títulos repetidos ganham " (2)", " (3)"…: o Excel não aceita colunas de tabela com o mesmo nome. */
  function semRepetir(colunas) {
    const usados = new Set();
    for (const c of colunas) {
      let t = c.t;
      for (let n = 2; usados.has(t.toLowerCase()); n++) t = `${c.t} (${n})`;
      usados.add(t.toLowerCase());
      c.t = t;
    }
    return colunas;
  }

  const BASE = 'Base da CBS e do IBS';
  const CREDITO_CBS = 'Crédito de CBS e IBS';
  const aspas = (v) => `"${String(v).replace(/"/g, '""')}"`; // texto dentro de fórmula do Excel

  /**
   * Colunas da aba Movimentação. imp: { doItem (linha → { base, credito }), regras ({ integral: [classes], simples: [classes] }),
   * celulaAliquota, celulaSimples (endereços no Resumo) }: o crédito é uma fórmula que segue a alíquota e o % do Resumo.
   */
  function colunasDaPlanilha(cruz, P, imp) {
    const E = P.E;
    const data = (v) => (typeof v === 'string' && /^\d{2}\/\d{2}\/\d{4}$/.test(v) ? P.dataExcel(v) : v);
    const larguraDe = (t) => (/situa|observ|motivo/i.test(t) ? 40 : /classifica/i.test(t) ? 30 : 18);
    const doRelatorio = (t) => ({ t, v: (l) => data(l.campos[t]), w: larguraDe(t), s: (l) => (typeof data(l.campos[t]) === 'number' && /^\d{2}\//.test(String(l.campos[t])) ? E.data : 0) });
    let colClasse = '';
    let colBase = '';
    const credito = (l, r) => {
      const x = imp.doItem.get(l);
      if (!colClasse) return x.credito; // planilha sem classificação: ninguém tem crédito na conta
      const ou = (lista) => (lista.length ? `OR(${lista.map((c) => `${colClasse}${r}=${aspas(c)}`).join(',')})` : 'FALSE');
      return { f: `ROUND(${colBase}${r}*IF(${ou(imp.regras.integral)},${imp.celulaAliquota},IF(${ou(imp.regras.simples)},${imp.celulaSimples},0)),2)`, v: x.credito };
    };
    const valores = [
      { t: 'Valor contábil', v: (l) => l.valorContabil, w: 16, s: E.dinheiro },
      { t: BASE, v: (l) => imp.doItem.get(l).base, w: 16, s: E.dinheiro },
      { t: CREDITO_CBS, v: credito, w: 16, s: E.dinheiro },
      { t: 'Tributos', v: tributosTexto, w: 16 },
    ].concat(cruz.medidas.map((m) => ({ t: m.titulo, v: (l) => valorMedida(l, m), w: 16, s: E.dinheiro })));
    const outras = cruz.colunas.filter((t) => t !== cruz.tituloClasse);
    const colunas = semRepetir(
      (cruz.tituloClasse ? [doRelatorio(cruz.tituloClasse)] : [])
        .concat([
          { t: 'Fornecedor', v: (l) => l.nome, w: 46 },
          { t: 'CNPJ', v: (l) => l.cnpj, w: 21, s: E.texto },
        ])
        .concat(valores, outras.map(doRelatorio), [{ t: 'Observação do cruzamento', v: (l) => l.nota, w: 70 }])
    );
    if (cruz.tituloClasse) colClasse = P.letra(0);
    colBase = P.letra(colunas.findIndex((c) => c.t === BASE));
    return colunas;
  }

  /** Linhas de uma tabela que começa em `inicio`; o valor e o estilo podem depender da linha (e do número dela). */
  function linhasTabela(P, pasta, colunas, dados, inicio) {
    const cab = P.linhaXml(inicio, colunas.map((c, i) => P.celula(pasta, i, inicio, c.t, P.E.cabecalho)), 30);
    return [cab].concat(
      dados.map((d, k) =>
        P.linhaXml(
          inicio + 1 + k,
          colunas.map((c, i) => P.celula(pasta, i, inicio + 1 + k, c.v(d, inicio + 1 + k), typeof c.s === 'function' ? c.s(d) : c.s))
        )
      )
    );
  }

  function abaTabela(P, pasta, o) {
    const linhas = linhasTabela(P, pasta, o.colunas, o.dados, 1);
    const tabelas = [];
    if (o.dados.length) tabelas.push(P.adicionarTabela(pasta, o.tabela, `A1:${P.letra(o.colunas.length - 1)}${o.dados.length + 1}`, o.colunas.map((c) => c.t)));
    else linhas.push(P.linhaXml(2, [P.celula(pasta, 0, 2, o.vazio, P.E.suave)]));
    P.adicionarAba(pasta, { nome: o.nome, cor: o.cor, linhas, tabelas, congelar: 1, repetir: 1, larguras: o.colunas.map((c) => c.w) });
  }

  /** Onde fica cada coisa no Resumo: a aba Movimentação aponta para a alíquota e o % do Simples puro. */
  function lugaresDoResumo(cruz) {
    const ini = 7;
    const total = ini + cruz.resumo.length;
    const imposto = total + 2;
    const r = { ini, total, imposto, faturamento: imposto + 2, deducoes: imposto + 3, aliquota: imposto + 4, simples: imposto + 5 };
    Object.assign(r, { debito: imposto + 6, credito: imposto + 7, saldo: imposto + 8, cargaBruta: imposto + 9, cobre: imposto + 10, carga: imposto + 11, notas: imposto + 13 });
    return r;
  }

  function abaResumo(P, pasta, cruz, info, imp) {
    const E = P.E;
    const c = (col, r, v, s) => P.celula(pasta, col, r, v, s);
    const lugar = imp.lugar;
    const partes = [cruz.empresa, cruz.cnpjEmpresa ? `CNPJ ${N.formatarCnpj(N.tratarCnpj(cruz.cnpjEmpresa).cnpj) || cruz.cnpjEmpresa}` : '', cruz.periodo ? `Período: ${cruz.periodo}` : '', `Gerado em ${info.data}`].filter(Boolean);
    const arquivos = [
      info.arquivoFornecedores && `Fornecedores: ${info.arquivoFornecedores}`,
      info.arquivoEntradas && `Entradas: ${info.arquivoEntradas}`,
      info.arquivoEntradasCfop && `Entradas por CFOP: ${info.arquivoEntradasCfop}`,
      info.arquivoSaidas && `Saídas: ${info.arquivoSaidas}`,
    ]
      .filter(Boolean)
      .join('  ·  ');
    let aviso;
    let estiloAviso = E.suave;
    if (cruz.confere === true) aviso = `O total confere com o Total Geral do Acompanhamento de Entradas.`;
    else if (cruz.confere === false) {
      aviso = `Atenção: o total (${dinheiro(cruz.total)}) é diferente do Total Geral do Acompanhamento de Entradas (${dinheiro(cruz.totalGeral)}).`;
      estiloAviso = E.aviso;
    } else aviso = 'O Acompanhamento de Entradas não tem a linha Total Geral para conferir o total.';
    const ini = lugar.ini;
    const linhas = [
      P.linhaXml(1, [c(1, 1, 'Movimentação de fornecedores', E.titulo)], 28),
      P.linhaXml(2, [c(1, 2, partes.join('  ·  '), E.suave)]),
      P.linhaXml(3, [c(1, 3, arquivos, E.suave)]),
      P.linhaXml(4, [c(1, 4, aviso, estiloAviso)]),
      P.linhaXml(ini - 1, ['Classificação', 'Fornecedores', 'Valor contábil', '% do valor', CREDITO_CBS].map((t, i) => c(i + 1, ini - 1, t, i ? E.cabecalhoCentro : E.cabecalho)), 30),
    ];
    // Crédito por grupo: soma a coluna da aba Movimentação, que segue a alíquota e o % do Simples puro daqui de baixo.
    const somaDaAba = cruz.tituloClasse && cruz.linhas.length;
    cruz.resumo.forEach((x, i) => {
      const r = ini + i;
      const g = imp.cred.grupos[i];
      const credito = somaDaAba && !x.semCnpj ? { f: `SUMIF(Movimentacao[${cruz.tituloClasse}],B${r},Movimentacao[${CREDITO_CBS}])`, v: g.credito } : g.credito;
      linhas.push(
        P.linhaXml(r, [c(1, r, x.classe, E.quebra), c(2, r, x.fornecedores, E.inteiro), c(3, r, x.valor, E.dinheiro), c(4, r, cruz.total ? x.valor / cruz.total : 0, E.porcento), c(5, r, credito, E.dinheiro)], 20)
      );
    });
    const rTotal = lugar.total;
    linhas.push(
      P.linhaXml(rTotal, [
        c(1, rTotal, 'Total', E.totalTexto),
        c(2, rTotal, cruz.resumo.reduce((s, x) => s + x.fornecedores, 0), E.totalInteiro),
        c(3, rTotal, cruz.total, E.totalDinheiro),
        c(4, rTotal, cruz.total ? 1 : 0, E.totalPorcento),
        c(5, rTotal, { f: `SUM(F${ini}:F${rTotal - 1})`, v: imp.cred.total.credito }, E.totalDinheiro),
      ])
    );

    // CBS e IBS do período: os quatro primeiros valores podem ser trocados no Excel; o resto é fórmula.
    const p = imp.imp;
    const temFaturamento = p.faturamento != null;
    const conta = apurar(imp.cred.total.credito, { faturamento: p.faturamento || 0, deducoes: p.deducoes || 0, aliquota: p.aliquota });
    const D = (r) => `D${r}`;
    const item = (r, rotulo, v, s, sRotulo) => P.linhaXml(r, [c(1, r, rotulo, sRotulo || E.quebra), c(3, r, v, s)], 20);
    // Com o Acompanhamento de Saídas (e os campos iguais à soma dos CFOPs marcados), o faturamento e as deduções
    // são fórmulas: somam os CFOPs com "Sim" na aba Saídas por CFOP.
    const sai = imp.saidas;
    const somaSaidas = (col, v) => ({ f: `SUMIFS(${TABELA_SAIDAS}[${col}],${TABELA_SAIDAS}[${ENTRA}],"Sim")`, v });
    const valorFat = sai && sai.formulas ? somaSaidas('Valor contábil', p.faturamento) : temFaturamento ? p.faturamento : null;
    const valorDed = sai && sai.formulas ? somaSaidas(FORA_BASE, p.deducoes || 0) : p.deducoes || null;
    linhas.push(
      P.linhaXml(lugar.imposto, [c(1, lugar.imposto, 'CBS e IBS do período (estimativa com as regras de 2027)', E.subtitulo)]),
      P.linhaXml(
        lugar.imposto + 1,
        [
          c(
            1,
            lugar.imposto + 1,
            sai && sai.formulas
              ? 'O faturamento e o ICMS somam os CFOPs com “Sim” na aba Saídas por CFOP. Pode trocar o Sim e o Não, ou os valores abaixo: a conta se refaz sozinha.'
              : 'Pode mudar os quatro primeiros valores: o resto da conta e o crédito da aba Movimentação se refazem sozinhos.',
            E.suave
          ),
        ]
      ),
      item(lugar.faturamento, `Faturamento do período${cruz.periodo ? ` (${cruz.periodo})` : ''}`, valorFat, E.dinheiro),
      item(lugar.deducoes, 'ICMS, IPI e ISS das vendas (saem da base)', valorDed, E.dinheiro),
      item(lugar.aliquota, 'Alíquota de CBS e IBS', p.aliquota / 100, E.porcento),
      item(lugar.simples, 'Crédito nas compras do Simples puro (% da compra)', (p.simples || 0) / 100, E.porcento),
      item(
        lugar.debito,
        'Imposto sobre o faturamento',
        { f: `IF(${D(lugar.faturamento)}="","",ROUND(MAX(0,${D(lugar.faturamento)}-N(${D(lugar.deducoes)}))*${D(lugar.aliquota)},2))`, v: temFaturamento ? conta.debito : '' },
        E.dinheiro
      ),
      item(lugar.credito, '(−) Crédito das compras', { f: `F${rTotal}`, v: imp.cred.total.credito }, E.dinheiro),
      item(lugar.saldo, '(=) CBS e IBS a pagar (negativo: crédito que sobra)', { f: `IF(${D(lugar.faturamento)}="","",${D(lugar.debito)}-${D(lugar.credito)})`, v: temFaturamento ? conta.saldo : '' }, E.totalDinheiro, E.totalTexto),
      item(lugar.cargaBruta, 'Análise: imposto antes do crédito (% do faturamento)', { f: `IF(N(${D(lugar.faturamento)})>0,${D(lugar.debito)}/${D(lugar.faturamento)},"")`, v: temFaturamento && p.faturamento > 0 ? conta.cargaBruta : '' }, E.porcento),
      item(lugar.cobre, 'Análise: crédito das compras (% do imposto)', { f: `IF(N(${D(lugar.debito)})>0,${D(lugar.credito)}/${D(lugar.debito)},"")`, v: conta.debito > 0 ? conta.cobre : '' }, E.porcento),
      item(lugar.carga, 'Análise: a pagar (% do faturamento)', { f: `IF(N(${D(lugar.faturamento)})>0,${D(lugar.saldo)}/${D(lugar.faturamento)},"")`, v: temFaturamento && p.faturamento > 0 ? conta.carga : '' }, E.porcento)
    );

    const notas = [
      'Painel: os números deste Resumo no formato do Painel Tributário do site, para apresentar ou imprimir. Ele se refaz com o que mudar aqui.',
      'Movimentação: uma linha por fornecedor com compras no período, com a classificação do relatório de fornecedores e os valores do Acompanhamento de Entradas.',
      ...(info.entradasCfop ? ['Entradas por CFOP: as mesmas compras separadas pela operação, para conferir o crédito. A conta acima usa o tipo do fornecedor, e não o CFOP.'] : []),
      ...(sai ? ['Saídas por CFOP: um CFOP por linha do Acompanhamento de Saídas. Entram no faturamento as vendas e os serviços; exportação (sem CBS e IBS), transferência, devolução de compra e remessas ficam de fora.'] : []),
      `${SEM_CNPJ}: nomes do Acompanhamento de Entradas que não estão no relatório de fornecedores (pessoas físicas, ou CNPJs que não foram consultados).`,
      'O Acompanhamento de Entradas não mostra o CNPJ: o cruzamento é pelo nome. Quando o mesmo nome tem mais de um CNPJ, eles ficam numa linha só, com os valores somados e os CNPJs na “Observação do cruzamento”.',
      ...NOTAS_CBS_IBS,
    ];
    let r = lugar.notas;
    linhas.push(P.linhaXml(r++, [c(1, r - 1, 'Como ler', E.subtitulo)]));
    for (const t of notas) linhas.push(P.linhaXml(r, [c(1, r++, t, E.normal)]));
    P.adicionarAba(pasta, { nome: 'Resumo', cor: P.VERDE, semGrade: true, linhas, larguras: [2, 50, 14, 18, 13, 20] });
  }

  const TABELA_SAIDAS = 'SaidasCfop';
  const ENTRA = 'Entra no faturamento';
  const FORA_BASE = 'Fora da base';
  const SITUACAO = { faturamento: 'Faturamento', exportacao: 'Exportação', fora: 'Não é faturamento' };

  /** Aba Saídas por CFOP: cada CFOP do Acompanhamento de Saídas, se entra no faturamento e os tributos dele. */
  function abaSaidas(P, pasta, saidas, marcados) {
    const E = P.E;
    const tipos = saidas.tipos.filter((t) => saidas.cfops.some((x) => x.tributos[t]));
    const doTipo = (x, t, m) => (x.tributos[t] ? x.tributos[t][m] : 0);
    const colunas = semRepetir(
      [
        { t: 'CFOP', v: (x) => x.cfop, w: 9, s: E.texto },
        { t: 'Operação', v: (x) => x.nome, w: 52 },
        { t: 'Situação', v: (x) => SITUACAO[x.grupo] || x.grupo, w: 18 },
        { t: ENTRA, v: (x) => (marcados.has(x.cfop) ? 'Sim' : 'Não'), w: 14 },
        { t: 'Valor contábil', v: (x) => x.valorContabil, w: 17, s: E.dinheiro },
      ]
        .concat(tipos.flatMap((t) => [
          { t: `${t} – Base de cálculo`, v: (x) => doTipo(x, t, 'base'), w: 17, s: E.dinheiro },
          { t: `${t} – Valor`, v: (x) => doTipo(x, t, 'valor'), w: 16, s: E.dinheiro },
        ]))
        .concat([
          { t: FORA_BASE, v: (x) => x.foraDaBase, w: 16, s: E.dinheiro },
          { t: BASE, v: (x) => centavos(x.valorContabil - x.foraDaBase), w: 17, s: E.dinheiro },
          { t: 'Observação', v: (x) => x.motivo, w: 50 },
        ])
    );
    abaTabela(P, pasta, { nome: 'Saídas por CFOP', tabela: TABELA_SAIDAS, cor: P.VERDE, colunas, dados: saidas.cfops, vazio: 'O Acompanhamento de Saídas não tem CFOPs.' });
  }

  const TABELA_ENTRADAS = 'EntradasCfop';
  const DA_CREDITO = 'Dá crédito';
  const POSSIVEL = 'Crédito possível';
  const OPERACAO = { credito: 'Compra que dá crédito', devolucao: 'Devolução de venda', sem: 'Sem crédito' };
  const NOTA_OPERACAO = { devolucao: 'Diminui o imposto das vendas; a conta ainda não desconta', sem: 'Não é compra' };

  /**
   * Aba Entradas por CFOP: cada CFOP do Acompanhamento de Entradas, se dá crédito e quanto daria (base × alíquota do Resumo),
   * com um quadro no topo que compara esse crédito possível com o usado na conta (que é pelo tipo do fornecedor).
   */
  function abaEntradasCfop(P, pasta, porCfop, imp) {
    const E = P.E;
    const aliquota = (imp.imp.aliquota || 0) / 100;
    const possivel = (x) => (x.credita ? centavos(x.base * aliquota) : 0);
    const tipos = porCfop.tipos.filter((t) => porCfop.cfops.some((x) => x.tributos[t]));
    const doTipo = (x, t, m) => (x.tributos[t] ? x.tributos[t][m] : 0);
    const inicio = 13;
    let colCredita = '';
    let colBase = '';
    const colunas = semRepetir(
      [
        { t: 'CFOP', v: (x) => x.cfop, w: 9, s: E.texto },
        { t: 'Operação', v: (x) => x.nome, w: 62 },
        { t: 'Situação', v: (x) => OPERACAO[x.grupo] || x.grupo, w: 24 },
        { t: DA_CREDITO, v: (x) => (x.credita ? 'Sim' : 'Não'), w: 18 },
        { t: 'Valor contábil', v: (x) => x.valorContabil, w: 18, s: E.dinheiro },
        { t: BASE, v: (x) => x.base, w: 21, s: E.dinheiro },
        { t: POSSIVEL, v: (x, r) => ({ f: `IF(${colCredita}${r}="Sim",ROUND(${colBase}${r}*${imp.celulaAliquota},2),0)`, v: possivel(x) }), w: 18, s: E.dinheiro },
        { t: FORA_BASE, v: (x) => x.foraDaBase, w: 16, s: E.dinheiro },
      ]
        .concat(tipos.flatMap((t) => [
          { t: `${t} – Base de cálculo`, v: (x) => doTipo(x, t, 'base'), w: 17, s: E.dinheiro },
          { t: `${t} – Valor`, v: (x) => doTipo(x, t, 'valor'), w: 16, s: E.dinheiro },
        ]))
        .concat([{ t: 'Observação', v: (x) => x.motivo || NOTA_OPERACAO[x.grupo] || '', w: 60 }])
    );
    colCredita = P.letra(colunas.findIndex((c) => c.t === DA_CREDITO));
    colBase = P.letra(colunas.findIndex((c) => c.t === BASE));

    const c = (col, r, v, s) => P.celula(pasta, col, r, v, s);
    const soma = (lista, m) => centavos(lista.reduce((s, x) => s + m(x), 0));
    const coluna = (nome) => `${TABELA_ENTRADAS}[${nome}]`;
    const somaDe = (nome, sim) => `SUMIFS(${coluna(nome)},${coluna(DA_CREDITO)},"${sim}")`;
    // Quadro do topo: colunas C a G, embaixo dos mesmos títulos da tabela (valor, base e crédito possível em E, F e G).
    const linhaQuadro = (r, rotulo, sim, lista) =>
      P.linhaXml(r, [
        c(1, r, rotulo, E.quebra),
        c(2, r, '', E.quebra),
        c(3, r, { f: `COUNTIFS(${coluna(DA_CREDITO)},"${sim}")`, v: lista.length }, E.inteiro),
        c(4, r, { f: somaDe('Valor contábil', sim), v: soma(lista, (x) => x.valorContabil) }, E.dinheiro),
        c(5, r, { f: somaDe(BASE, sim), v: soma(lista, (x) => x.base) }, E.dinheiro),
        c(6, r, { f: somaDe(POSSIVEL, sim), v: soma(lista, possivel) }, E.dinheiro),
      ], 20);
    const dao = porCfop.cfops.filter((x) => x.credita);
    const nao = porCfop.cfops.filter((x) => !x.credita);
    const totalPossivel = soma(dao, possivel);
    const usado = imp.cred.total.credito;
    const valorNao = soma(nao, (x) => x.valorContabil);
    const total = (col, v) => ({ f: `SUM(${col}5:${col}6)`, v });
    const linhas = [
      P.linhaXml(1, [c(0, 1, 'Entradas por CFOP', E.titulo)], 28),
      P.linhaXml(2, [c(0, 2, 'As compras do período separadas pela operação, para conferir o crédito de CBS e IBS. Pode trocar o Sim e o Não da coluna “Dá crédito”: os totais se refazem.', E.suave)]),
      P.linhaXml(4, ['Conferência do crédito', '', 'CFOPs', 'Valor contábil', BASE, POSSIVEL].map((t, i) => c(i + 1, 4, t, i ? E.cabecalhoCentro : E.cabecalho)), 30),
      linhaQuadro(5, 'Operações que dão crédito', 'Sim', dao),
      linhaQuadro(6, 'Operações que não dão crédito', 'Não', nao),
      P.linhaXml(7, [
        c(1, 7, 'Total das entradas', E.totalTexto),
        c(2, 7, '', E.totalTexto),
        c(3, 7, total('D', porCfop.cfops.length), E.totalInteiro),
        c(4, 7, total('E', porCfop.total), E.totalDinheiro),
        c(5, 7, total('F', soma(porCfop.cfops, (x) => x.base)), E.totalDinheiro),
        c(6, 7, total('G', totalPossivel), E.totalDinheiro),
      ]),
      P.linhaXml(8, [c(1, 8, 'Crédito usado na conta do imposto (pelo tipo do fornecedor)', E.quebra), ...[2, 3, 4, 5].map((k) => c(k, 8, '', E.quebra)), c(6, 8, { f: imp.celulaCredito, v: usado }, E.dinheiro)], 20),
      P.linhaXml(10, [
        c(
          1,
          10,
          {
            f:
              'IF(G8>G7+0.005,"Atenção: o crédito usado na conta passa o crédito possível destas operações em R$ "&FIXED(G8-G7,2)&". Confira os fornecedores das operações sem crédito.",' +
              '"O crédito possível supõe que todo fornecedor dá crédito integral. O usado na conta é menor porque o Simples puro dá menos, e quem está sem CNPJ ou a conferir não dá.")',
            v:
              usado > totalPossivel + 0.005
                ? `Atenção: o crédito usado na conta passa o crédito possível destas operações em ${reaisExcel(usado - totalPossivel)}. Confira os fornecedores das operações sem crédito.`
                : 'O crédito possível supõe que todo fornecedor dá crédito integral. O usado na conta é menor porque o Simples puro dá menos, e quem está sem CNPJ ou a conferir não dá.',
          },
          usado > totalPossivel + 0.005 ? E.aviso : E.suave
        ),
      ]),
      P.linhaXml(11, [
        c(
          1,
          11,
          {
            f: 'IF(E6>0,"Há R$ "&FIXED(E6,2)&" em operações que não dão crédito. A conta não olha o CFOP: se o fornecedor delas dá crédito, essas compras entraram no crédito usado.","Todas as operações dão crédito.")',
            v:
              valorNao > 0
                ? `Há ${reaisExcel(valorNao)} em operações que não dão crédito. A conta não olha o CFOP: se o fornecedor delas dá crédito, essas compras entraram no crédito usado.`
                : 'Todas as operações dão crédito.',
          },
          valorNao > 0 ? E.aviso : E.suave
        ),
      ]),
    ].concat(linhasTabela(P, pasta, colunas, porCfop.cfops, inicio));
    const tabela = P.adicionarTabela(pasta, TABELA_ENTRADAS, `A${inicio}:${P.letra(colunas.length - 1)}${inicio + porCfop.cfops.length}`, colunas.map((x) => x.t));
    P.adicionarAba(pasta, { nome: 'Entradas por CFOP', cor: P.VERDE, semGrade: true, linhas, tabelas: [tabela], repetir: inicio, larguras: colunas.map((x) => x.w) });
  }

  /** Como a conta da CBS e do IBS é feita: vai no Resumo da planilha e na tela. */
  const NOTAS_CBS_IBS = [
    'Alíquota de 10,5% em 2027: CBS de 10,4% (a referência de 10,5% fixada pela Resolução do Senado nº 61/2026, menos 0,1 ponto em 2027 e 2028) mais IBS de 0,1%.',
    'Base da CBS e do IBS: valor da nota sem ICMS, IPI e ISS, que não entram na base (LC 214/2025, art. 12, § 2º). Vale para as compras e para as vendas.',
    'Faturamento pelo Acompanhamento de Saídas: entram só os CFOPs de venda e de serviço. Exportação não tem CBS nem IBS; transferência, devolução de compra, remessa e venda de ativo não são faturamento.',
    'Crédito integral (base × alíquota): Não é Simples Nacional e Simples Nacional com IBS e CBS, que pagam pelo regime regular.',
    'Simples Nacional puro: o crédito é só o que o fornecedor deve de CBS e IBS no DAS (LC 214/2025, art. 47, § 9º), que muda com a faixa de cada um; entra o % informado.',
    `A conferir e ${SEM_CNPJ}: ficam sem crédito na conta.`,
    'É uma estimativa: produto com alíquota reduzida, isenção ou regime específico, e compra que não dá crédito (bem de uso pessoal, por exemplo), mudam o valor.',
  ];

  /** "R$ 1.234,56" com espaço comum, como a fórmula "R$ "&FIXED(v,2) do Excel. */
  const reaisExcel = (v) => dinheiro(v).replace(/\u00a0/g, ' ');

  const formatoReal = typeof Intl !== 'undefined' ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }) : null;
  function dinheiro(v) {
    return formatoReal ? formatoReal.format(v || 0) : `R$ ${(v || 0).toFixed(2)}`;
  }

  /**
   * info: { data, arquivoFornecedores, arquivoEntradas, arquivoSaidas, imposto: { faturamento, deducoes (R$, ou null), aliquota,
   * simples (%) }, saidas: { dados (de lerSaidas), marcados (Set de CFOPs) } ou null, entradasCfop: de lerEntradasCfop ou null,
   * arquivoEntradasCfop }. Devolve os bytes do .xlsx.
   */
  async function gerar(JSZip, cruz, info) {
    const P = R.planilha;
    if (!cruz.linhas.length && !cruz.semCnpj.length) throw new Error('não há movimentação para a planilha');
    const p = Object.assign({ faturamento: null, deducoes: null, aliquota: ALIQUOTA_2027, simples: 0 }, info.imposto);
    const cred = creditos(cruz, p);
    const lugar = lugaresDoResumo(cruz);
    const doItem = new Map();
    for (const g of cred.grupos) for (const x of g.itens) doItem.set(x.linha, x);
    const classesCom = (regra) => cred.grupos.filter((g) => !g.semCnpj && g.regra === regra).map((g) => g.classe);
    // Os valores do Resumo viram fórmulas sobre a aba Saídas por CFOP se forem a soma dos CFOPs marcados.
    let saidas = null;
    if (info.saidas && info.saidas.dados) {
      const t = somarSaidas(info.saidas.dados, info.saidas.marcados);
      const formulas = t.quantos > 0 && p.faturamento != null && Math.abs(p.faturamento - t.faturamento) < 0.005 && Math.abs((p.deducoes || 0) - t.deducoes) < 0.005;
      saidas = { dados: info.saidas.dados, marcados: info.saidas.marcados, formulas };
    }
    const imp = {
      imp: p,
      saidas,
      cred,
      lugar,
      doItem,
      regras: { integral: classesCom('integral'), simples: classesCom('simples') },
      celulaAliquota: `Resumo!$D$${lugar.aliquota}`,
      celulaSimples: `Resumo!$D$${lugar.simples}`,
      celulaCredito: `Resumo!$D$${lugar.credito}`,
    };
    const pasta = P.novaPasta();
    PainelExcel.aba(P, pasta, {
      cruz,
      cred,
      p,
      conta: p.faturamento > 0 ? apurar(cred.total.credito, p) : null,
      frase: p.faturamento > 0 ? fraseDaCarga(apurar(cred.total.credito, p)).replace(/\u00a0/g, ' ') : '',
      lugar,
      saidas: saidas && { cfops: saidas.dados.cfops, marcados: saidas.marcados, tabela: TABELA_SAIDAS, entra: ENTRA, foraDaBase: FORA_BASE },
      avisos: saidas ? conferirSaidas(saidas.dados, cruz) : [],
    });
    abaResumo(P, pasta, cruz, info, imp);
    abaTabela(P, pasta, { nome: 'Movimentação', tabela: 'Movimentacao', cor: P.VERDE, colunas: colunasDaPlanilha(cruz, P, imp), dados: cruz.linhas, vazio: 'Nenhum fornecedor do relatório teve movimentação.' });
    // A coluna CNPJ só entra se o Acompanhamento de Entradas mostrar algum.
    const comCnpj = cruz.semCnpj.some((l) => l.cnpj);
    const colunasSem = semRepetir(
      [{ t: 'Fornecedor', v: (l) => l.nome, w: 46 }]
        .concat(comCnpj ? [{ t: 'CNPJ', v: (l) => l.cnpj, w: 21, s: P.E.texto }] : [])
        .concat([
        { t: 'Valor contábil', v: (l) => l.valorContabil, w: 16, s: P.E.dinheiro },
        { t: 'Tributos', v: tributosTexto, w: 16 },
        ])
        .concat(cruz.medidas.map((m) => ({ t: m.titulo, v: (l) => valorMedida(l, m), w: 16, s: P.E.dinheiro })))
        .concat([{ t: 'Observação', v: (l) => l.nota, w: 70 }])
    );
    abaTabela(P, pasta, { nome: SEM_CNPJ.slice(0, 31), tabela: 'SemCnpj', colunas: colunasSem, dados: cruz.semCnpj, vazio: 'Todos os nomes do Acompanhamento de Entradas estão no relatório de fornecedores.' });
    if (info.entradasCfop) abaEntradasCfop(P, pasta, info.entradasCfop, imp);
    if (saidas) abaSaidas(P, pasta, saidas.dados, saidas.marcados);
    return P.empacotar(JSZip, pasta);
  }

  const nomeArquivo = (d) => `movimentacao_fornecedores_${N.hojeISO(d)}.xlsx`;

  return {
    MEDIDAS,
    SEM_CNPJ,
    ALIQUOTA_2027,
    NOTAS_CBS_IBS,
    numero,
    lerEntradas,
    lerFornecedores,
    lerSaidas,
    lerEntradasCfop,
    somarSaidas,
    conferirSaidas,
    conferirEntradasCfop,
    identificar,
    cruzar,
    regraCredito,
    baseCbsIbs,
    creditos,
    apurar,
    fraseDaCarga,
    gerar,
    nomeArquivo,
    dinheiro,
    chaveNome,
    chavePalavras,
  };
});
