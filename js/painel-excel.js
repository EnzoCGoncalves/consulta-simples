/*
 * Aba "Painel" da planilha baixada em Entradas e Faturamento: o mesmo desenho do Painel Tributário do site (js/painel.js),
 * feito com células, para apresentar ou imprimir. De cima para baixo: os cartões da conta, a análise geral do imposto, as
 * compras por tipo de fornecedor ao lado dos maiores fornecedores e de onde vem o faturamento.
 * O que depende da conta é fórmula sobre a aba Resumo (e Saídas por CFOP): mudou lá, o painel se refaz.
 * A folha é uma grade de 24 colunas iguais, e cada peça ocupa quantas precisa (células mescladas). As barras são as "barras
 * de dados" do Excel, dentro da célula.
 * Não usa DOM: funciona no navegador (window.PainelExcel) e no Node. Quem monta a pasta é js/entradas.js.
 */
(function (raiz, fabrica) {
  const node = typeof module === 'object' && module.exports;
  const api = node ? fabrica(require('./nucleo.js'), require('./relatorio.js')) : fabrica(raiz.Nucleo, raiz.Relatorio);
  if (node) module.exports = api;
  else raiz.PainelExcel = api;
})(typeof self !== 'undefined' ? self : this, function (N, R) {
  'use strict';

  const COLUNAS = 24; // da B (1) à Y (24); a A é margem
  const LARGURA = 6.4;
  const TOPO = 10; // fornecedores em "Maiores fornecedores"

  // As cores do Painel do site no modo claro (css/painel.css): `barra` marca, `trilho` é o fundo da barra.
  const VERDE = '0B6B4F';
  const VERDE_TRILHO = 'D8E7E2';
  const VERDE_CLARO = 'E6F4EE';
  const TEXTO = '1F2933';
  const SUAVE = '5B6675';
  const LINHA = 'D9DEE5';
  const FUNDO = 'F4F6F8';
  const TIPO = {
    nao: { barra: '257DE0', trilho: 'DDEAFA' },
    hibrido: { barra: '00B894', trilho: 'D6F4EE' },
    puro: { barra: 'F2A600', trilho: 'FDF0D2' },
    conferir: { barra: 'EE7FAC', trilho: 'FCE8F0' },
    outros: { barra: 'A0A8B3', trilho: 'EBEDF0' },
  };
  const COR = { 'NAO E SIMPLES NACIONAL': 'nao', 'SIMPLES NACIONAL COM IBS E CBS': 'hibrido', 'SIMPLES NACIONAL PURO': 'puro', 'A CONFERIR': 'conferir' };
  const ORDEM = ['nao', 'hibrido', 'puro', 'conferir', 'outros'];
  const NOME_CURTO = {};
  for (const g of R.GRUPOS) NOME_CURTO[N.normalizarCabecalho(g.nome)] = g.aba;

  // Formatos de número: o que é menor que 0,1% não vira "0,0%". Com condição no formato, o Excel põe um "-" sozinho nos
  // negativos; por isso as % do crédito são positivas (a parte do imposto que ele paga) e o "−" vem do formato.
  const REAIS = '"R$ "#,##0.00;"− R$ "#,##0.00';
  const PCT = '[=0]0.0%;[<0.0005]"< 0,1%";0.0%';
  const PCT_MENOS = '[=0]0.0%;[<0.0005]"< 0,1%";"− "0.0%';

  const duas = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const uma = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const livre = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4, useGrouping: false });
  const reais = (v) => `R$ ${duas.format(v)}`;

  /** A folha desenhada: guarda valor e estilo de cada célula, as mesclas, as alturas e as barras. */
  function folha(P, pasta) {
    const celulas = new Map();
    const alturas = new Map();
    const mesclar = [];
    const barras = [];
    const cel = (r, c) => {
      const k = `${r}:${c}`;
      if (!celulas.has(k)) celulas.set(k, { r, c, v: null, estilo: {} });
      return celulas.get(k);
    };
    const ref = (r, c, r2, c2) => `${P.letra(c)}${r}${r2 > r || c2 > c ? `:${P.letra(c2)}${r2}` : ''}`;
    const f = {
      altura(r, pontos) {
        alturas.set(r, pontos);
      },
      /** Pinta um retângulo; com `caixa` (cor), contorna. */
      pintar(r, c, r2, c2, estilo, caixa) {
        for (let i = r; i <= r2; i++) {
          for (let j = c; j <= c2; j++) {
            const x = cel(i, j);
            const b = (x.estilo.borda || []).slice();
            if (caixa) {
              if (j === c) b[0] = caixa;
              if (j === c2) b[1] = caixa;
              if (i === r) b[2] = caixa;
              if (i === r2) b[3] = caixa;
            }
            x.estilo = Object.assign({}, x.estilo, estilo, b.length ? { borda: [0, 1, 2, 3].map((k) => b[k] || '') } : null);
          }
        }
      },
      /** Escreve da coluna c à c2 da linha r (até r2): mescla e aplica o estilo por cima do que já foi pintado. */
      escrever(r, c, c2, v, estilo, r2 = r) {
        f.pintar(r, c, r2, c2, estilo);
        cel(r, c).v = v;
        if (c2 > c || r2 > r) mesclar.push(ref(r, c, r2, c2));
      },
      /** Barra de 0 a 1 da coluna c à c2, com o trilho claro atrás. */
      barra(r, c, c2, v, cores) {
        f.escrever(r, c, c2, v, { fundo: cores.trilho, tam: 9, cor: cores.trilho });
        barras.push({ ref: ref(r, c, r, c2), cor: cores.barra });
      },
      fechar(o) {
        const linhas = new Map();
        for (const x of celulas.values()) {
          if (!linhas.has(x.r)) linhas.set(x.r, []);
          linhas.get(x.r).push(x);
        }
        for (const r of alturas.keys()) if (!linhas.has(r)) linhas.set(r, []);
        const xml = [...linhas.keys()]
          .sort((a, b) => a - b)
          .map((r) =>
            P.linhaXml(
              r,
              linhas
                .get(r)
                .sort((a, b) => a.c - b.c)
                .map((x) => P.celula(pasta, x.c, r, x.v, P.estilo(pasta, x.estilo))),
              alturas.get(r)
            )
          );
        P.adicionarAba(pasta, Object.assign({ linhas: xml, larguras: [2].concat(new Array(COLUNAS).fill(LARGURA)), semGrade: true, mesclar, barras }, o));
      },
    };
    return f;
  }

  /** Quadradinho da cor do tipo + o nome (a cor nunca vem sozinha). */
  const comMarca = (cores, nome, o) => ({ partes: [{ t: '■  ', cor: cores.barra, tam: 11 }, Object.assign({ t: nome, tam: 11 }, o)] });

  /**
   * o: { cruz, cred (de Entradas.creditos), p (faturamento, deducoes, aliquota, simples), conta (de Entradas.apurar, ou null
   * sem faturamento), frase (Entradas.fraseDaCarga), lugar (linhas do Resumo), saidas: { cfops, marcados, tabela, entra,
   * foraDaBase (nomes na aba Saídas por CFOP) } ou null, avisos: [textos] }.
   */
  function aba(P, pasta, o) {
    const { cruz, cred, p, conta, lugar } = o;
    const f = folha(P, pasta);
    const F = COLUNAS;

    // Endereços no Resumo e pedaços de fórmula.
    const D = (r) => `Resumo!$D$${r}`;
    const [fat, ded, aliq, simp, deb, cre, sal, bruta, cobre, carga, compras] = [
      lugar.faturamento, lugar.deducoes, lugar.aliquota, lugar.simples, lugar.debito, lugar.credito, lugar.saldo, lugar.cargaBruta, lugar.cobre, lugar.carga, lugar.total,
    ].map(D);
    const tem = `N(${fat})>0`;
    const temImposto = `N(${deb})>0`;
    const sobra = `N(${sal})<0`;
    const emReais = (x) => `"R$ "&FIXED(${x},2)`;
    const emPct = (x) => `FIXED(${x}*100,1)&"%"`;
    const taxa = (x) => `ROUND(${x}*100,4)&"%"`;
    const aliqTexto = `${livre.format(p.aliquota || 0)}%`;
    const credito = cred.total.credito;
    const temSobra = !!conta && conta.saldo < 0;
    const deducoes = p.deducoes || 0;

    // ---------------------------------------------------------------- título
    const cnpj = cruz.cnpjEmpresa ? N.formatarCnpj(N.tratarCnpj(cruz.cnpjEmpresa).cnpj) || cruz.cnpjEmpresa : '';
    f.altura(1, 32);
    f.escrever(1, 1, F, 'Painel Tributário', { tam: 20, negrito: true, cor: VERDE });
    f.escrever(2, 1, F, [cruz.empresa, cnpj && `CNPJ ${cnpj}`, cruz.periodo && `Período: ${cruz.periodo}`].filter(Boolean).join('  ·  ') || 'CBS e IBS do período', { tam: 10, cor: SUAVE });
    let r = 3;
    for (const a of o.avisos || []) {
      f.altura(r, 16 * Math.ceil((a.length + 9) / 155) + 6);
      f.escrever(r++, 1, F, `Atenção: ${a.charAt(0).toLowerCase()}${a.slice(1)}`, { tam: 10, negrito: true, cor: '9A5B00', fundo: 'FFF4DC', quebra: true, recuo: 1 });
    }
    f.altura(r++, 10);

    // ---------------------------------------------------------------- a conta: faturamento × alíquota − crédito = a pagar
    const cartao = (c, c2, x, final) => {
      const fundo = final ? VERDE : 'FFFFFF';
      f.pintar(r, c, r + 2, c2, { fundo }, final ? VERDE : LINHA);
      f.escrever(r, c, c2, x.rotulo, { tam: 10, negrito: true, cor: final ? 'FFFFFF' : SUAVE, recuo: 1 });
      f.escrever(r + 1, c, c2, x.valor, { tam: final ? 20 : 15, negrito: true, cor: final ? 'FFFFFF' : TEXTO, num: REAIS, h: 'left', recuo: 1 });
      f.escrever(r + 2, c, c2, x.pe, { tam: 9, cor: final ? 'FFFFFF' : SUAVE, quebra: true, v: 'top', recuo: 1 });
    };
    const sinal = (c, v) => f.escrever(r, c, c, v, { tam: 10, negrito: true, cor: SUAVE, h: 'center', quebra: true }, r + 2);
    f.altura(r, 24);
    f.altura(r + 1, 32);
    f.altura(r + 2, 30);
    cartao(1, 5, {
      rotulo: 'Faturamento',
      valor: { f: `IF(${tem},${fat},"—")`, v: conta ? conta.faturamento : '—' },
      pe: {
        f: `IF(${tem},IF(N(${ded})>0,"Menos "&${emReais(ded)}&" de ICMS, IPI e ISS","No período"),"Informe o faturamento na aba Resumo")`,
        v: conta ? (deducoes ? `Menos ${reais(deducoes)} de ICMS, IPI e ISS` : 'No período') : 'Informe o faturamento na aba Resumo',
      },
    });
    sinal(6, { f: `"×"&CHAR(10)&${taxa(aliq)}`, v: `×\n${aliqTexto}` });
    cartao(7, 11, {
      rotulo: 'Imposto (CBS e IBS)',
      valor: { f: `IF(${tem},${deb},"—")`, v: conta ? conta.debito : '—' },
      pe: {
        f: `IF(${tem},${taxa(aliq)}&" de "&${emReais(`MAX(0,${fat}-N(${ded}))`)}&IF(N(${ded})>0," (sem ICMS, IPI e ISS)",""),${taxa(aliq)}&" do faturamento")`,
        v: conta ? `${aliqTexto} de ${reais(conta.baseVendas)}${deducoes ? ' (sem ICMS, IPI e ISS)' : ''}` : `${aliqTexto} do faturamento`,
      },
    });
    sinal(12, '−');
    cartao(13, 17, { rotulo: 'Crédito das compras', valor: { f: cre, v: credito }, pe: { f: `"De "&${emReais(compras)}&" em compras"`, v: `De ${reais(cruz.total)} em compras` } });
    sinal(18, '=');
    cartao(
      19,
      F,
      {
        rotulo: { f: `IF(${sobra},"Crédito que sobra","A pagar")`, v: temSobra ? 'Crédito que sobra' : 'A pagar' },
        valor: { f: `IF(${tem},ABS(${sal}),"—")`, v: conta ? Math.abs(conta.saldo) : '—' },
        pe: {
          f: `IF(${tem},IF(${sobra},"O crédito passou o imposto",${emPct(carga)}&" do faturamento"),"Falta o faturamento")`,
          v: conta ? (temSobra ? 'O crédito passou o imposto' : `${uma.format(conta.carga * 100)}% do faturamento`) : 'Falta o faturamento',
        },
      },
      true
    );
    r += 3;

    /** Título de um bloco, com a frase que o explica embaixo. */
    const bloco = (c, c2, titulo, frase) => {
      f.escrever(r, c, c2, titulo, { tam: 13, negrito: true });
      f.escrever(r + 1, c, c2, frase, { tam: 10, cor: SUAVE });
    };
    const novoBloco = () => {
      f.altura(r++, 16);
      f.altura(r, 22);
      f.altura(r + 1, 18);
    };

    // ---------------------------------------------------------------- análise geral do imposto
    novoBloco();
    bloco(1, F, 'Análise geral do imposto', {
      f:
        `IF(NOT(${tem}),"Informe o faturamento na aba Resumo para ver a análise.",IF(${sobra},` +
        `"O crédito das compras passa o imposto: não há CBS e IBS a pagar."&IF(${temImposto}," Sem o crédito, seriam "&${emReais(`${bruta}*100`)}&" de cada R$ 100 de faturamento.",""),` +
        `"De cada R$ 100 de faturamento, "&${emReais(`${carga}*100`)}&" vão para a CBS e o IBS."&IF(N(${cre})>0," Sem o crédito das compras, seriam "&${emReais(`${bruta}*100`)}&".","")))`,
      v: o.frase || 'Informe o faturamento na aba Resumo para ver a análise.',
    });
    r += 2;
    const numero = (c, c2, x, final) => {
      f.pintar(r, c, r + 2, c2, { fundo: final ? VERDE_CLARO : FUNDO });
      f.escrever(r, c, c2, x.rotulo, { tam: 10, negrito: true, recuo: 1, v: 'bottom' });
      f.escrever(r + 1, c, c2, x.pct, { tam: 20, negrito: true, cor: final ? VERDE : TEXTO, num: PCT, h: 'left', recuo: 1 });
      f.escrever(r + 2, c, c2, x.de, { tam: 9, cor: SUAVE, recuo: 1, v: 'top' });
    };
    f.altura(r, 22);
    f.altura(r + 1, 30);
    f.altura(r + 2, 20);
    numero(1, 7, {
      rotulo: 'Imposto antes do crédito',
      pct: { f: `IF(${tem},${bruta},"—")`, v: conta ? conta.cargaBruta : '—' },
      de: { f: `"do faturamento"&IF(N(${ded})>0," ("&${taxa(aliq)}&" da base sem ICMS, IPI e ISS)","")`, v: `do faturamento${deducoes ? ` (${aliqTexto} da base sem ICMS, IPI e ISS)` : ''}` },
    });
    numero(9, 15, {
      rotulo: { f: `IF(${sobra},"Crédito das compras","Pago com o crédito das compras")`, v: temSobra ? 'Crédito das compras' : 'Pago com o crédito das compras' },
      pct: { f: `IF(${temImposto},${cobre},"—")`, v: conta && conta.debito > 0 ? conta.cobre : '—' },
      de: 'do imposto',
    });
    numero(17, F, {
      rotulo: { f: `IF(${sobra},"Crédito que sobra","Imposto a pagar")`, v: temSobra ? 'Crédito que sobra' : 'Imposto a pagar' },
      pct: { f: `IF(${tem},ABS(${carga}),"—")`, v: conta ? Math.abs(conta.carga) : '—' },
      de: 'do faturamento',
    }, true);
    r += 3;

    // A barra: quanto do imposto o crédito paga e quanto fica a pagar.
    const coberto = conta && conta.debito > 0 ? Math.min(1, conta.cobre) : 0;
    const temDebito = !!conta && conta.debito > 0;
    f.altura(r++, 8);
    f.altura(r, 20);
    f.barra(r++, 1, F, { f: `IF(${temImposto},MIN(1,${cobre}),0)`, v: coberto }, { barra: VERDE, trilho: VERDE_TRILHO });
    f.escrever(r, 1, 12, { f: `IF(${temImposto},${emPct(`MIN(1,${cobre})`)}&" pago com o crédito","")`, v: temDebito ? `${uma.format(coberto * 100)}% pago com o crédito` : '' }, { tam: 9, negrito: true });
    f.escrever(r++, 13, F, { f: `IF(${temImposto},${emPct(`(1-MIN(1,${cobre}))`)}&" a pagar","")`, v: temDebito ? `${uma.format((1 - coberto) * 100)}% a pagar` : '' }, { tam: 9, negrito: true, h: 'right' });
    f.altura(r++, 8);

    // A tabela: cada parte em % do imposto e do faturamento.
    const linhaAnalise = (rotulo, x, estilo, menos) => {
      f.altura(r, 20);
      const e = Object.assign({ tam: 11, borda: ['', '', '', LINHA] }, estilo);
      const valor = `$${P.letra(12)}$${r}`;
      const sobre = (total, quando, v) => ({ f: `IF(${quando},IF(ISNUMBER(${valor}),ABS(${valor})/${total},""),"")`, v: x.v === '' || !v ? '' : Math.abs(x.v) / v });
      f.escrever(r, 1, 11, rotulo, Object.assign({}, e, { recuo: e.recuo || 1 }));
      f.escrever(r, 12, 16, x, Object.assign({}, e, { num: REAIS, h: 'right', recuo: 0 }));
      f.escrever(r, 17, 20, sobre(deb, temImposto, conta && conta.debito), Object.assign({}, e, { num: menos ? PCT_MENOS : PCT, h: 'right', recuo: 0 }));
      f.escrever(r, 21, F, sobre(fat, tem, conta && conta.faturamento), Object.assign({}, e, { num: menos ? PCT_MENOS : PCT, h: 'right', recuo: 1 }));
      r++;
    };
    f.altura(r, 20);
    [[1, 11, 'Análise', 'left', 1], [12, 16, 'Valor', 'right', 0], [17, 20, '% do imposto', 'right', 0], [21, F, '% do faturamento', 'right', 1]].forEach(([c, c2, t, h, recuo]) =>
      f.escrever(r, c, c2, t, { tam: 10, negrito: true, fundo: FUNDO, h, recuo, borda: ['', '', LINHA, LINHA] })
    );
    r++;
    // Os tipos de fornecedor na ordem do Painel do site, cada um com a linha dele no Resumo.
    const grupos = cred.grupos
      .map((g, i) => {
        const chave = g.semCnpj ? '' : N.normalizarCabecalho(g.classe);
        const cor = (!g.semCnpj && COR[chave]) || 'outros';
        return { g, cor, cores: TIPO[cor], curto: NOME_CURTO[chave] || (g.semCnpj ? 'Sem CNPJ' : g.classe), linha: lugar.ini + i };
      })
      .sort((a, b) => ORDEM.indexOf(a.cor) - ORDEM.indexOf(b.cor) || b.g.compras - a.g.compras);
    linhaAnalise('Imposto sobre o faturamento', { f: `IF(${tem},${deb},"")`, v: conta ? conta.debito : '' }, { negrito: true });
    linhaAnalise('(−) Crédito das compras', { f: `-${cre}`, v: -credito }, { negrito: true }, true);
    for (const x of grupos.filter((y) => y.g.regra !== 'nenhum')) {
      linhaAnalise(comMarca(x.cores, x.curto, { cor: SUAVE, tam: 10 }), { f: `-Resumo!$F$${x.linha}`, v: -x.g.credito }, { tam: 10, cor: SUAVE, recuo: 3 }, true);
    }
    linhaAnalise({ f: `IF(${sobra},"(=) Crédito que sobra","(=) A pagar")`, v: temSobra ? '(=) Crédito que sobra' : '(=) A pagar' }, { f: `IF(${tem},ABS(${sal}),"")`, v: conta ? Math.abs(conta.saldo) : '' }, { negrito: true, fundo: VERDE_CLARO });

    // ---------------------------------------------------------------- tipos de fornecedor (à esquerda) e maiores (à direita)
    const itens = grupos.flatMap((x) => x.g.itens.map((i) => ({ nome: i.linha.nome, valor: i.linha.valorContabil, tipo: x }))).sort((a, b) => b.valor - a.valor);
    const maiores = itens.filter((x) => x.valor > 0).slice(0, TOPO);
    const parteDosMaiores = cruz.total > 0 ? maiores.reduce((s, x) => s + x.valor, 0) / cruz.total : 0;
    novoBloco();
    bloco(1, 11, 'Compras por tipo de fornecedor', 'Quanto a empresa comprou de cada tipo e o crédito que ele dá.');
    bloco(
      13,
      F,
      'Maiores fornecedores',
      !maiores.length ? 'Nenhuma compra no período.' : maiores.length === 1 ? 'O único fornecedor com compras no período.' : `Os ${maiores.length} que mais venderam para a empresa (${uma.format(parteDosMaiores * 100)}% das compras).`
    );
    r += 2;
    const inicio = r;
    const regra = (g) => {
      if (g.regra === 'integral') return ['"Dá crédito integral"', 'Dá crédito integral'];
      if (g.regra !== 'simples') return ['"Não dá crédito"', 'Não dá crédito'];
      return [`IF(N(${simp})>0,"Dá crédito de "&${taxa(simp)}&" (o que vai no DAS)","Crédito só do DAS (0% informado)")`, p.simples ? `Dá crédito de ${livre.format(p.simples)}% (o que vai no DAS)` : 'Crédito só do DAS (0% informado)'];
    };
    let esq = inicio;
    for (const x of grupos) {
      const L = x.linha;
      const n = x.g.fornecedores;
      const [regraF, regraV] = regra(x.g);
      f.escrever(esq, 1, 4, comMarca(x.cores, x.curto, { negrito: true }), {});
      f.barra(esq, 5, 7, { f: `Resumo!$E$${L}`, v: cruz.total ? x.g.compras / cruz.total : 0 }, x.cores);
      f.escrever(esq, 8, 8, { f: `Resumo!$E$${L}`, v: cruz.total ? x.g.compras / cruz.total : 0 }, { tam: 10, num: PCT, h: 'right', cor: SUAVE, negrito: true });
      f.escrever(esq, 9, 11, { f: `Resumo!$D$${L}`, v: x.g.compras }, { negrito: true, num: REAIS, h: 'right' });
      f.escrever(
        esq + 1,
        1,
        11,
        { f: `TEXT(Resumo!$C$${L},"0")&" ${n === 1 ? 'fornecedor' : 'fornecedores'}  ·  Crédito "&${emReais(`Resumo!$F$${L}`)}&"  ·  "&${regraF}`, v: `${n} ${n === 1 ? 'fornecedor' : 'fornecedores'}  ·  Crédito ${reais(x.g.credito)}  ·  ${regraV}` },
        { tam: 9, cor: SUAVE, v: 'top', borda: ['', '', '', LINHA] }
      );
      esq += 2;
    }
    let dir = inicio;
    const presentes = grupos.filter((x) => maiores.some((m) => m.tipo === x));
    if (presentes.length > 1) {
      f.escrever(dir++, 13, F, { partes: presentes.flatMap((x, i) => [{ t: `${i ? '      ' : ''}■ `, cor: x.cores.barra, tam: 10 }, { t: x.curto, cor: SUAVE, tam: 9 }]) }, {});
    }
    const primeira = dir;
    for (const m of maiores) {
      f.escrever(dir, 13, 18, m.nome.length > 40 ? `${m.nome.slice(0, 38).trim()}…` : m.nome, { tam: 10 });
      f.barra(dir, 19, 21, { f: `$${P.letra(22)}$${dir}/$${P.letra(22)}$${primeira}`, v: m.valor / maiores[0].valor }, { barra: m.tipo.cores.barra, trilho: 'FFFFFF' });
      f.escrever(dir, 22, F, m.valor, { tam: 10, negrito: true, num: REAIS, h: 'right' });
      dir++;
    }
    r = Math.max(esq, dir);
    for (let i = inicio; i < r; i++) f.altura(i, 19);

    // ---------------------------------------------------------------- de onde vem o faturamento (Acompanhamento de Saídas)
    if (o.saidas && o.saidas.cfops.length) {
      const s = o.saidas;
      const lista = s.cfops.slice().sort((a, b) => Math.abs(b.valorContabil) - Math.abs(a.valorContabil));
      const entram = lista.filter((x) => s.marcados.has(x.cfop));
      const n = lista.length;
      const somar = (m) => entram.reduce((t, x) => t + x[m], 0);
      const dosSim = (col) => `SUMIFS(${s.tabela}[${col}],${s.tabela}[${s.entra}],"Sim")`;
      const quantos = `COUNTIFS(${s.tabela}[${s.entra}],"Sim")`;
      novoBloco();
      bloco(1, F, 'De onde vem o faturamento', {
        f: `"Do Acompanhamento de Saídas: "&${quantos}&" de ${n} ${n === 1 ? 'CFOP' : 'CFOPs'} no faturamento ("&${emReais(dosSim('Valor contábil'))}&"), com "&${emReais(dosSim(s.foraDaBase))}&" de ICMS, IPI e ISS que saem da base."`,
        v: `Do Acompanhamento de Saídas: ${entram.length} de ${n} ${n === 1 ? 'CFOP' : 'CFOPs'} no faturamento (${reais(somar('valorContabil'))}), com ${reais(somar('foraDaBase'))} de ICMS, IPI e ISS que saem da base.`,
      });
      r += 2;
      const primeiro = r;
      const maior = Math.abs(lista[0].valorContabil);
      for (const x of lista) {
        const entra = s.marcados.has(x.cfop);
        const doCfop = `${s.tabela}[CFOP],"${x.cfop}"`;
        const valor = (linha) => `$${P.letra(18)}$${linha}`;
        f.altura(r, 19);
        f.escrever(r, 1, 11, `${x.cfop}  ·  ${x.nome}`, { tam: 10 });
        f.barra(r, 12, 17, { f: `IF(${valor(primeiro)}=0,0,ABS(${valor(r)}/${valor(primeiro)}))`, v: maior ? Math.abs(x.valorContabil) / maior : 0 }, { barra: VERDE, trilho: 'FFFFFF' });
        f.escrever(r, 18, 20, { f: `SUMIFS(${s.tabela}[Valor contábil],${doCfop})`, v: x.valorContabil }, { tam: 10, negrito: true, num: REAIS, h: 'right' });
        f.escrever(r, 21, F, { f: `IF(COUNTIFS(${doCfop},${s.tabela}[${s.entra}],"Sim")>0,"Entra no faturamento","Fica fora")`, v: entra ? 'Entra no faturamento' : 'Fica fora' }, { tam: 9, cor: SUAVE, h: 'right' });
        r++;
      }
    }

    f.altura(r++, 14);
    f.altura(r, 28);
    f.escrever(
      r,
      1,
      F,
      'Estimativa com as regras de 2027 (CBS de 10,4% e IBS de 0,1%). Os números vêm da aba Resumo: se mudar lá o faturamento, a alíquota ou o crédito do Simples puro, este painel se refaz sozinho.',
      { tam: 9, cor: SUAVE, quebra: true, v: 'top' }
    );
    f.fechar({ nome: 'Painel', cor: VERDE, retrato: true });
  }

  return { aba };
});
