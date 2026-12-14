/*
 * Painel Tributário: os números de Entradas e Faturamento em gráficos, para interpretar e apresentar em tela cheia.
 * Não lê arquivo nenhum: recebe da aba Entradas e Faturamento (AbaDoSite, chave 'painel-tributario') o cruzamento
 * das compras com os fornecedores e o que foi digitado (faturamento, deduções, alíquota, % do Simples), e se refaz a
 * cada mudança feita lá. A conta é a mesma da tabela dinâmica e da planilha (Entradas.creditos e Entradas.apurar).
 */
(function () {
  'use strict';

  const E = window.Entradas;
  const N = window.Nucleo;
  const R = window.Relatorio;
  const CHAVE = 'painel-tributario';
  const TOPO = 12; // fornecedores no gráfico de barras
  const AREA_MINIMA = 700; // px²: no mapa, fornecedor menor que isso entra em "Mais N"

  const $ = (id) => document.getElementById(id);
  const el = {
    sobre: $('sobre'),
    telaCheia: $('telaCheia'),
    vazio: $('vazio'),
    conteudo: $('conteudoPainel'),
    heroi: $('heroi'),
    heroiRotulo: $('heroiRotulo'),
    heroiValor: $('heroiValor'),
    heroiSub: $('heroiSub'),
    kpis: $('kpis'),
    cascata: $('cascata'),
    por100: $('por100'),
    subPor100: $('subPor100'),
    cartaoMeses: $('cartaoMeses'),
    subMeses: $('subMeses'),
    avisoMeses: $('avisoMeses'),
    meses: $('meses'),
    composicao: $('composicao'),
    filtros: $('filtros'),
    chips: $('chips'),
    busca: $('busca'),
    top: $('top'),
    subTop: $('subTop'),
    mapa: $('mapa'),
    subMapa: $('subMapa'),
    subTabela: $('subTabela'),
    cabTabela: $('cabTabela'),
    corpoTabela: $('corpoTabela'),
    dica: $('dica'),
    ficha: $('ficha'),
    fichaGrupo: $('fichaGrupo'),
    fichaNome: $('fichaNome'),
    fichaCnpj: $('fichaCnpj'),
    fichaCorpo: $('fichaCorpo'),
    fecharFicha: $('fecharFicha'),
  };

  const estado = {
    dados: null,
    modelo: null,
    filtro: 'todos', // classe do grupo escolhido
    busca: '',
    medida: 'compras',
    ordem: { coluna: 'compras', desc: true },
    tabelas: {}, // gráficos mostrados como tabela
    pendente: false,
  };

  const menosMovimento = window.matchMedia('(prefers-reduced-motion: reduce)');

  // ------------------------------------------------------------ números

  const numero = (v, casas) => v.toLocaleString('pt-BR', { minimumFractionDigits: casas || 0, maximumFractionDigits: casas || 0 });
  const decimal = (v) => v.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
  const dinheiro = (v) => E.dinheiro(v);
  const porcento = (v) => (v > 0 && v < 0.0005 ? '< 0,1%' : `${numero(v * 100, 1)}%`);
  const parte = (v, total) => (total > 0 ? v / total : 0);
  const centavos = (v) => Math.round(v * 100) / 100;

  /** R$ 318,9 mil, R$ 3,65 mi: para números grandes em pouco espaço (o valor exato fica na dica e nas tabelas). */
  function compacto(v) {
    const a = Math.abs(v);
    const sinal = v < 0 ? '−' : '';
    let t;
    if (a >= 1e9) t = `${numero(a / 1e9, a >= 1e10 ? 1 : 2)} bi`;
    else if (a >= 1e6) t = `${numero(a / 1e6, a >= 1e8 ? 0 : a >= 1e7 ? 1 : 2)} mi`;
    else if (a >= 1e3) t = `${numero(a / 1e3, a >= 1e5 ? 0 : 1)} mil`;
    else t = numero(a, 0);
    return `${sinal}R$ ${t.replace(/,0+ /, ' ')}`; // R$ 60 mil, não R$ 60,0 mil
  }

  /** Crédito a cada R$ 100 de compra: R$ 8,74. */
  const por100 = (credito, compras) => (compras > 0 ? (credito / compras) * 100 : 0);
  const reais100 = (v) => `R$ ${numero(v, 2)}`;

  /** Passo redondo para o eixo (1, 2, 2,5 ou 5 vezes uma potência de 10). */
  function passoRedondo(amplitude, partes) {
    const bruto = amplitude / partes || 1;
    const ordem = 10 ** Math.floor(Math.log10(bruto));
    const f = bruto / ordem;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * ordem;
  }

  // ------------------------------------------------------------ elementos

  function criar(tag, props, filhos) {
    const n = document.createElement(tag);
    for (const k in props || {}) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'style') for (const s in v) n.style.setProperty(s, v[s]);
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const f of [].concat(filhos == null ? [] : filhos)) if (f != null && f !== false) n.append(f);
    return n;
  }

  function svg(tag, props, filhos) {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k in props || {}) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const f of [].concat(filhos == null ? [] : filhos)) if (f != null && f !== false) n.append(f);
    return n;
  }

  const amostra = (g) => criar('span', { class: `amostra c-${g.cor}`, 'aria-hidden': 'true' });

  /** Liga a animação de entrada no que for desenhado dentro de `no` (some depois, para não repetir ao redesenhar). */
  function animarEm(no) {
    if (menosMovimento.matches) return;
    no.classList.remove('animar');
    void no.offsetWidth;
    no.classList.add('animar');
    clearTimeout(no._fimAnimacao);
    no._fimAnimacao = setTimeout(() => no.classList.remove('animar'), 2600);
  }

  // ------------------------------------------------------------ grupos e modelo

  const COR = {
    'NAO E SIMPLES NACIONAL': 'nao',
    'SIMPLES NACIONAL COM IBS E CBS': 'hibrido',
    'SIMPLES NACIONAL PURO': 'puro',
    'A CONFERIR': 'conferir',
  };
  const ORDEM_COR = ['nao', 'hibrido', 'puro', 'conferir', 'outros'];
  const DO_RELATORIO = {};
  for (const g of (R && R.GRUPOS) || []) DO_RELATORIO[N.normalizarCabecalho(g.nome)] = g;

  function sobreGrupo(g, chave, cruz) {
    if (DO_RELATORIO[chave]) return DO_RELATORIO[chave].significado;
    if (g.semCnpj) return 'Nome do Acompanhamento de Entradas que não está no relatório de fornecedores: pessoa física (CPF) ou CNPJ que não foi consultado.';
    if (!cruz.tituloClasse) return 'A planilha de fornecedores não tem a coluna Classificação, então não dá para saber o crédito.';
    return 'Classificação que veio na planilha de fornecedores.';
  }

  function textoRegra(g, p) {
    if (g.regra === 'integral') return `Crédito integral: ${decimal(p.aliquota)}% da base`;
    if (g.regra === 'simples') return p.simples ? `Crédito de ${decimal(p.simples)}% da compra (o que vai no DAS)` : 'Crédito só do que vai no DAS (0% informado)';
    return 'Sem crédito na conta';
  }

  function montar(d) {
    const p = Object.assign({ faturamento: null, deducoes: null, aliquota: E.ALIQUOTA_2027, simples: 0 }, d.parametros);
    const cred = E.creditos(d.cruz, p);
    const conta = p.faturamento != null && p.faturamento > 0 ? E.apurar(cred.total.credito, p) : null;
    const grupos = cred.grupos
      .map((g) => {
        const chave = g.semCnpj ? '' : N.normalizarCabecalho(g.classe);
        const info = DO_RELATORIO[chave];
        return Object.assign({}, g, {
          cor: (!g.semCnpj && COR[chave]) || 'outros',
          curto: info ? info.aba : g.semCnpj ? 'Sem CNPJ' : g.classe,
          sobre: sobreGrupo(g, chave, d.cruz),
          potencial: centavos((g.base * (p.aliquota || 0)) / 100),
        });
      })
      .sort((a, b) => ORDEM_COR.indexOf(a.cor) - ORDEM_COR.indexOf(b.cor));
    const itens = [];
    for (const g of grupos) {
      for (const x of g.itens) itens.push({ linha: x.linha, nome: x.linha.nome, compras: x.linha.valorContabil, base: x.base, credito: x.credito, grupo: g });
    }
    const ranking = itens.slice().sort((a, b) => b.compras - a.compras);
    ranking.forEach((x, i) => (x.posicao = i + 1));
    return { p, conta, grupos, itens, total: cred.total, cruz: d.cruz, arquivos: d.arquivos || {}, fat: d.faturamento || null };
  }

  const grupoDoFiltro = () => (estado.modelo && estado.modelo.grupos.find((g) => g.classe === estado.filtro)) || null;

  // ------------------------------------------------------------ dica (tooltip)

  const dicas = new WeakMap();
  let dicaDe = null;

  /** conteudo: { nome, valor, linhas: [[rótulo, valor, grupo?]] } — tudo como texto. */
  function comDica(no, conteudo) {
    dicas.set(no, conteudo);
    return no;
  }

  function donoDaDica(alvo) {
    for (let n = alvo; n && n !== document; n = n.parentNode) if (dicas.has(n)) return n;
    return null;
  }

  function mostrarDica(no, x, y) {
    if (dicaDe !== no) {
      const c = dicas.get(no);
      const conteudo = typeof c === 'function' ? c() : c;
      if (!conteudo) return esconderDica();
      const partes = [];
      if (conteudo.nome) partes.push(criar('span', { class: 'dica-nome', text: conteudo.nome }));
      if (conteudo.valor) partes.push(criar('span', { class: 'dica-valor', text: conteudo.valor }));
      for (const [rotulo, valor, g] of conteudo.linhas || []) {
        partes.push(criar('div', { class: 'dica-linha' }, [criar('span', null, [g ? criar('span', { class: `dica-chave c-${g.cor}` }) : null, rotulo]), criar('span', { text: valor })]));
      }
      el.dica.replaceChildren(...partes);
      dicaDe = no;
    }
    el.dica.hidden = false;
    const larg = el.dica.offsetWidth;
    const alt = el.dica.offsetHeight;
    let left = x + 14;
    let top = y + 16;
    if (left + larg > window.innerWidth - 8) left = Math.max(8, x - larg - 14);
    if (top + alt > window.innerHeight - 8) top = Math.max(8, y - alt - 12);
    el.dica.style.left = `${left}px`;
    el.dica.style.top = `${top}px`;
  }

  function esconderDica() {
    el.dica.hidden = true;
    dicaDe = null;
  }

  document.addEventListener('pointermove', (ev) => {
    if (ev.pointerType === 'touch') return;
    const no = donoDaDica(ev.target);
    if (no) mostrarDica(no, ev.clientX, ev.clientY);
    else if (dicaDe) esconderDica();
  });
  document.documentElement.addEventListener('mouseleave', esconderDica);
  document.addEventListener('focusin', (ev) => {
    const no = donoDaDica(ev.target);
    if (!no || !ev.target.matches(':focus-visible')) return esconderDica();
    const r = no.getBoundingClientRect();
    mostrarDica(no, r.left + Math.min(r.width / 2, 120), r.bottom - 8);
  });
  document.addEventListener('focusout', () => esconderDica());
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !el.dica.hidden) esconderDica();
  });
  window.addEventListener('scroll', esconderDica, { passive: true });

  function dicaDoFornecedor(x) {
    const m = estado.modelo;
    return {
      nome: x.nome,
      valor: estado.medida === 'credito' ? `${dinheiro(x.credito)} de crédito` : `${dinheiro(x.compras)} em compras`,
      linhas: [
        [x.grupo.curto, '', x.grupo],
        estado.medida === 'credito' ? ['Compras', dinheiro(x.compras)] : ['Crédito de CBS e IBS', dinheiro(x.credito)],
        ['Parte das compras', porcento(parte(x.compras, m.total.compras))],
        ['Crédito a cada R$ 100', reais100(por100(x.credito, x.compras))],
      ],
    };
  }

  // ------------------------------------------------------------ desenho geral

  function desenhar(animar) {
    esconderDica();
    const d = estado.dados;
    el.vazio.hidden = !!d;
    el.conteudo.hidden = !d;
    if (!d) {
      estado.modelo = null;
      el.sobre.textContent = 'Compras, crédito de CBS e IBS e imposto a pagar, com os dados de Entradas e Faturamento.';
      return;
    }
    estado.modelo = montar(d);
    if (!grupoDoFiltro()) estado.filtro = 'todos';
    mostrarSobre();
    mostrarKpis(animar);
    mostrarCascata();
    mostrarPor100();
    mostrarMeses();
    mostrarComposicao();
    mostrarChips();
    mostrarFornecedores();
    if (animar) animarEm(el.conteudo);
  }

  function mostrarSobre() {
    const c = estado.modelo.cruz;
    const cnpj = c.cnpjEmpresa ? N.tratarCnpj(c.cnpjEmpresa) : null;
    el.sobre.textContent = [
      c.empresa,
      cnpj && cnpj.cnpj ? `CNPJ ${N.formatarCnpj(cnpj.cnpj)}` : '',
      c.periodo ? `Período: ${c.periodo}` : '',
    ]
      .filter(Boolean)
      .join(' · ') || 'Compras, crédito de CBS e IBS e imposto a pagar.';
  }

  // ------------------------------------------------------------ números do topo

  function contar(no, valor, animar) {
    cancelAnimationFrame(no._quadro);
    if (!animar || menosMovimento.matches) {
      no.textContent = dinheiro(valor);
      return;
    }
    const inicio = performance.now();
    const duracao = 1200;
    const passo = (agora) => {
      const f = Math.min(1, (agora - inicio) / duracao);
      no.textContent = dinheiro(f < 1 ? valor * (1 - Math.pow(1 - f, 3)) : valor);
      if (f < 1) no._quadro = requestAnimationFrame(passo);
    };
    no._quadro = requestAnimationFrame(passo);
  }

  function mostrarKpis(animar) {
    const m = estado.modelo;
    const t = m.total;
    const c = m.conta;
    el.heroi.classList.toggle('sobra', !!c && c.saldo < 0);
    const antigo = el.heroi.querySelector('.kpi-cobertura');
    if (antigo) antigo.remove();
    if (c && c.saldo >= 0) {
      el.heroiRotulo.textContent = 'CBS e IBS a pagar no período';
      contar(el.heroiValor, c.saldo, animar);
      el.heroiSub.textContent = `${porcento(c.carga)} do faturamento de ${dinheiro(c.faturamento)}`;
      const cobre = parte(c.credito, c.debito);
      el.heroi.append(
        criar('div', { class: 'kpi-cobertura' }, [
          criar('p', { class: 'kpi-sub', text: `O crédito das compras cobre ${porcento(cobre)} do imposto sobre o faturamento` }),
          criar('div', { class: 'kpi-medidor', 'aria-hidden': 'true' }, criar('span', { class: 'anima-x', style: { '--f': Math.min(1, cobre), '--atraso': '.3s' } })),
        ])
      );
    } else if (c) {
      el.heroiRotulo.textContent = 'Crédito que sobra no período';
      contar(el.heroiValor, -c.saldo, animar);
      el.heroiSub.textContent = `O crédito das compras passa o imposto de ${dinheiro(c.debito)} sobre o faturamento.`;
    } else {
      el.heroiRotulo.textContent = 'Crédito de CBS e IBS das compras';
      contar(el.heroiValor, t.credito, animar);
      el.heroiSub.replaceChildren('Informe o faturamento em ', criar('a', { href: 'movimentacao.html', text: 'Entradas e Faturamento' }), ' para ver o imposto a pagar.');
    }

    const integral = m.grupos.filter((g) => g.regra === 'integral').reduce((s, g) => s + g.compras, 0);
    const deFora = m.grupos.filter((g) => g.regra !== 'integral' && g.potencial - g.credito > 0.004);
    const valorFora = deFora.reduce((s, g) => s + (g.potencial - g.credito), 0);
    const nomes = deFora.map((g) => g.curto);
    const lista = nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}` : nomes[0];
    const tiles = [
      { rotulo: 'Compras no período', valor: compacto(t.compras), exato: dinheiro(t.compras), sub: `${numero(t.fornecedores)} fornecedores` },
      c
        ? { rotulo: 'Crédito das compras', valor: compacto(t.credito), exato: dinheiro(t.credito), sub: `${reais100(por100(t.credito, t.compras))} a cada R$ 100 comprados` }
        : { rotulo: 'Base da CBS e do IBS', valor: compacto(t.base), exato: dinheiro(t.base), sub: 'As compras sem ICMS, IPI e ISS' },
      { rotulo: 'Compras com crédito integral', valor: porcento(parte(integral, t.compras)), exato: dinheiro(integral), sub: `${compacto(integral)} de ${compacto(t.compras)}` },
      {
        rotulo: 'Crédito que fica de fora',
        valor: compacto(valorFora),
        exato: dinheiro(valorFora),
        sub: deFora.length ? `O que as compras de ${lista} dariam com crédito integral` : 'Todas as compras dão crédito integral',
      },
    ];
    el.kpis.replaceChildren(
      ...tiles.map((k, i) =>
        criar('article', { class: 'kpi anima-surgir', style: { '--atraso': `${0.08 * (i + 1)}s` } }, [
          criar('h2', { class: 'kpi-rotulo', text: k.rotulo }),
          criar('p', { class: 'kpi-valor', title: k.exato, text: k.valor }),
          criar('p', { class: 'kpi-sub', text: k.sub }),
        ])
      )
    );
  }

  // ------------------------------------------------------------ tabela no lugar do gráfico

  function tabelaSimples(titulo, cabecalho, linhas, rodape) {
    const th = (t, i) => criar('th', { scope: 'col', class: i ? 'valor' : null, text: t });
    return criar('div', { class: 'tabela-rolagem tabela-grafico', tabindex: '0', role: 'region', 'aria-label': titulo }, [
      criar('table', null, [
        criar('thead', null, criar('tr', null, cabecalho.map(th))),
        criar('tbody', null, linhas.map((l) => criar('tr', null, l.map((v, i) => (i ? criar('td', { class: 'valor', text: v }) : criar('th', { scope: 'row', text: v })))))),
        rodape ? criar('tfoot', null, criar('tr', null, rodape.map((v, i) => (i ? criar('td', { class: 'valor', text: v }) : criar('th', { scope: 'row', text: v }))))) : null,
      ]),
    ]);
  }

  function aviso(texto, comLink) {
    return criar('div', { class: 'grafico-aviso' }, [
      criar('p', { text: texto }),
      comLink ? criar('a', { class: 'botao pequeno', href: 'movimentacao.html', text: 'Ir para Entradas e Faturamento' }) : null,
    ]);
  }

  // ------------------------------------------------------------ cascata: do faturamento ao imposto a pagar

  function passosDaCascata() {
    const m = estado.modelo;
    const c = m.conta;
    const passos = [
      {
        nome: 'Imposto sobre o faturamento',
        valor: c.debito,
        de: 0,
        ate: c.debito,
        cor: 'debito',
        linhas: [
          ['Faturamento', dinheiro(c.faturamento)],
          c.deducoes ? ['Deduções (ICMS e IPI)', `−${dinheiro(c.deducoes)}`] : null,
          ['Alíquota', `${decimal(m.p.aliquota)}%`],
        ].filter(Boolean),
      },
    ];
    let corrente = c.debito;
    for (const g of m.grupos) {
      if (!(g.credito > 0)) continue;
      passos.push({
        nome: `Crédito ${g.curto}`,
        valor: -g.credito,
        de: corrente,
        ate: centavos(corrente - g.credito),
        cor: g.cor,
        grupo: g,
        linhas: [
          [g.curto, '', g],
          ['Compras', dinheiro(g.compras)],
          ['Base da CBS e do IBS', dinheiro(g.base)],
          ['Fornecedores', numero(g.fornecedores)],
        ],
      });
      corrente = centavos(corrente - g.credito);
    }
    passos.push({
      nome: c.saldo >= 0 ? 'A pagar' : 'Crédito que sobra',
      valor: c.saldo,
      de: 0,
      ate: c.saldo,
      cor: 'saldo',
      linhas: [['Parte do faturamento', porcento(Math.abs(c.carga))]],
    });
    return passos;
  }

  /** Coluna com a ponta arredondada (4px) do lado do valor e reta do lado de onde ela sai. */
  function caminhoColuna(x, yCima, yBaixo, largura, pontaEmCima) {
    const h = Math.max(yBaixo - yCima, 2);
    if (pontaEmCima) yCima = yBaixo - h;
    const r = Math.min(4, h, largura / 2);
    const xd = x + largura;
    const yb = yCima + h;
    if (pontaEmCima) return `M${x},${yb}V${yCima + r}Q${x},${yCima} ${x + r},${yCima}H${xd - r}Q${xd},${yCima} ${xd},${yCima + r}V${yb}Z`;
    return `M${x},${yCima}H${xd}V${yb - r}Q${xd},${yb} ${xd - r},${yb}H${x + r}Q${x},${yb} ${x},${yb - r}Z`;
  }

  /** Quebra o nome em até `maxLinhas` linhas de ~max letras (a última leva o que sobrar). */
  function quebrar(texto, max, maxLinhas) {
    const linhas = [''];
    for (const p of texto.split(' ')) {
      const atual = linhas[linhas.length - 1];
      if (!atual) linhas[linhas.length - 1] = p;
      else if ((atual + ' ' + p).length <= max || linhas.length === maxLinhas) linhas[linhas.length - 1] = `${atual} ${p}`;
      else linhas.push(p);
    }
    return linhas;
  }

  function mostrarCascata() {
    const area = el.cascata;
    const m = estado.modelo;
    if (!m.conta) {
      area.replaceChildren(aviso('Informe o faturamento em Entradas e Faturamento para ver a conta do imposto: o imposto sobre o faturamento, o crédito de cada grupo de fornecedores e o que sobra para pagar.', true));
      return;
    }
    const passos = passosDaCascata();
    if (estado.tabelas.cascata) {
      area.replaceChildren(
        tabelaSimples(
          'Do faturamento ao imposto a pagar',
          ['Passo', 'Valor', 'Depois do passo'],
          passos.map((p) => [p.nome, p.valor < 0 ? `−${dinheiro(-p.valor)}` : dinheiro(p.valor), dinheiro(p.ate)])
        )
      );
      return;
    }

    const W = Math.max(280, Math.round(area.clientWidth));
    // Tela estreita (celular): letra menor, valor sem "R$" (o eixo já diz) e nome em até 3 linhas.
    const estreito = W < 520;
    const H = estreito ? 300 : 320;
    const mg = { l: estreito ? 56 : 74, r: 6, t: 28, b: estreito ? 64 : 52 };
    const iw = W - mg.l - mg.r;
    const ih = H - mg.t - mg.b;
    const valores = passos.flatMap((p) => [p.de, p.ate]);
    const minimo = Math.min(0, ...valores);
    const maximo = Math.max(0, ...valores);
    const passo = passoRedondo(maximo - minimo, 4);
    const y0 = Math.floor(minimo / passo) * passo;
    const y1 = Math.max(passo, Math.ceil(maximo / passo) * passo);
    const y = (v) => mg.t + ih - ((v - y0) / (y1 - y0)) * ih;
    const banda = iw / passos.length;
    const larg = Math.min(24, banda * 0.5);

    const grade = [];
    for (let v = y0; v <= y1 + passo / 2; v += passo) {
      grade.push(svg('line', { class: 'linha-grade', x1: mg.l, x2: W - mg.r, y1: y(v), y2: y(v) }));
      grade.push(svg('text', { class: 'eixo-texto', x: mg.l - 10, y: y(v) + 4, 'text-anchor': 'end', text: compacto(v) }));
    }

    const marcas = passos.map((p, i) => {
      const cx = mg.l + banda * i + banda / 2;
      const x = cx - larg / 2;
      const alto = Math.max(p.de, p.ate);
      const baixo = Math.min(p.de, p.ate);
      const total = p.de === 0; // sai do zero: imposto e saldo
      const pontaEmCima = total ? p.ate >= 0 : false;
      const desce = !total || p.ate < 0;
      const rotuloY = total && p.ate < 0 ? y(baixo) + 18 : y(alto) - 9;
      const linhasNome = quebrar(p.nome, Math.max(7, Math.floor(banda / (estreito ? 6 : 7.2))), estreito ? 3 : 2);
      const nome = svg(
        'text',
        { class: 'passo-texto', x: cx, y: H - mg.b + 18, 'text-anchor': 'middle' },
        linhasNome.map((t, j) => svg('tspan', { x: cx, dy: j ? (estreito ? 13 : 15) : 0, text: t }))
      );
      const clicavel = !!p.grupo;
      const valorTexto = p.valor < 0 ? `−${dinheiro(-p.valor)}` : dinheiro(p.valor);
      const g = svg(
        'g',
        {
          class: `passo c-${p.cor}${clicavel ? ' esmaecer' : ''}`,
          tabindex: '0',
          role: clicavel ? 'button' : 'img',
          'aria-label': `${p.nome}: ${valorTexto}${clicavel ? '. Ver os fornecedores do grupo' : ''}`,
          'data-classe': p.grupo ? p.grupo.classe : null,
          style: `--atraso:${(0.15 + i * 0.22).toFixed(2)}s`,
        },
        [
          svg('rect', { class: 'passo-alvo', x: mg.l + banda * i + 2, y: mg.t - 20, width: banda - 4, height: ih + 20, rx: 8 }),
          svg('path', { class: `coluna anima-y${desce && !pontaEmCima ? ' desce' : ''}`, d: caminhoColuna(x, y(alto), y(baixo), larg, pontaEmCima) }),
          svg('text', { class: 'rotulo-valor anima-surgir', x: cx, y: rotuloY, 'text-anchor': 'middle', text: estreito ? compacto(p.valor).replace('R$ ', '') : compacto(p.valor) }),
          nome,
        ]
      );
      comDica(g, { nome: p.nome, valor: valorTexto, linhas: p.linhas.concat([['Depois do passo', dinheiro(p.ate)]]) });
      if (clicavel) {
        const ir = () => escolherGrupo(p.grupo.classe, true);
        g.addEventListener('click', ir);
        g.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            ir();
          }
        });
      }
      return g;
    });

    // Ligações: do fim de um passo até o começo do seguinte.
    const ligacoes = [];
    for (let i = 0; i < passos.length - 1; i++) {
      const nivel = passos[i].ate;
      const x1 = mg.l + banda * i + banda / 2 + larg / 2;
      const x2 = mg.l + banda * (i + 1) + banda / 2 - larg / 2;
      ligacoes.push(svg('line', { class: 'conector anima-surgir', x1, x2, y1: y(nivel), y2: y(nivel), style: `--atraso:${(0.35 + i * 0.22).toFixed(2)}s` }));
    }

    area.replaceChildren(
      svg(
        'svg',
        { class: `cascata-svg${estreito ? ' estreito' : ''}`, viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'group', 'aria-label': 'Do faturamento ao imposto a pagar' },
        [].concat(grade, [svg('line', { class: 'linha-base', x1: mg.l, x2: W - mg.r, y1: y(0), y2: y(0) })], ligacoes, marcas)
      )
    );
    area._largura = W;
    aplicarDestaque();
  }

  // ------------------------------------------------------------ crédito a cada R$ 100

  function mostrarPor100() {
    const m = estado.modelo;
    const aliq = m.p.aliquota || 0;
    const media = por100(m.total.credito, m.total.compras);
    el.subPor100.textContent = `Quanto cada grupo dá de crédito a cada R$ 100 de compra. Média geral: ${reais100(media)}. A barra cheia seria ${reais100(aliq)}, a alíquota sobre a compra inteira.`;
    if (estado.tabelas.por100) {
      el.por100.replaceChildren(
        tabelaSimples(
          'Crédito a cada R$ 100 comprados',
          ['Grupo', 'Compras', 'Crédito', 'A cada R$ 100'],
          m.grupos.map((g) => [g.classe, dinheiro(g.compras), dinheiro(g.credito), reais100(por100(g.credito, g.compras))]),
          ['Total', dinheiro(m.total.compras), dinheiro(m.total.credito), reais100(media)]
        )
      );
      return;
    }
    el.por100.replaceChildren(
      criar(
        'div',
        { class: 'medidores' },
        m.grupos.map((g, i) => {
          const v = por100(g.credito, g.compras);
          const b = criar(
            'button',
            {
              type: 'button',
              class: `medidor c-${g.cor} esmaecer`,
              'data-classe': g.classe,
              'aria-pressed': String(estado.filtro === g.classe),
              onclick: () => escolherGrupo(g.classe),
            },
            [
              criar('span', { class: 'medidor-nome' }, [amostra(g), criar('span', null, [g.curto, criar('small', { text: textoRegra(g, m.p) })])]),
              criar('span', { class: 'medidor-trilho', 'aria-hidden': 'true' }, criar('span', { class: 'anima-x', style: { '--f': aliq ? Math.min(1, v / aliq) : 0, '--atraso': `${0.2 + i * 0.1}s` } })),
              criar('span', { class: 'medidor-valor', text: reais100(v) }),
            ]
          );
          return comDica(b, {
            nome: g.classe,
            valor: `${reais100(v)} a cada R$ 100`,
            linhas: [
              ['Compras', dinheiro(g.compras)],
              ['Crédito', dinheiro(g.credito)],
              ['Regra', textoRegra(g, m.p).replace(/^Crédito /, '')],
            ],
          });
        })
      )
    );
    aplicarDestaque();
  }

  // ------------------------------------------------------------ faturamento mês a mês (Demonstrativo de Faturamento)

  const MES_CURTO = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const variacao = (v) => `${v >= 0 ? '+' : '−'}${numero(Math.abs(v) * 100, 1)}%`;

  function mostrarMeses() {
    const m = estado.modelo;
    const f = m.fat;
    el.cartaoMeses.hidden = !f;
    if (!f) return;
    const meses = f.meses;
    const soma = meses.reduce((s, x) => s + x.total, 0);
    const media = soma / meses.length;
    const aliq = m.p.aliquota || 0;
    const usado = m.p.faturamento;
    const digitado = usado != null && Math.abs(usado - f.total) >= 0.005;
    el.subMeses.textContent =
      `Do Demonstrativo de Faturamento${f.periodo ? `, ${f.periodo}` : ''}: total ${dinheiro(f.total)}, média de ${dinheiro(media)} por mês.` +
      (digitado ? ` Na conta do imposto entrou o faturamento digitado, ${dinheiro(usado)}.` : '');
    const avisos = E.conferirFaturamento(f, m.cruz).map((a) => `Atenção: ${a.charAt(0).toLowerCase()}${a.slice(1)}`);
    el.avisoMeses.textContent = avisos.join('\n');
    el.avisoMeses.hidden = !avisos.length;

    const anos = new Set(meses.map((x) => x.ano).filter(Boolean));
    const curto = (x) => (anos.size > 1 && x.ano ? `${MES_CURTO[x.numero - 1]}/${String(x.ano).slice(-2)}` : MES_CURTO[x.numero - 1]);
    const longo = (x) => (x.ano ? `${x.mes} de ${x.ano}` : x.mes);
    const imposto = (v) => centavos((v * aliq) / 100);

    if (estado.tabelas.meses) {
      el.meses.replaceChildren(
        tabelaSimples(
          'Faturamento mês a mês',
          ['Mês', 'Saídas', 'Serviços', 'Outros', 'Total', `CBS e IBS (${decimal(aliq)}%)`],
          meses.map((x) => [longo(x), dinheiro(x.saidas), dinheiro(x.servicos), dinheiro(x.outros), dinheiro(x.total), dinheiro(imposto(x.total))]),
          ['Totais', dinheiro(f.totais.saidas), dinheiro(f.totais.servicos), dinheiro(f.totais.outros), dinheiro(f.total), dinheiro(imposto(f.total))]
        )
      );
      return;
    }

    const area = el.meses;
    const W = Math.max(280, Math.round(area.clientWidth));
    const estreito = W < 520;
    const H = estreito ? 240 : 280;
    // À direita fica o nome e o valor da média, no fim da linha tracejada.
    const mg = { l: estreito ? 56 : 74, r: estreito ? 52 : 84, t: 26, b: 30 };
    const iw = W - mg.l - mg.r;
    const ih = H - mg.t - mg.b;
    const maximo = Math.max(0, ...meses.map((x) => x.total));
    const minimo = Math.min(0, ...meses.map((x) => x.total)); // devolução maior que a venda deixa o mês negativo
    const passo = passoRedondo(maximo - minimo || 1, 4);
    const y0 = Math.floor(minimo / passo) * passo;
    const y1 = Math.max(passo, Math.ceil(maximo / passo) * passo);
    const y = (v) => mg.t + ih - ((v - y0) / (y1 - y0)) * ih;
    const banda = iw / meses.length;
    const larg = Math.min(24, banda * 0.6);
    const pula = Math.max(1, Math.ceil((anos.size > 1 ? 40 : 26) / banda)); // nome do mês sim, nome do mês não, se não couber
    const iMaior = meses.reduce((im, x, i) => (x.total > meses[im].total ? i : im), 0);
    const semR = (t) => (estreito ? t.replace('R$ ', '') : t);
    // Na dica, só as colunas do relatório que têm algum valor (saídas, serviços, outros).
    const usadas = [['Saídas', 'saidas'], ['Serviços', 'servicos'], ['Outros', 'outros']].filter(([, k]) => f.totais[k]);
    const categorias = usadas.length ? usadas : [['Saídas', 'saidas']];

    const grade = [];
    for (let v = y0; v <= y1 + passo / 2; v += passo) {
      grade.push(svg('line', { class: 'linha-grade', x1: mg.l, x2: W - mg.r, y1: y(v), y2: y(v) }));
      grade.push(svg('text', { class: 'eixo-texto', x: mg.l - 10, y: y(v) + 4, 'text-anchor': 'end', text: compacto(v) }));
    }
    const colunas = meses.map((x, i) => {
      const cx = mg.l + banda * i + banda / 2;
      const positivo = x.total >= 0;
      const g = svg(
        'g',
        { class: 'passo c-fat', tabindex: '0', role: 'img', 'aria-label': `${longo(x)}: ${dinheiro(x.total)}`, style: `--atraso:${(0.1 + i * 0.06).toFixed(2)}s` },
        [
          svg('rect', { class: 'passo-alvo', x: mg.l + banda * i + 1, y: mg.t - 20, width: Math.max(1, banda - 2), height: ih + 20, rx: 6 }),
          svg('path', { class: `coluna anima-y${positivo ? '' : ' desce'}`, d: caminhoColuna(cx - larg / 2, y(Math.max(0, x.total)), y(Math.min(0, x.total)), larg, positivo) }),
          i === iMaior ? svg('text', { class: 'rotulo-valor anima-surgir', x: cx, y: y(x.total) - 9, 'text-anchor': 'middle', text: semR(compacto(x.total)) }) : null,
          i % pula === 0 ? svg('text', { class: 'passo-texto', x: cx, y: H - mg.b + 18, 'text-anchor': 'middle', text: curto(x) }) : null,
        ]
      );
      const linhas = categorias.map(([nome, k]) => [nome, dinheiro(x[k])]);
      linhas.push([`CBS e IBS (${decimal(aliq)}%)`, dinheiro(imposto(x.total))]);
      if (media) linhas.push(['Diferença da média', variacao((x.total - media) / Math.abs(media))]);
      return comDica(g, { nome: longo(x), valor: dinheiro(x.total), linhas });
    });
    const yMedia = y(media);
    const referencia = [
      svg('line', { class: 'linha-media anima-surgir', x1: mg.l, x2: W - mg.r + 4, y1: yMedia, y2: yMedia, style: '--atraso:.9s' }),
      svg('text', { class: 'media-texto anima-surgir', x: W - mg.r + 8, y: yMedia - 3, style: '--atraso:.9s' }, [
        svg('tspan', { x: W - mg.r + 8, text: 'Média' }),
        svg('tspan', { x: W - mg.r + 8, dy: 14, class: 'media-valor', text: semR(compacto(media)) }),
      ]),
    ];
    area.replaceChildren(
      svg(
        'svg',
        { class: `cascata-svg${estreito ? ' estreito' : ''}`, viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'group', 'aria-label': 'Faturamento mês a mês' },
        [].concat(grade, [svg('line', { class: 'linha-base', x1: mg.l, x2: W - mg.r, y1: y(0), y2: y(0) })], colunas, referencia)
      )
    );
    area._largura = W;
  }

  // ------------------------------------------------------------ composição: compras e crédito por grupo

  function barraSegmentada(titulo, campo, total) {
    const m = estado.modelo;
    const comValor = m.grupos.filter((g) => g[campo] > 0);
    const bloco = criar('div', { class: 'segmentos-bloco' }, [
      criar('div', { class: 'segmentos-titulo' }, [criar('span', { text: titulo }), criar('strong', { text: dinheiro(total) })]),
    ]);
    if (!comValor.length) {
      bloco.append(criar('div', { class: 'segmentos-vazio', text: campo === 'credito' ? 'Nenhuma compra dá crédito com os dados de agora.' : 'Sem compras.' }));
      return bloco;
    }
    const linha = criar('div', { class: 'segmentos anima-revelar', role: 'group', 'aria-label': `${titulo} por grupo` });
    for (const g of comValor) {
      const v = g[campo];
      const fatia = porcento(parte(v, total));
      const seg = criar(
        'button',
        {
          type: 'button',
          class: `segmento c-${g.cor} esmaecer`,
          'data-classe': g.classe,
          'data-rotulo': fatia,
          style: { '--v': v },
          'aria-label': `${g.classe}: ${dinheiro(v)}, ${fatia} ${campo === 'credito' ? 'do crédito' : 'das compras'}`,
          onclick: () => escolherGrupo(g.classe),
        },
        criar('span', { text: fatia })
      );
      comDica(seg, {
        nome: g.classe,
        valor: dinheiro(v),
        linhas: [
          [campo === 'credito' ? 'Parte do crédito' : 'Parte das compras', fatia],
          ['Fornecedores', numero(g.fornecedores)],
        ],
      });
      linha.append(seg);
    }
    bloco.append(linha);
    return bloco;
  }

  /** Tira o número do bloco que ficou estreito demais para ele (o valor continua na dica e na tabela). */
  function ajustarRotulos() {
    for (const seg of el.composicao.querySelectorAll('.segmento')) {
      const span = seg.firstElementChild;
      span.textContent = seg.dataset.rotulo;
      if (span.offsetWidth + 14 > seg.clientWidth) span.textContent = '';
    }
  }

  function mostrarComposicao() {
    const m = estado.modelo;
    const t = m.total;
    if (estado.tabelas.composicao) {
      el.composicao.replaceChildren(
        tabelaSimples(
          'Compras e crédito por grupo',
          ['Grupo', 'Fornecedores', 'Compras', '% das compras', 'Base', 'Crédito', '% do crédito'],
          m.grupos.map((g) => [g.classe, numero(g.fornecedores), dinheiro(g.compras), porcento(parte(g.compras, t.compras)), dinheiro(g.base), dinheiro(g.credito), porcento(parte(g.credito, t.credito))]),
          ['Total', numero(t.fornecedores), dinheiro(t.compras), '100,0%', dinheiro(t.base), dinheiro(t.credito), t.credito > 0 ? '100,0%' : '0,0%']
        )
      );
      return;
    }
    // A legenda já mostra os números do grupo; o que o grupo significa vai no title.
    const legenda = criar(
      'div',
      { class: 'legenda-grupos' },
      m.grupos.map((g, i) =>
        criar(
          'button',
          {
            type: 'button',
            class: `legenda-grupo c-${g.cor} esmaecer anima-surgir`,
            'data-classe': g.classe,
            'aria-pressed': String(estado.filtro === g.classe),
            title: g.sobre,
            style: { '--atraso': `${0.3 + i * 0.07}s` },
            onclick: () => escolherGrupo(g.classe),
          },
          [
            criar('span', { class: 'legenda-nome' }, [amostra(g), g.classe]),
            criar('span', { class: 'legenda-num' }, [criar('span', null, ['Compras ', criar('strong', { text: compacto(g.compras) })]), criar('span', null, ['Crédito ', criar('strong', { text: compacto(g.credito) })])]),
            criar('span', { class: 'legenda-num' }, [criar('span', { text: `${numero(g.fornecedores)} ${g.fornecedores === 1 ? 'fornecedor' : 'fornecedores'}` }), criar('span', { text: textoRegra(g, m.p) })]),
          ]
        )
      )
    );
    el.composicao.replaceChildren(criar('div', { class: 'composicao' }, [barraSegmentada('Compras', 'compras', t.compras), barraSegmentada('Crédito de CBS e IBS', 'credito', t.credito), legenda]));
    ajustarRotulos();
    aplicarDestaque();
  }

  // ------------------------------------------------------------ filtros

  function mostrarChips() {
    const m = estado.modelo;
    const chip = (classe, conteudo, sobre) =>
      criar('button', { type: 'button', class: 'chip', 'data-filtro': classe, 'aria-pressed': String(estado.filtro === classe), title: sobre, onclick: () => escolherGrupo(classe) }, conteudo);
    el.chips.replaceChildren(
      chip('todos', ['Todos ', criar('small', { text: numero(m.itens.length) })], 'Todos os grupos'),
      ...m.grupos.map((g) => chip(g.classe, [amostra(g), g.curto, criar('small', { text: numero(g.fornecedores) })], g.classe))
    );
  }

  /** Escolhe um grupo para as partes de baixo (clicar de novo no mesmo volta para todos). */
  function escolherGrupo(classe, rolar) {
    estado.filtro = classe === 'todos' || estado.filtro === classe ? 'todos' : classe;
    for (const b of el.chips.querySelectorAll('.chip')) b.setAttribute('aria-pressed', String(b.dataset.filtro === estado.filtro));
    for (const b of document.querySelectorAll('.medidor, .legenda-grupo')) b.setAttribute('aria-pressed', String(b.dataset.classe === estado.filtro));
    aplicarDestaque();
    mostrarFornecedores(true);
    if (rolar) el.filtros.scrollIntoView({ behavior: menosMovimento.matches ? 'auto' : 'smooth', block: 'start' });
  }

  /** Com um grupo escolhido, os outros ficam apagados nos gráficos de cima. */
  function aplicarDestaque() {
    for (const n of el.conteudo.querySelectorAll('.esmaecer[data-classe]')) n.classList.toggle('esmaecido', estado.filtro !== 'todos' && n.dataset.classe !== estado.filtro);
  }

  const soDigitos = (t) => String(t || '').replace(/\D/g, '');
  const RE_CNPJ = /\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g;

  function filtrados() {
    let lista = estado.modelo.itens;
    if (estado.filtro !== 'todos') lista = lista.filter((x) => x.grupo.classe === estado.filtro);
    const busca = estado.busca.trim();
    if (!busca) return lista;
    const termo = N.normalizarCabecalho(busca);
    const digitos = soDigitos(busca);
    return lista.filter((x) => {
      if (termo && N.normalizarCabecalho(x.nome).includes(termo)) return true;
      if (digitos.length < 3) return false;
      const cnpjs = [x.linha.cnpj].concat(String(x.linha.nota || '').match(RE_CNPJ) || []);
      return cnpjs.some((c) => soDigitos(c).includes(digitos));
    });
  }

  function descricaoFiltro(n) {
    const g = grupoDoFiltro();
    const partes = [g ? g.classe : 'Todos os grupos'];
    if (estado.busca.trim()) partes.push(`busca “${estado.busca.trim()}”`);
    partes.push(`${numero(n)} ${n === 1 ? 'fornecedor' : 'fornecedores'}`);
    return partes.join(' · ');
  }

  function mostrarFornecedores(animar) {
    const lista = filtrados();
    mostrarTop(lista);
    mostrarMapa(lista);
    mostrarTabela(lista);
    if (animar) {
      animarEm(el.top);
      animarEm(el.mapa);
    }
  }

  const valorDe = (x) => (estado.medida === 'credito' ? x.credito : x.compras);

  // ------------------------------------------------------------ maiores fornecedores

  function mostrarTop(lista) {
    const medida = estado.medida === 'credito' ? 'crédito' : 'compras';
    const ordenada = lista.filter((x) => valorDe(x) > 0).sort((a, b) => valorDe(b) - valorDe(a));
    const topo = ordenada.slice(0, TOPO);
    el.subTop.textContent = `Os ${numero(Math.min(TOPO, ordenada.length))} maiores por ${medida} · ${descricaoFiltro(lista.length)}`;
    if (!topo.length) {
      el.top.replaceChildren(aviso(lista.length ? `Nenhum fornecedor daqui tem ${medida} na conta.` : 'Nenhum fornecedor com esse filtro.'));
      return;
    }
    const maior = valorDe(topo[0]);
    const barras = criar(
      'div',
      { class: 'barras' },
      topo.map((x, i) =>
        comDica(
          criar(
            'button',
            { type: 'button', class: 'barra-linha', 'aria-label': `${x.nome}: ${dinheiro(valorDe(x))}. Abrir a ficha`, onclick: (ev) => abrirFicha(x, ev.currentTarget) },
            [
              criar('span', { class: 'barra-nome', text: x.nome }),
              criar('span', { class: 'barra-trilha' }, [
                criar('span', { class: `barra c-${x.grupo.cor} anima-x`, style: { '--f': valorDe(x) / maior, '--atraso': `${0.04 * i}s` } }),
                criar('span', { class: 'barra-valor', text: compacto(valorDe(x)) }),
              ]),
            ]
          ),
          () => dicaDoFornecedor(x)
        )
      )
    );
    const resto = ordenada.length - topo.length;
    el.top.replaceChildren(barras, resto > 0 ? criar('p', { class: 'barras-mais', text: `Mais ${numero(resto)} ${resto === 1 ? 'fornecedor' : 'fornecedores'} na tabela abaixo.` }) : '');
  }

  // ------------------------------------------------------------ mapa dos fornecedores (treemap)

  function piorRazao(linha, lado) {
    let soma = 0;
    let maior = 0;
    let menor = Infinity;
    for (const c of linha) {
      soma += c.a;
      maior = Math.max(maior, c.a);
      menor = Math.min(menor, c.a);
    }
    const l2 = lado * lado;
    const s2 = soma * soma;
    return Math.max((l2 * maior) / s2, s2 / (l2 * menor));
  }

  /** Retângulos quase quadrados, do tamanho de cada valor (algoritmo "squarified"). itens: [{ v }] do maior ao menor. */
  function quadricular(itens, x, y, w, h) {
    const saida = [];
    const total = itens.reduce((s, it) => s + it.v, 0);
    if (!(total > 0) || w <= 0 || h <= 0) return saida;
    const escala = (w * h) / total;
    let resto = itens.map((it) => ({ it, a: it.v * escala }));
    while (resto.length) {
      const lado = Math.min(w, h);
      let linha = [resto[0]];
      let pior = piorRazao(linha, lado);
      let i = 1;
      for (; i < resto.length; i++) {
        const nova = linha.concat(resto[i]);
        const p = piorRazao(nova, lado);
        if (p > pior) break;
        linha = nova;
        pior = p;
      }
      const soma = linha.reduce((s, c) => s + c.a, 0);
      if (w >= h) {
        const lw = soma / h;
        let cy = y;
        for (const c of linha) {
          const ch = c.a / lw;
          saida.push({ it: c.it, x, y: cy, w: lw, h: ch });
          cy += ch;
        }
        x += lw;
        w -= lw;
      } else {
        const lh = soma / w;
        let cx = x;
        for (const c of linha) {
          const cw = c.a / lh;
          saida.push({ it: c.it, x: cx, y, w: cw, h: lh });
          cx += cw;
        }
        y += lh;
        h -= lh;
      }
      resto = resto.slice(i);
    }
    return saida;
  }

  function mostrarMapa(lista) {
    const area = el.mapa;
    const W = Math.round(area.clientWidth);
    const H = Math.round(area.clientHeight);
    const medida = estado.medida === 'credito' ? 'do crédito' : 'das compras';
    const comValor = lista.filter((x) => valorDe(x) > 0);
    const total = comValor.reduce((s, x) => s + valorDe(x), 0);
    el.subMapa.textContent = `Cada retângulo é um fornecedor, do tamanho ${medida}, junto com os do mesmo grupo. Os muito pequenos ficam juntos em “Mais”.`;
    area._largura = W;
    area._altura = H;
    if (!comValor.length || !W || !H) {
      area.replaceChildren(aviso(lista.length ? `Nenhum fornecedor daqui tem ${estado.medida === 'credito' ? 'crédito' : 'compras'} na conta.` : 'Nenhum fornecedor com esse filtro.'));
      return;
    }
    // Primeiro os grupos, depois os fornecedores dentro de cada grupo.
    const porGrupo = new Map();
    for (const x of comValor) {
      if (!porGrupo.has(x.grupo)) porGrupo.set(x.grupo, []);
      porGrupo.get(x.grupo).push(x);
    }
    const blocos = [...porGrupo].map(([g, xs]) => ({ g, xs: xs.sort((a, b) => valorDe(b) - valorDe(a)), v: xs.reduce((s, x) => s + valorDe(x), 0) })).sort((a, b) => b.v - a.v);
    const celulas = [];
    for (const r of quadricular(blocos, 0, 0, W, H)) {
      const { g, xs, v } = r.it;
      const escala = (r.w * r.h) / v;
      const grandes = [];
      const pequenos = [];
      for (const x of xs) (valorDe(x) * escala >= AREA_MINIMA || grandes.length === 0 ? grandes : pequenos).push(x);
      if (pequenos.length === 1) grandes.push(pequenos.pop());
      const itens = grandes.map((x) => ({ v: valorDe(x), x }));
      if (pequenos.length) itens.push({ v: pequenos.reduce((s, x) => s + valorDe(x), 0), mais: pequenos, g });
      for (const c of quadricular(itens, r.x, r.y, r.w, r.h)) celulas.push(c);
    }

    area.replaceChildren(
      ...celulas.map((c, i) => {
        const w = Math.max(0, c.w - 2);
        const h = Math.max(0, c.h - 2);
        const g = c.it.mais ? c.it.g : c.it.x.grupo;
        const nome = c.it.mais ? `Mais ${numero(c.it.mais.length)} fornecedores` : c.it.x.nome;
        const valor = c.it.v;
        const cabeNome = w >= 64 && h >= 26;
        const cabeValor = w >= 64 && h >= 44;
        const b = criar(
          'button',
          {
            type: 'button',
            class: `celula c-${g.cor} anima-brotar`,
            style: { left: `${c.x + 1}px`, top: `${c.y + 1}px`, width: `${w}px`, height: `${h}px`, '--atraso': `${Math.min(0.6, i * 0.012).toFixed(3)}s` },
            'aria-label': `${nome}, ${g.curto}: ${dinheiro(valor)}`,
            onclick: (ev) => (c.it.mais ? verGrupoNaTabela(g) : abrirFicha(c.it.x, ev.currentTarget)),
          },
          [cabeNome ? criar('span', { class: 'celula-nome', text: nome }) : null, cabeValor ? criar('span', { class: 'celula-valor', text: compacto(valor) }) : null]
        );
        return comDica(
          b,
          c.it.mais
            ? { nome: `${g.classe}: ${numero(c.it.mais.length)} fornecedores menores`, valor: dinheiro(valor), linhas: [['Parte do mapa', porcento(parte(valor, total))], ['Clique para ver na tabela', '']] }
            : () => dicaDoFornecedor(c.it.x)
        );
      })
    );
  }

  function verGrupoNaTabela(g) {
    if (estado.filtro !== g.classe) escolherGrupo(g.classe);
    document.getElementById('tTabela').scrollIntoView({ behavior: menosMovimento.matches ? 'auto' : 'smooth', block: 'start' });
  }

  // ------------------------------------------------------------ todos os fornecedores

  const COLUNAS = [
    { id: 'nome', titulo: 'Fornecedor', texto: true, v: (x) => x.nome },
    { id: 'grupo', titulo: 'Grupo', texto: true, v: (x) => ORDEM_COR.indexOf(x.grupo.cor) * 1000 + estado.modelo.grupos.indexOf(x.grupo) },
    { id: 'compras', titulo: 'Compras', v: (x) => x.compras },
    { id: 'parte', titulo: '% das compras', v: (x) => x.compras },
    { id: 'base', titulo: 'Base da CBS e do IBS', v: (x) => x.base },
    { id: 'credito', titulo: 'Crédito', v: (x) => x.credito },
    { id: 'por100', titulo: 'A cada R$ 100', v: (x) => por100(x.credito, x.compras) },
  ];

  function mostrarTabela(lista) {
    const m = estado.modelo;
    const o = estado.ordem;
    const col = COLUNAS.find((c) => c.id === o.coluna) || COLUNAS[2];
    const ordenada = lista.slice().sort((a, b) => {
      const va = col.v(a);
      const vb = col.v(b);
      const r = typeof va === 'string' ? va.localeCompare(vb, 'pt-BR') : va - vb;
      return (o.desc ? -r : r) || b.compras - a.compras;
    });
    const compras = lista.reduce((s, x) => s + x.compras, 0);
    const credito = lista.reduce((s, x) => s + x.credito, 0);
    el.subTabela.textContent = `${descricaoFiltro(lista.length)} · Compras ${dinheiro(compras)} · Crédito ${dinheiro(credito)}. Clique no nome para ver a ficha.`;

    el.cabTabela.replaceChildren(
      criar(
        'tr',
        null,
        COLUNAS.map((c) =>
          criar(
            'th',
            { scope: 'col', class: c.texto ? null : 'valor', 'aria-sort': c.id === col.id ? (o.desc ? 'descending' : 'ascending') : null },
            criar('button', {
              type: 'button',
              text: c.titulo,
              onclick: () => {
                estado.ordem = { coluna: c.id, desc: c.id === col.id ? !o.desc : !c.texto };
                mostrarTabela(filtrados());
                el.cabTabela.querySelector(`th:nth-child(${COLUNAS.indexOf(c) + 1}) button`).focus();
              },
            })
          )
        )
      )
    );
    if (!ordenada.length) {
      el.corpoTabela.replaceChildren(criar('tr', null, criar('td', { colspan: COLUNAS.length, text: 'Nenhum fornecedor com esse filtro.' })));
      return;
    }
    el.corpoTabela.replaceChildren(
      ...ordenada.map((x) =>
        criar('tr', null, [
          criar(
            'td',
            null,
            criar('button', { type: 'button', class: 'forn-botao', onclick: (ev) => abrirFicha(x, ev.currentTarget) }, [
              criar('strong', { text: x.nome }),
              x.linha.cnpj ? criar('small', { text: x.linha.cnpj }) : null,
            ])
          ),
          criar('td', null, criar('span', { class: 'grupo-celula' }, [amostra(x.grupo), x.grupo.curto])),
          criar('td', { class: 'valor', text: dinheiro(x.compras) }),
          criar('td', { class: 'valor', text: porcento(parte(x.compras, m.total.compras)) }),
          criar('td', { class: 'valor', text: dinheiro(x.base) }),
          criar('td', { class: 'valor credito', text: dinheiro(x.credito) }),
          criar('td', { class: 'valor', text: reais100(por100(x.credito, x.compras)) }),
        ])
      )
    );
  }

  // ------------------------------------------------------------ ficha do fornecedor

  let voltarPara = null;

  function abrirFicha(x, origem) {
    const m = estado.modelo;
    const l = x.linha;
    voltarPara = origem || null;
    esconderDica();
    el.fichaGrupo.replaceChildren(amostra(x.grupo), x.grupo.classe);
    el.fichaNome.textContent = x.nome;
    el.fichaCnpj.textContent = l.cnpj ? `CNPJ ${l.cnpj}`.replace('CNPJ Vários', 'CNPJs: vários') : 'Sem CNPJ no Acompanhamento de Entradas';

    const numeroFicha = (rotulo, valor, destaque) => criar('div', { class: `ficha-numero${destaque ? ' destaque' : ''}` }, [criar('span', { text: rotulo }), criar('strong', { text: valor })]);
    const corpo = [
      criar('div', { class: 'ficha-numeros' }, [
        numeroFicha('Crédito de CBS e IBS', dinheiro(x.credito), true),
        numeroFicha('Compras', dinheiro(x.compras)),
        numeroFicha('Base da CBS e do IBS', dinheiro(x.base)),
        numeroFicha('Crédito a cada R$ 100', reais100(por100(x.credito, x.compras))),
        numeroFicha('Parte das compras', `${porcento(parte(x.compras, m.total.compras))} · ${numero(x.posicao)}º de ${numero(m.itens.length)}`),
      ]),
      criar('section', null, [criar('h3', { text: 'Como entra na conta' }), criar('p', { class: 'ficha-nota', text: `${textoRegra(x.grupo, m.p)}. ${x.grupo.sobre}` })]),
    ];

    const tributos = (l.ordem || []).filter((t) => l.tributos && l.tributos[t]);
    if (tributos.length) {
      corpo.push(
        criar('section', null, [
          criar('h3', { text: 'Tributos nas notas de compra' }),
          criar(
            'dl',
            null,
            tributos.flatMap((t) => {
              const v = l.tributos[t];
              const partes = [`Valor ${dinheiro(v.valor || 0)}`];
              if (v.base) partes.push(`base ${dinheiro(v.base)}`);
              return [criar('dt', { text: t }), criar('dd', { text: partes.join(' · ') })];
            })
          ),
        ])
      );
    }

    const campos = l.campos ? m.cruz.colunas.filter((t) => l.campos[t] != null && String(l.campos[t]).trim() !== '') : [];
    if (campos.length) {
      corpo.push(
        criar('section', null, [
          criar('h3', { text: 'No relatório de fornecedores' }),
          criar('dl', null, campos.flatMap((t) => [criar('dt', { text: t }), criar('dd', { text: String(l.campos[t]) })])),
        ])
      );
    }
    if (l.nota) corpo.push(criar('section', null, [criar('h3', { text: 'Observação' }), criar('p', { class: 'ficha-nota', text: l.nota })]));
    el.fichaCorpo.replaceChildren(...corpo);
    el.fichaCorpo.scrollTop = 0;
    if (!el.ficha.open) el.ficha.showModal();
    el.fecharFicha.focus();
  }

  el.fecharFicha.addEventListener('click', () => el.ficha.close());
  el.ficha.addEventListener('click', (ev) => {
    if (ev.target === el.ficha) el.ficha.close(); // clique fora da janela
  });
  el.ficha.addEventListener('close', () => {
    if (voltarPara && voltarPara.isConnected) voltarPara.focus();
    voltarPara = null;
  });

  // ------------------------------------------------------------ controles

  for (const b of document.querySelectorAll('.botao-tabela')) {
    b.addEventListener('click', () => {
      const alvo = b.dataset.alvo;
      estado.tabelas[alvo] = !estado.tabelas[alvo];
      b.setAttribute('aria-pressed', String(estado.tabelas[alvo]));
      b.textContent = estado.tabelas[alvo] ? 'Ver gráfico' : 'Ver tabela';
      if (!estado.modelo) return;
      if (alvo === 'cascata') mostrarCascata();
      else if (alvo === 'por100') mostrarPor100();
      else if (alvo === 'meses') mostrarMeses();
      else mostrarComposicao();
    });
  }

  let esperaBusca = 0;
  el.busca.addEventListener('input', () => {
    clearTimeout(esperaBusca);
    esperaBusca = setTimeout(() => {
      estado.busca = el.busca.value;
      if (estado.modelo) mostrarFornecedores();
    }, 150);
  });

  for (const b of document.querySelectorAll('.alternador button')) {
    b.addEventListener('click', () => {
      estado.medida = b.dataset.medida;
      for (const o of document.querySelectorAll('.alternador button')) o.setAttribute('aria-pressed', String(o === b));
      if (estado.modelo) mostrarFornecedores(true);
    });
  }

  window.addEventListener(
    'scroll',
    () => el.filtros.classList.toggle('colado', !el.conteudo.hidden && el.filtros.getBoundingClientRect().top <= 0.5),
    { passive: true }
  );

  // Redesenha o que depende da largura (cascata e mapa) quando a janela muda de tamanho.
  let esperaTamanho = 0;
  const observador = new ResizeObserver(() => {
    clearTimeout(esperaTamanho);
    esperaTamanho = setTimeout(() => {
      if (!estado.modelo) return;
      if (!estado.tabelas.cascata && el.cascata._largura !== Math.max(280, Math.round(el.cascata.clientWidth))) mostrarCascata();
      if (estado.modelo.fat && !estado.tabelas.meses && el.meses._largura !== Math.max(280, Math.round(el.meses.clientWidth))) mostrarMeses();
      if (el.mapa._largura !== Math.round(el.mapa.clientWidth) || el.mapa._altura !== Math.round(el.mapa.clientHeight)) mostrarMapa(filtrados());
      if (!estado.tabelas.composicao) ajustarRotulos();
    }, 120);
  });
  observador.observe(el.cascata);
  observador.observe(el.meses);
  observador.observe(el.mapa);
  observador.observe(el.composicao);

  // ------------------------------------------------------------ tela cheia

  const alvoTelaCheia = () => window.frameElement || document.documentElement;
  const docTelaCheia = () => alvoTelaCheia().ownerDocument;

  function modoApresentacao(liga) {
    document.documentElement.classList.toggle('apresentacao', liga);
    el.telaCheia.setAttribute('aria-pressed', String(liga));
    el.telaCheia.querySelector('span').textContent = liga ? 'Sair da tela cheia' : 'Tela cheia';
  }

  el.telaCheia.addEventListener('click', async () => {
    const doc = docTelaCheia();
    if (doc.fullscreenElement) {
      await doc.exitFullscreen().catch(() => {});
      return;
    }
    if (document.documentElement.classList.contains('apresentacao')) return modoApresentacao(false);
    try {
      await alvoTelaCheia().requestFullscreen({ navigationUI: 'hide' });
    } catch (e) {
      modoApresentacao(true); // o navegador não deixou: pelo menos tira o menu do caminho
    }
  });
  try {
    docTelaCheia().addEventListener('fullscreenchange', () => modoApresentacao(docTelaCheia().fullscreenElement === alvoTelaCheia()));
  } catch (e) {
    // sem acesso à moldura: a tela cheia segue só nesta página
  }

  // ------------------------------------------------------------ dados vindos de Entradas e Faturamento

  const aparecendo = () => !window.AbaDoSite || !window.AbaDoSite.aparecendo || window.AbaDoSite.aparecendo();

  /** Espera a página aparecer (js/sessao.js tira 'carregando' depois de conferir o login) para a animação não passar escondida. */
  function quandoVisivel(fazer) {
    const raiz = document.documentElement;
    if (!raiz.classList.contains('carregando')) return fazer();
    const obs = new MutationObserver(() => {
      if (raiz.classList.contains('carregando')) return;
      obs.disconnect();
      fazer();
    });
    obs.observe(raiz, { attributes: true, attributeFilter: ['class'] });
  }

  function receber() {
    const d = window.AbaDoSite && window.AbaDoSite.ler ? window.AbaDoSite.ler(CHAVE) : null;
    estado.dados = d && d.cruz ? d : null;
    if (el.ficha.open) el.ficha.close();
    if (aparecendo()) quandoVisivel(() => desenhar(true));
    else estado.pendente = true; // desenha (e anima) quando a pessoa voltar para esta aba
  }

  window.addEventListener('aba:dado', (ev) => {
    if (ev.detail === CHAVE) receber();
  });
  window.addEventListener('aba:apareceu', () => {
    if (!estado.pendente) return;
    estado.pendente = false;
    quandoVisivel(() => desenhar(true));
  });
  receber();
})();
