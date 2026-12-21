/*
 * Matriz e filiais: o resultado de cada empresa do grupo e o total, para Entradas e Faturamento e o Painel Tributário.
 * Cada empresa envia os próprios relatórios, na própria conta (js/guardados.js). Aqui:
 * - analisar(): a conta de uma empresa, igual à da aba Entradas e Faturamento dela (cruzamento, crédito e imposto);
 * - juntar(): o total do grupo, no mesmo formato que o Painel recebe de uma empresa só. As compras do mesmo fornecedor
 *   em várias empresas viram uma linha, e os CFOPs das saídas são somados. O crédito de cada compra usa a alíquota e o
 *   % do Simples da empresa que comprou, então o total do crédito é a soma do crédito de cada uma.
 * Não lê arquivo nem usa DOM: funciona no navegador (window.Grupo) e no Node, para poder ser testado.
 */
(function (raiz, fabrica) {
  const node = typeof module === 'object' && module.exports;
  const api = node ? fabrica(require('./entradas.js')) : fabrica(raiz.Entradas);
  if (node) module.exports = api;
  else raiz.Grupo = api;
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  const COM_CNPJ = 'Com CNPJ no relatório';
  const texto = (v) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim();
  const centavos = (v) => (Math.sign(v) * Math.round(Number(Math.abs(v * 100).toPrecision(15)))) / 100 || 0;

  function somarTributos(destino, origem, ordem) {
    for (const tipo of Object.keys(origem || {})) {
      if (!destino[tipo]) {
        destino[tipo] = { base: 0, valor: 0, isentas: 0, outras: 0 };
        if (!ordem.includes(tipo)) ordem.push(tipo);
      }
      for (const m of E.MEDIDAS) destino[tipo][m.id] = centavos(destino[tipo][m.id] + (origem[tipo][m.id] || 0));
    }
  }

  /** Campo digitado na aba (R$ ou %) → número; vazio ou errado → null. */
  function campo(t, pct) {
    if (typeof t !== 'string') return null;
    const v = E.numero(t.trim().replace(/%$/, '').trim());
    return v == null || v < 0 || (pct && v > 100) ? null : v;
  }

  /**
   * Os CFOPs marcados e os valores da conta de uma empresa, como a aba dela mostra ao abrir.
   * campos: o que a aba guardou (mov:campos) ou null. Sem campos, o faturamento é a soma dos CFOPs que o site separou.
   */
  function parametrosDe(campos, saidas) {
    let marcados = saidas ? saidas.cfops.filter((c) => c.entra).map((c) => c.cfop) : [];
    if (saidas && campos && Array.isArray(campos.marcados)) {
      const existem = new Set(saidas.cfops.map((c) => c.cfop));
      marcados = campos.marcados.filter((c) => existem.has(c));
    }
    let faturamento = campos ? campo(campos.faturamento) : null;
    let deducoes = campos ? campo(campos.deducoes) : null;
    if (!campos && saidas) {
      const t = E.somarSaidas(saidas, new Set(marcados));
      if (t.quantos) ({ faturamento, deducoes } = t);
    }
    const aliquota = campos ? campo(campos.aliquota, true) : null;
    const simples = campos ? campo(campos.pctSimples, true) : null;
    return {
      p: { faturamento, deducoes, aliquota: aliquota == null ? E.ALIQUOTA_2027 : aliquota, simples: simples == null ? 0 : simples },
      marcados,
    };
  }

  /**
   * A conta de uma empresa.
   * lidos: { fornecedores (de Entradas.lerFornecedores), entradas (lerEntradas), saidas (lerSaidas) }, cada um ou null.
   * o: { campos } (o que a aba guardou) ou { p, marcados } (o que está na tela agora); arquivos: nomes, para o Painel.
   * Devolve { ok, falta: [o que falta], cruz, saidas, marcados, p, cred, conta, dados (o que o Painel recebe) }.
   */
  function analisar(lidos, o) {
    const l = lidos || {};
    const opcoes = o || {};
    const falta = [];
    if (!l.fornecedores) falta.push('o relatório de fornecedores');
    if (!l.entradas) falta.push('o Acompanhamento de Entradas');
    const base = opcoes.p ? { p: opcoes.p, marcados: [...(opcoes.marcados || [])] } : parametrosDe(opcoes.campos || null, l.saidas || null);
    const r = { ok: false, falta, cruz: null, saidas: l.saidas || null, marcados: base.marcados, p: base.p, cred: null, conta: null, dados: null };
    if (falta.length) return r;
    try {
      r.cruz = opcoes.cruz || E.cruzar(l.entradas, l.fornecedores);
    } catch (e) {
      r.falta.push(`um cruzamento que funcione (${e && e.message ? e.message : e})`);
      return r;
    }
    r.cred = E.creditos(r.cruz, r.p);
    r.conta = r.p.faturamento != null && r.p.faturamento > 0 ? E.apurar(r.cred.total.credito, r.p) : null;
    r.ok = true;
    r.dados = {
      cruz: r.cruz,
      parametros: Object.assign({}, r.p),
      arquivos: opcoes.arquivos || {},
      saidas: r.saidas ? Object.assign({}, r.saidas, { marcados: r.marcados }) : null,
      em: Date.now(),
    };
    return r;
  }

  const datas = (t) => String(t || '').match(/\d{2}\/\d{2}\/\d{4}/g) || [];
  /** O mesmo período em todas (pelas datas de início e fim), ou ''. */
  function periodoComum(periodos) {
    const validos = periodos.filter(Boolean);
    if (!validos.length) return '';
    const chave = (p) => {
      const d = datas(p);
      return d.length ? `${d[0]}-${d[d.length - 1]}` : p;
    };
    return validos.every((p) => chave(p) === chave(validos[0])) && validos.length === periodos.length ? validos[0] : '';
  }

  /** Junta as compras de cada empresa (com as taxas dela) num cruzamento só. */
  function juntarCruz(lista, nomeGrupo) {
    const tituloClasse = (lista.find((x) => x.cruz.tituloClasse) || { cruz: { tituloClasse: '' } }).cruz.tituloClasse;
    const colunas = [];
    for (const x of lista) for (const c of x.cruz.colunas || []) if (!colunas.includes(c)) colunas.push(c);
    const ordemClasse = [];
    const linhas = new Map();
    const semCnpj = new Map();
    const taxasDe = (p) => ({ integral: (p.aliquota || 0) / 100, simples: (p.simples || 0) / 100, nenhum: 0 });

    const juntarEm = (mapa, chave, l, x, extra) => {
      if (!mapa.has(chave)) {
        mapa.set(chave, Object.assign({}, l, extra, { valorContabil: 0, tributos: {}, ordem: [], notas: [], porEmpresa: [] }));
      }
      const g = mapa.get(chave);
      g.valorContabil = centavos(g.valorContabil + l.valorContabil);
      somarTributos(g.tributos, l.tributos, g.ordem);
      if (l.nota && !g.notas.includes(l.nota)) g.notas.push(l.nota);
      g.porEmpresa.push({ nome: x.nome, valor: l.valorContabil });
    };

    for (const x of lista) {
      const taxas = taxasDe(x.p);
      for (const l of x.cruz.linhas) {
        const classe = (x.cruz.tituloClasse ? texto(l.campos[x.cruz.tituloClasse]) : '') || COM_CNPJ;
        if (!ordemClasse.includes(classe)) ordemClasse.push(classe);
        const campos = Object.assign({}, l.campos);
        if (tituloClasse) campos[tituloClasse] = classe === COM_CNPJ ? '' : classe;
        const quem = l.varios ? `varios:${E.chaveNome(l.nome)}` : l.cnpj;
        // Só junta compras com a mesma taxa de crédito (a que vale para a classe do fornecedor).
        const taxa = taxas[E.regraCredito(classe)] || 0;
        juntarEm(linhas, `${quem}|${classe}|${taxa}`, l, x, { campos, taxas });
      }
      for (const l of x.cruz.semCnpj || []) juntarEm(semCnpj, l.cnpj || E.chaveNome(l.nome), l, x, { taxas });
    }

    const reais = (v) => E.dinheiro(v);
    const fechar = (g) => {
      const quem = g.porEmpresa.length === 1 ? `Compras de ${g.porEmpresa[0].nome}.` : `Compras de ${g.porEmpresa.map((e) => `${e.nome} (${reais(e.valor)})`).join(', ')}.`;
      g.nota = [quem, ...g.notas].join(' ');
      g.empresas = g.porEmpresa.map((e) => e.nome);
      delete g.notas;
      return g;
    };
    const classe = (l) => (tituloClasse ? texto(l.campos[tituloClasse]) : '') || COM_CNPJ;
    const listaLinhas = [...linhas.values()].map(fechar);
    const listaSem = [...semCnpj.values()].map(fechar);
    const posicao = (l) => ordemClasse.indexOf(classe(l));
    listaLinhas.sort((a, b) => posicao(a) - posicao(b) || b.valorContabil - a.valorContabil || a.nome.localeCompare(b.nome, 'pt-BR'));
    listaSem.sort((a, b) => b.valorContabil - a.valorContabil || a.nome.localeCompare(b.nome, 'pt-BR'));

    const resumo = [];
    for (const c of ordemClasse) {
      const daClasse = listaLinhas.filter((l) => classe(l) === c);
      if (daClasse.length) resumo.push({ classe: c, fornecedores: daClasse.length, valor: centavos(daClasse.reduce((s, l) => s + l.valorContabil, 0)) });
    }
    if (listaSem.length) resumo.push({ classe: E.SEM_CNPJ, fornecedores: listaSem.length, valor: centavos(listaSem.reduce((s, l) => s + l.valorContabil, 0)), semCnpj: true });
    const total = centavos(resumo.reduce((s, x) => s + x.valor, 0));
    const totais = lista.map((x) => x.cruz.totalGeral);
    const medidas = [];
    for (const x of lista) for (const m of x.cruz.medidas || []) if (!medidas.some((y) => y.tipo === m.tipo && y.medida === m.medida)) medidas.push(m);

    return {
      linhas: listaLinhas,
      semCnpj: listaSem,
      medidas,
      colunas,
      tituloClasse,
      resumo,
      total,
      totalGeral: totais.every((t) => t != null) ? centavos(totais.reduce((s, t) => s + t, 0)) : null,
      confere: null,
      cnpjsComMovimento: listaLinhas.reduce((s, l) => s + (l.varios ? 0 : 1), 0),
      nomesComVarios: listaLinhas.filter((l) => l.varios).length,
      empresa: nomeGrupo,
      cnpjEmpresa: '',
      periodo: periodoComum(lista.map((x) => x.cruz.periodo)),
      grupo: true,
    };
  }

  /** Soma os CFOPs das saídas. Um CFOP marcado numa empresa e não em outra vira duas linhas (a de fora com "*"). */
  function juntarSaidas(lista) {
    const comSaidas = lista.filter((x) => x.saidas);
    if (!comSaidas.length) return null;
    const porCfop = new Map();
    for (const x of comSaidas) {
      const marcados = new Set(x.marcados);
      for (const c of x.saidas.cfops) {
        if (!porCfop.has(c.cfop)) porCfop.set(c.cfop, { entra: null, fora: null, foraEm: [] });
        const lado = marcados.has(c.cfop) ? 'entra' : 'fora';
        const g = porCfop.get(c.cfop);
        if (!g[lado]) g[lado] = Object.assign({}, c, { valorContabil: 0, foraDaBase: 0, tributos: {}, ordem: [] });
        const a = g[lado];
        a.valorContabil = centavos(a.valorContabil + c.valorContabil);
        a.foraDaBase = centavos(a.foraDaBase + c.foraDaBase);
        somarTributos(a.tributos, c.tributos, a.ordem);
        if (lado === 'fora' && !g.foraEm.includes(x.nome)) g.foraEm.push(x.nome);
      }
    }
    const cfops = [];
    const marcados = [];
    for (const [codigo, g] of porCfop) {
      if (g.entra) {
        cfops.push(g.entra);
        marcados.push(codigo);
      }
      if (g.fora) {
        if (g.entra) cfops.push(Object.assign(g.fora, { cfop: `${codigo}*`, motivo: `Fora do faturamento em ${g.foraEm.join(', ')} (CFOP não marcado lá).` }));
        else cfops.push(g.fora);
      }
    }
    cfops.sort((a, b) => a.cfop.localeCompare(b.cfop));
    const tipos = [];
    for (const x of comSaidas) for (const t of x.saidas.tipos || []) if (!tipos.includes(t)) tipos.push(t);
    const totais = comSaidas.map((x) => x.saidas.totalGeral);
    const confere = comSaidas.some((x) => x.saidas.confere === false) ? false : comSaidas.every((x) => x.saidas.confere === true) ? true : null;
    return {
      empresa: '',
      cnpjEmpresa: '',
      periodo: periodoComum(comSaidas.map((x) => x.saidas.periodo)),
      cfops,
      tipos,
      total: centavos(cfops.reduce((s, c) => s + c.valorContabil, 0)),
      totalGeral: totais.every((t) => t != null) ? centavos(totais.reduce((s, t) => s + t, 0)) : null,
      confere,
      marcados,
    };
  }

  const juntarNomes = (nomes) => (nomes.length < 2 ? nomes.join('') : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`);

  /**
   * O total do grupo. membros: [{ id, nome, analise (de analisar) }], a matriz primeiro.
   * Devolve { dados (o que o Painel recebe, ou null se nenhuma empresa tem o cruzamento), cred, conta, avisos, incluidas }.
   */
  function juntar(membros, nomeGrupo) {
    const lista = membros.filter((m) => m.analise && m.analise.ok).map((m) => ({ nome: m.nome, cruz: m.analise.cruz, p: m.analise.p, saidas: m.analise.saidas, marcados: m.analise.marcados }));
    const avisos = [];
    const fora = membros.filter((m) => !(m.analise && m.analise.ok));
    if (fora.length) {
      avisos.push(`Fica${fora.length > 1 ? 'm' : ''} fora do total: ${fora.map((m) => `${m.nome} (falta ${juntarNomes((m.analise && m.analise.falta) || ['os relatórios'])})`).join('; ')}.`);
    }
    if (!lista.length) return { dados: null, cred: null, conta: null, avisos, incluidas: 0 };

    const semFat = lista.filter((x) => !(x.p.faturamento > 0));
    if (semFat.length && semFat.length < lista.length) avisos.push(`Sem faturamento informado: ${juntarNomes(semFat.map((x) => x.nome))}. O faturamento do grupo não inclui ${semFat.length > 1 ? 'essas empresas' : 'essa empresa'}.`);
    const periodos = lista.map((x) => x.cruz.periodo);
    if (lista.length > 1 && !periodoComum(periodos)) {
      avisos.push(`Os períodos das entradas são diferentes: ${lista.map((x) => `${x.nome} (${x.cruz.periodo || 'sem período'})`).join('; ')}. Confira se os relatórios são do mesmo mês.`);
    }
    const aliquotas = [...new Set(lista.map((x) => x.p.aliquota))];
    if (aliquotas.length > 1) avisos.push(`As empresas usam alíquotas diferentes (${aliquotas.map((a) => `${String(a).replace('.', ',')}%`).join(', ')}). O imposto do grupo usa a de ${lista[0].nome}; o crédito, a de cada empresa.`);
    const simples = [...new Set(lista.map((x) => x.p.simples))];
    if (simples.length > 1) avisos.push(`O % de crédito do Simples puro é diferente entre as empresas: o crédito de cada compra usa o da empresa que comprou.`);

    const cruz = juntarCruz(lista, nomeGrupo || 'Matriz e filiais');
    const comFat = lista.filter((x) => x.p.faturamento > 0);
    const p = {
      faturamento: comFat.length ? centavos(comFat.reduce((s, x) => s + x.p.faturamento, 0)) : null,
      deducoes: comFat.length ? centavos(comFat.reduce((s, x) => s + (x.p.deducoes || 0), 0)) : null,
      aliquota: lista[0].p.aliquota,
      simples: lista[0].p.simples,
    };
    const cred = E.creditos(cruz, p);
    const conta = p.faturamento != null && p.faturamento > 0 ? E.apurar(cred.total.credito, p) : null;
    const saidas = juntarSaidas(lista);
    return {
      dados: { cruz, parametros: p, arquivos: {}, saidas, avisos, grupo: true, em: Date.now() },
      cred,
      conta,
      avisos,
      incluidas: lista.length,
    };
  }

  return { analisar, juntar, parametrosDe, juntarCruz, juntarSaidas, periodoComum };
});
