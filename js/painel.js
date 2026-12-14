/*
 * Painel Tributário: os números de Entradas e Faturamento num painel simples, para entender e apresentar em tela cheia.
 * Cada bloco responde uma pergunta: quanto vou pagar (a conta), quanto o crédito ajuda (o medidor), de quem eu compro
 * (os tipos de fornecedor, que abrem como a tabela dinâmica), quem são os maiores e como foi o faturamento mês a mês.
 * Não lê arquivo nenhum: recebe da aba Entradas e Faturamento (AbaDoSite, chave 'painel-tributario') o cruzamento das
 * compras com os fornecedores e o que foi digitado lá, e se refaz a cada mudança. A conta é a mesma da tabela dinâmica
 * e da planilha (Entradas.creditos e Entradas.apurar).
 */
(function () {
  'use strict';

  const E = window.Entradas;
  const N = window.Nucleo;
  const R = window.Relatorio;
  const CHAVE = 'painel-tributario';
  const TOPO = 10; // fornecedores em "Maiores fornecedores"
  const NA_LISTA = 8; // fornecedores que aparecem ao abrir um tipo (o resto vem com "Ver mais")

  const $ = (id) => document.getElementById(id);
  const el = {
    sobre: $('sobre'),
    telaCheia: $('telaCheia'),
    vazio: $('vazio'),
    conteudo: $('conteudoPainel'),
    aviso: $('aviso'),
    conta: $('conta'),
    cobre: $('cobre'),
    subCobre: $('subCobre'),
    grupos: $('grupos'),
    top: $('top'),
    subTop: $('subTop'),
    legendaTop: $('legendaTop'),
    cartaoCfop: $('cartaoCfop'),
    subCfop: $('subCfop'),
    legendaCfop: $('legendaCfop'),
    cfops: $('cfops'),
    cartaoMeses: $('cartaoMeses'),
    subMeses: $('subMeses'),
    tabelaMeses: $('tabelaMeses'),
    meses: $('meses'),
    dica: $('dica'),
    ficha: $('ficha'),
    fichaGrupo: $('fichaGrupo'),
    fichaNome: $('fichaNome'),
    fichaCnpj: $('fichaCnpj'),
    fichaCorpo: $('fichaCorpo'),
    fecharFicha: $('fecharFicha'),
  };
  const blocoCobre = el.cobre.closest('section');

  const estado = {
    dados: null,
    modelo: null,
    abertos: new Set(), // tipos de fornecedor abertos (pela classe), para continuarem abertos quando a conta mudar
    mostrando: {}, // quantos fornecedores cada tipo aberto mostra
    tabelaMeses: false,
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
  const plural = (n, um, varios) => `${numero(n)} ${n === 1 ? um : varios}`;

  /** R$ 318,9 mil, R$ 3,65 mi: para números grandes em pouco espaço (o valor exato fica na dica e na ficha). */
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

  /** Ícone de traço (24×24); `d` são os caminhos. */
  const icone = (d, classe) =>
    svg(
      'svg',
      { class: classe, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
      [].concat(d).map((c) => svg('path', { d: c }))
    );
  const ICONE = {
    faturamento: ['M6 3h12v18l-3-2-3 2-3-2-3 2z', 'M9 8h6', 'M9 12h6', 'M9 16h3'],
    imposto: ['M19 5 5 19', 'M6.5 4a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5', 'M17.5 15a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5'],
    credito: ['M3 4h2l2.4 11h10.2L20 8H6.2', 'M9 19.5h.01', 'M17 19.5h.01'],
    pagar: ['M4 7h15a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a2 2 0 0 1 2-2h11', 'M16 13.5h.01'],
    sobra: ['M20 6 9 17l-5-5'],
    seta: ['m9 6 6 6-6 6'],
  };

  const amostra = (g) => criar('span', { class: `amostra c-${g.cor}`, 'aria-hidden': 'true' });

  /** Liga a animação de entrada no que for desenhado dentro de `no` (sai depois, para não repetir ao redesenhar). */
  function animarEm(no) {
    if (menosMovimento.matches) return;
    no.classList.remove('animar');
    void no.offsetWidth;
    no.classList.add('animar');
    clearTimeout(no._fimAnimacao);
    no._fimAnimacao = setTimeout(() => no.classList.remove('animar'), 2600);
  }

  /** O número sobe de zero até o valor (só na primeira vez que o painel aparece com os dados). */
  function contar(no, valor, animar, atraso) {
    cancelAnimationFrame(no._quadro);
    clearTimeout(no._espera);
    if (!animar || menosMovimento.matches) {
      no.textContent = dinheiro(valor);
      return;
    }
    no.textContent = dinheiro(0);
    const duracao = 1100;
    no._espera = setTimeout(() => {
      const inicio = performance.now();
      const passo = (agora) => {
        const f = Math.min(1, (agora - inicio) / duracao);
        no.textContent = dinheiro(f < 1 ? valor * (1 - Math.pow(1 - f, 3)) : valor);
        if (f < 1) no._quadro = requestAnimationFrame(passo);
      };
      no._quadro = requestAnimationFrame(passo);
    }, atraso || 0);
  }

  // ------------------------------------------------------------ tipos de fornecedor e modelo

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
    if (g.semCnpj) return 'Nomes das Entradas que não estão no relatório de fornecedores: pessoa física (CPF) ou CNPJ que não foi consultado.';
    if (!cruz.tituloClasse) return 'A planilha de fornecedores não tem a coluna Classificação, então não dá para saber o crédito.';
    return 'Classificação que veio na planilha de fornecedores.';
  }

  /** Em palavras simples: quanto esse tipo de fornecedor devolve de imposto. */
  function textoRegra(g, p) {
    if (g.regra === 'integral') return 'Dá crédito integral';
    if (g.regra === 'simples') return p.simples ? `Dá crédito de ${decimal(p.simples)}% (o que vai no DAS)` : 'Crédito só do DAS (0% informado)';
    return 'Não dá crédito';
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
        });
      })
      .sort((a, b) => ORDEM_COR.indexOf(a.cor) - ORDEM_COR.indexOf(b.cor) || b.compras - a.compras);
    const itens = [];
    for (const g of grupos) {
      g.lista = g.itens
        .map((x) => ({ linha: x.linha, nome: x.linha.nome, compras: x.linha.valorContabil, base: x.base, credito: x.credito, grupo: g }))
        .sort((a, b) => b.compras - a.compras);
      itens.push(...g.lista);
    }
    const ranking = itens.slice().sort((a, b) => b.compras - a.compras);
    ranking.forEach((x, i) => (x.posicao = i + 1));
    return { p, conta, grupos, itens, ranking, total: cred.total, cruz: d.cruz, fat: d.faturamento || null, saidas: d.saidas || null };
  }

  // ------------------------------------------------------------ dica (tooltip)

  const dicas = new WeakMap();
  let dicaDe = null;

  /** conteudo: { nome, valor, linhas: [[rótulo, valor, grupo?]] } ou uma função que devolve isso. */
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
        partes.push(criar('div', { class: 'dica-linha' }, [criar('span', null, [g ? amostra(g) : null, rotulo]), criar('span', { text: valor })]));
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
      valor: `${dinheiro(x.compras)} em compras`,
      linhas: [
        [x.grupo.curto, '', x.grupo],
        ['Crédito de CBS e IBS', dinheiro(x.credito)],
        ['Parte das compras', porcento(parte(x.compras, m.total.compras))],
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
      el.sobre.textContent = 'CBS e IBS do período, com os dados de Entradas e Faturamento.';
      return;
    }
    estado.modelo = montar(d);
    mostrarSobre();
    mostrarAvisos();
    mostrarConta(animar);
    mostrarCobre();
    mostrarGrupos();
    mostrarTop();
    mostrarCfops();
    mostrarMeses();
    if (animar) animarEm(el.conteudo);
  }

  function mostrarSobre() {
    const c = estado.modelo.cruz;
    const cnpj = c.cnpjEmpresa ? N.tratarCnpj(c.cnpjEmpresa) : null;
    el.sobre.textContent =
      [c.empresa, cnpj && cnpj.cnpj ? `CNPJ ${N.formatarCnpj(cnpj.cnpj)}` : '', c.periodo ? `Período: ${c.periodo}` : ''].filter(Boolean).join(' · ') ||
      'CBS e IBS do período, com os dados de Entradas e Faturamento.';
  }

  function mostrarAvisos() {
    const m = estado.modelo;
    const avisos = (m.saidas ? E.conferirSaidas(m.saidas, m.cruz) : [])
      .concat(m.fat ? E.conferirFaturamento(m.fat, m.cruz) : [])
      .map((a) => `Atenção: ${a.charAt(0).toLowerCase()}${a.slice(1)}`);
    el.aviso.textContent = avisos.join('\n');
    el.aviso.hidden = !avisos.length;
  }

  // ------------------------------------------------------------ a conta: faturamento × alíquota − crédito = a pagar

  function cartaoConta(o, i, animar) {
    const valor = criar('p', { class: `conta-valor${o.valor == null ? ' conta-vazio' : ''}` });
    if (o.valor == null) valor.textContent = '—';
    else contar(valor, o.valor, animar, 150 + i * 120);
    return criar('li', { class: `conta-item anima-surgir${o.classe ? ` ${o.classe}` : ''}`, style: { '--atraso': `${(i * 0.08).toFixed(2)}s` } }, [
      criar('div', { class: 'conta-topo' }, [criar('span', { class: 'conta-icone' }, icone(o.icone)), criar('span', { text: o.rotulo })]),
      valor,
      criar('p', { class: 'conta-pe' }, o.pe),
    ]);
  }

  function sinalConta(simbolo, falado, i) {
    return criar('li', { class: 'conta-sinal anima-brotar', style: { '--atraso': `${(0.04 + i * 0.08).toFixed(2)}s` } }, [
      criar('span', { 'aria-hidden': 'true', text: simbolo }),
      criar('span', { class: 'oculto', text: falado }),
    ]);
  }

  function mostrarConta(animar) {
    const m = estado.modelo;
    const c = m.conta;
    const t = m.total;
    const aliq = decimal(m.p.aliquota || 0);
    const informar = () => criar('a', { href: 'movimentacao.html', text: 'Informar o faturamento' });
    const periodo = (m.fat && m.fat.periodo) || m.cruz.periodo;
    const sobra = c && c.saldo < 0;

    const cartoes = [
      {
        icone: ICONE.faturamento,
        rotulo: 'Faturamento',
        valor: c ? c.faturamento : null,
        pe: c ? (c.deducoes ? `Menos ${dinheiro(c.deducoes)} de ICMS, IPI e ISS` : periodo || 'No período') : informar(),
      },
      {
        icone: ICONE.imposto,
        rotulo: 'Imposto (CBS e IBS)',
        valor: c ? c.debito : null,
        pe: c && c.deducoes ? `${aliq}% de ${compacto(c.baseVendas)} (sem ICMS, IPI e ISS)` : `${aliq}% do faturamento`,
      },
      {
        icone: ICONE.credito,
        rotulo: 'Crédito das compras',
        valor: t.credito,
        pe: `De ${compacto(t.compras)} em compras`,
      },
      {
        icone: sobra ? ICONE.sobra : ICONE.pagar,
        rotulo: sobra ? 'Crédito que sobra' : 'A pagar',
        valor: c ? Math.abs(c.saldo) : null,
        pe: c ? (sobra ? 'O crédito passou o imposto' : `${porcento(c.carga)} do faturamento`) : 'Falta o faturamento',
        classe: `resultado${c ? '' : ' sem-valor'}`,
      },
    ];
    const sinais = [
      [`× ${aliq}%`, `vezes ${aliq}% resulta em`],
      ['−', 'menos'],
      ['=', 'igual a'],
    ];
    const itens = [];
    cartoes.forEach((o, i) => {
      itens.push(cartaoConta(o, i, animar));
      if (sinais[i]) itens.push(sinalConta(sinais[i][0], sinais[i][1], i + 1));
    });
    el.conta.replaceChildren(...itens);
  }

  // ------------------------------------------------------------ quanto do imposto o crédito paga

  function mostrarCobre() {
    const c = estado.modelo.conta;
    blocoCobre.hidden = !c;
    if (!c) return;
    const sobra = c.saldo < 0;
    const f = sobra ? 1 : parte(c.credito, c.debito);
    const pago = Math.min(c.credito, c.debito);
    const pagar = Math.max(0, c.saldo);
    el.subCobre.textContent = sobra
      ? `Imposto de ${dinheiro(c.debito)} sobre o faturamento. O crédito das compras paga tudo.`
      : `Imposto de ${dinheiro(c.debito)} sobre o faturamento. O crédito das compras paga uma parte e o resto sai do caixa.`;

    const credito = comDica(
      criar('span', { class: `cobre-parte cobre-credito anima-revelar${f >= 1 ? ' cheio' : ''}`, style: { '--f': f, '--atraso': '.35s' } }, criar('span', { text: `${porcento(f)} pago com crédito` })),
      { nome: 'Pago com o crédito das compras', valor: dinheiro(pago), linhas: [['Parte do imposto', porcento(f)]] }
    );
    const resto = f < 1 ? comDica(criar('span', { class: 'cobre-parte cobre-pagar' }, criar('span', { text: `${porcento(1 - f)} a pagar` })), { nome: 'A pagar', valor: dinheiro(pagar), linhas: [['Parte do imposto', porcento(1 - f)]] }) : null;
    const trilho = criar('div', { class: 'cobre-trilho', role: 'img', 'aria-label': `O crédito paga ${porcento(f)} do imposto${f < 1 ? ` e ${porcento(1 - f)} fica a pagar` : ''}` }, [credito, resto]);
    const legenda = criar('ul', { class: 'cobre-legenda' }, [
      criar('li', null, [criar('span', { class: 'chave chave-credito', 'aria-hidden': 'true' }), 'Pago com crédito', criar('strong', { text: dinheiro(pago) })]),
      criar('li', null, [criar('span', { class: 'chave chave-pagar', 'aria-hidden': 'true' }), 'A pagar', criar('strong', { text: dinheiro(pagar) })]),
    ]);
    el.cobre.replaceChildren(
      criar('div', { class: 'cobre' }, [
        trilho,
        legenda,
        sobra ? criar('p', { class: 'cobre-nota', text: `O crédito das compras (${dinheiro(c.credito)}) passou o imposto: sobram ${dinheiro(-c.saldo)} de crédito.` }) : null,
      ])
    );
    ajustarCobre();
  }

  /** Tira o texto da parte da barra que ficou estreita demais para ele (o número continua na legenda e na dica). */
  function ajustarCobre() {
    for (const p of el.cobre.querySelectorAll('.cobre-parte')) {
      const t = p.firstElementChild;
      t.style.visibility = '';
      if (t.offsetWidth + 20 > p.clientWidth) t.style.visibility = 'hidden';
    }
  }

  // ------------------------------------------------------------ compras por tipo de fornecedor (abre como a tabela dinâmica)

  function mostrarGrupos() {
    const m = estado.modelo;
    const t = m.total;
    const classes = new Set(m.grupos.map((g) => g.classe));
    for (const c of [...estado.abertos]) if (!classes.has(c)) estado.abertos.delete(c);
    el.grupos.replaceChildren(
      ...m.grupos.map((g, i) => {
        const id = `grupo-${i}`;
        const aberto = estado.abertos.has(g.classe);
        const fatia = parte(g.compras, t.compras);
        const botao = criar(
          'button',
          {
            type: 'button',
            class: 'grupo-botao',
            id: `${id}-botao`,
            'aria-expanded': String(aberto),
            'aria-controls': `${id}-lista`,
            title: g.sobre,
          },
          [
            icone(ICONE.seta, 'seta'),
            criar('span', { class: 'grupo-nome' }, [amostra(g), criar('span', { text: g.curto })]),
            criar('span', { class: 'grupo-valor', text: dinheiro(g.compras) }),
            criar('span', { class: 'grupo-barra' }, [
              criar('span', { class: 'grupo-trilho', 'aria-hidden': 'true' }, criar('span', { class: 'anima-x', style: { '--f': fatia, '--atraso': `${(0.3 + i * 0.1).toFixed(2)}s` } })),
              criar('span', { class: 'grupo-pct', text: porcento(fatia) }),
            ]),
            criar('span', { class: 'grupo-info' }, [
              criar('span', null, [criar('strong', { text: numero(g.fornecedores) }), g.fornecedores === 1 ? ' fornecedor' : ' fornecedores']),
              criar('span', null, ['Crédito ', criar('strong', { text: dinheiro(g.credito) })]),
              criar('span', { class: g.regra === 'integral' ? 'regra-sim' : null, text: textoRegra(g, m.p) }),
            ]),
          ]
        );
        const painel = criar('div', { class: `grupo-painel${aberto ? ' aberto' : ''}`, id: `${id}-lista`, role: 'region', 'aria-labelledby': `${id}-botao` }, criar('div'));
        painel.inert = !aberto;
        if (aberto) preencherGrupo(painel, g, false);
        botao.addEventListener('click', () => alternarGrupo(g, botao, painel));
        return criar('div', { class: `grupo c-${g.cor} anima-surgir`, style: { '--atraso': `${(0.2 + i * 0.07).toFixed(2)}s` } }, [botao, painel]);
      })
    );
  }

  function alternarGrupo(g, botao, painel) {
    const abrir = !estado.abertos.has(g.classe);
    if (abrir) {
      estado.abertos.add(g.classe);
      preencherGrupo(painel, g, true);
    } else {
      estado.abertos.delete(g.classe);
      delete estado.mostrando[g.classe];
    }
    botao.setAttribute('aria-expanded', String(abrir));
    painel.classList.toggle('aberto', abrir);
    painel.inert = !abrir;
  }

  /** Lista os fornecedores do tipo, do que mais vendeu para o que menos vendeu. */
  function preencherGrupo(painel, g, animar, focarEm) {
    const total = g.lista.length;
    const quantos = Math.min(total, estado.mostrando[g.classe] || NA_LISTA);
    estado.mostrando[g.classe] = quantos;
    const linhas = g.lista.slice(0, quantos).map((x, i) =>
      criar('li', { class: 'forn-linha', style: { '--i': Math.max(0, i - (focarEm || 0)) } }, [
        criar('button', { type: 'button', class: 'forn-nome', title: x.nome, text: x.nome, onclick: (ev) => abrirFicha(x, ev.currentTarget) }),
        criar('span', { class: 'forn-valores' }, [dinheiro(x.compras), criar('small', { text: `crédito ${dinheiro(x.credito)}` })]),
      ])
    );
    const falta = total - quantos;
    if (falta > 0) {
      const mais = Math.min(falta, 20);
      linhas.push(
        criar(
          'li',
          { class: 'forn-mais' },
          criar('button', {
            type: 'button',
            text: falta > mais ? `Ver mais ${numero(mais)} (faltam ${numero(falta)})` : `Ver ${falta === 1 ? 'o último' : `os ${numero(falta)} restantes`}`,
            onclick: () => {
              estado.mostrando[g.classe] = quantos + mais;
              preencherGrupo(painel, g, true, quantos);
              const proximo = painel.querySelectorAll('.forn-nome')[quantos];
              if (proximo) proximo.focus();
            },
          })
        )
      );
    }
    if (!total) linhas.push(criar('li', { class: 'forn-linha' }, criar('span', { class: 'forn-valores', text: 'Nenhum fornecedor.' })));
    painel.firstElementChild.replaceChildren(
      criar('p', { class: 'grupo-sobre bloco-sub', text: g.sobre }),
      criar('ul', { class: `forn-lista${animar && !menosMovimento.matches ? ' anima-lista' : ''}` }, linhas)
    );
  }

  // ------------------------------------------------------------ maiores fornecedores

  function mostrarTop() {
    const m = estado.modelo;
    const topo = m.ranking.filter((x) => x.compras > 0).slice(0, TOPO);
    el.subTop.textContent = topo.length
      ? `Os ${numero(topo.length)} que mais venderam para a empresa no período (${porcento(parte(topo.reduce((s, x) => s + x.compras, 0), m.total.compras))} das compras). Clique para ver a ficha.`
      : 'Nenhuma compra no período.';
    const presentes = m.grupos.filter((g) => topo.some((x) => x.grupo === g));
    el.legendaTop.replaceChildren(...(presentes.length > 1 ? presentes.map((g) => criar('span', null, [amostra(g), g.curto])) : []));
    el.legendaTop.hidden = presentes.length < 2;
    if (!topo.length) {
      el.top.replaceChildren();
      return;
    }
    const maior = topo[0].compras;
    el.top.replaceChildren(
      criar(
        'div',
        { class: 'barras' },
        topo.map((x, i) =>
          comDica(
            criar('button', { type: 'button', class: 'barra-linha', 'aria-label': `${x.nome}, ${x.grupo.curto}: ${dinheiro(x.compras)}. Abrir a ficha`, onclick: (ev) => abrirFicha(x, ev.currentTarget) }, [
              criar('span', { class: 'barra-nome', text: x.nome }),
              criar('span', { class: 'barra-trilha' }, [
                criar('span', { class: `barra c-${x.grupo.cor} anima-x`, style: { '--f': x.compras / maior, '--atraso': `${(0.3 + 0.05 * i).toFixed(2)}s` } }),
                criar('span', { class: 'barra-valor', text: compacto(x.compras) }),
              ]),
            ]),
            () => dicaDoFornecedor(x)
          )
        )
      )
    );
  }

  // ------------------------------------------------------------ de onde vem o faturamento (Acompanhamento de Saídas)

  const ENTRA = { grupo: 'entra', cor: 'entra', curto: 'Entra no faturamento' };
  const FICA_FORA = { grupo: 'fora', cor: 'fora', curto: 'Fica fora' };

  function mostrarCfops() {
    const s = estado.modelo.saidas;
    el.cartaoCfop.hidden = !s || !s.cfops || !s.cfops.length;
    if (el.cartaoCfop.hidden) return;
    const marcados = new Set(s.marcados || s.cfops.filter((x) => x.entra).map((x) => x.cfop));
    const lista = s.cfops
      .map((x) => Object.assign({}, x, { lado: marcados.has(x.cfop) ? ENTRA : FICA_FORA }))
      .sort((a, b) => Math.abs(b.valorContabil) - Math.abs(a.valorContabil));
    const entram = lista.filter((x) => x.lado === ENTRA);
    const fat = entram.reduce((a, x) => a + x.valorContabil, 0);
    const fora = entram.reduce((a, x) => a + x.foraDaBase, 0);
    const n = lista.length;
    el.subCfop.textContent =
      `Do Acompanhamento de Saídas: ${plural(n, 'CFOP', 'CFOPs')}, ${entram.length === n ? (n === 1 ? 'que entra' : 'todos entram') : `${numero(entram.length)} ${entram.length === 1 ? 'entra' : 'entram'}`} no faturamento ` +
      `(${dinheiro(fat)}), com ${dinheiro(fora)} de ICMS, IPI e ISS que saem da base.`;
    const lados = [ENTRA, FICA_FORA].filter((l) => lista.some((x) => x.lado === l));
    el.legendaCfop.replaceChildren(...(lados.length > 1 ? lados.map((l) => criar('span', null, [amostra(l), l.curto])) : []));
    el.legendaCfop.hidden = lados.length < 2;
    const maior = Math.abs(lista[0].valorContabil) || 1;
    el.cfops.replaceChildren(
      criar(
        'div',
        { class: 'barras' },
        lista.map((x, i) =>
          comDica(
            criar('div', { class: 'barra-linha', tabindex: '0', role: 'img', 'aria-label': `CFOP ${x.cfop}, ${x.nome}: ${dinheiro(x.valorContabil)}. ${x.lado.curto}` }, [
              criar('span', { class: 'barra-nome', text: `${x.cfop} · ${x.nome}` }),
              criar('span', { class: 'barra-trilha' }, [
                criar('span', { class: `barra c-${x.lado.cor} anima-x`, style: { '--f': Math.abs(x.valorContabil) / maior, '--atraso': `${(0.3 + 0.06 * i).toFixed(2)}s` } }),
                criar('span', { class: 'barra-valor', text: compacto(x.valorContabil) }),
              ]),
            ]),
            {
              nome: `CFOP ${x.cfop}: ${x.nome}`,
              valor: dinheiro(x.valorContabil),
              linhas: [
                [x.lado.curto, '', x.lado],
                ['ICMS, IPI e ISS', dinheiro(x.foraDaBase)],
                ['Base da CBS e do IBS', dinheiro(x.valorContabil - x.foraDaBase)],
              ].concat(x.motivo ? [[x.motivo, '']] : []),
            }
          )
        )
      )
    );
  }

  // ------------------------------------------------------------ faturamento por mês (Demonstrativo de Faturamento)

  const MES_CURTO = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const variacao = (v) => `${v >= 0 ? '+' : '−'}${numero(Math.abs(v) * 100, 1)}%`;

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

  function tabelaSimples(titulo, cabecalho, linhas, rodape) {
    const th = (t, i) => criar('th', { scope: 'col', class: i ? 'valor' : null, text: t });
    const linha = (l) => criar('tr', null, l.map((v, i) => (i ? criar('td', { class: 'valor', text: v }) : criar('th', { scope: 'row', text: v }))));
    return criar('div', { class: 'tabela-rolagem tabela-grafico', tabindex: '0', role: 'region', 'aria-label': titulo }, [
      criar('table', null, [criar('thead', null, criar('tr', null, cabecalho.map(th))), criar('tbody', null, linhas.map(linha)), rodape ? criar('tfoot', null, linha(rodape)) : null]),
    ]);
  }

  function mostrarMeses() {
    const m = estado.modelo;
    const f = m.fat;
    el.cartaoMeses.hidden = !f || !f.meses || !f.meses.length;
    if (el.cartaoMeses.hidden) return;
    const meses = f.meses;
    const soma = meses.reduce((s, x) => s + x.total, 0);
    const media = soma / meses.length;
    const aliq = m.p.aliquota || 0;
    const usado = m.p.faturamento;
    const digitado = usado != null && Math.abs(usado - f.total) >= 0.005;
    el.subMeses.textContent =
      `Do Demonstrativo de Faturamento: total de ${dinheiro(f.total)}, em média ${dinheiro(media)} por mês.` +
      (digitado ? ` Na conta do imposto entrou o faturamento ${m.saidas ? 'do Acompanhamento de Saídas' : 'digitado'}, ${dinheiro(usado)}.` : '');

    const anos = new Set(meses.map((x) => x.ano).filter(Boolean));
    const curto = (x) => (anos.size > 1 && x.ano ? `${MES_CURTO[x.numero - 1]}/${String(x.ano).slice(-2)}` : MES_CURTO[x.numero - 1]);
    const longo = (x) => (x.ano ? `${x.mes} de ${x.ano}` : x.mes);
    const imposto = (v) => centavos((v * aliq) / 100);

    if (estado.tabelaMeses) {
      el.meses.replaceChildren(
        tabelaSimples(
          'Faturamento por mês',
          ['Mês', 'Saídas', 'Serviços', 'Outros', 'Total', `CBS e IBS (${decimal(aliq)}%)`],
          meses.map((x) => [longo(x), dinheiro(x.saidas), dinheiro(x.servicos), dinheiro(x.outros), dinheiro(x.total), dinheiro(imposto(x.total))]),
          ['Totais', dinheiro(f.totais.saidas), dinheiro(f.totais.servicos), dinheiro(f.totais.outros), dinheiro(f.total), dinheiro(imposto(f.total))]
        )
      );
      el.meses._largura = null;
      return;
    }

    const area = el.meses;
    const W = Math.max(280, Math.round(area.clientWidth));
    const estreito = W < 520;
    const H = estreito ? 230 : 260;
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
        { class: 'passo c-fat', tabindex: '0', role: 'img', 'aria-label': `${longo(x)}: ${dinheiro(x.total)}`, style: `--atraso:${(0.2 + i * 0.06).toFixed(2)}s` },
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
      svg('line', { class: 'linha-media anima-surgir', x1: mg.l, x2: W - mg.r + 4, y1: yMedia, y2: yMedia, style: '--atraso:1s' }),
      svg('text', { class: 'media-texto anima-surgir', x: W - mg.r + 8, y: yMedia - 3, style: '--atraso:1s' }, [
        svg('tspan', { x: W - mg.r + 8, text: 'Média' }),
        svg('tspan', { x: W - mg.r + 8, dy: 14, class: 'media-valor', text: semR(compacto(media)) }),
      ]),
    ];
    area.replaceChildren(
      svg(
        'svg',
        { class: `grafico-svg${estreito ? ' estreito' : ''}`, viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'group', 'aria-label': 'Faturamento por mês' },
        [].concat(grade, [svg('line', { class: 'linha-base', x1: mg.l, x2: W - mg.r, y1: y(0), y2: y(0) })], colunas, referencia)
      )
    );
    area._largura = W;
  }

  el.tabelaMeses.addEventListener('click', () => {
    estado.tabelaMeses = !estado.tabelaMeses;
    el.tabelaMeses.setAttribute('aria-pressed', String(estado.tabelaMeses));
    el.tabelaMeses.textContent = estado.tabelaMeses ? 'Ver gráfico' : 'Ver tabela';
    if (estado.modelo) mostrarMeses();
  });

  // ------------------------------------------------------------ ficha do fornecedor

  let voltarPara = null;

  function abrirFicha(x, origem) {
    const m = estado.modelo;
    const l = x.linha;
    const g = x.grupo;
    voltarPara = origem || null;
    esconderDica();
    el.fichaGrupo.replaceChildren(amostra(g), g.curto);
    el.fichaNome.textContent = x.nome;
    el.fichaCnpj.textContent = l.cnpj ? `CNPJ ${l.cnpj}`.replace('CNPJ Vários', 'CNPJs: vários') : 'Sem CNPJ no Acompanhamento de Entradas';

    const numeroFicha = (rotulo, valor, destaque) => criar('div', { class: `ficha-numero${destaque ? ' destaque' : ''}` }, [criar('span', { text: rotulo }), criar('strong', { text: valor })]);
    const corpo = [
      criar('div', { class: 'ficha-numeros' }, [numeroFicha('Compras no período', dinheiro(x.compras), true), numeroFicha('Crédito de CBS e IBS', dinheiro(x.credito)), numeroFicha('Parte das compras', porcento(parte(x.compras, m.total.compras)))]),
      criar('p', { class: 'ficha-texto', text: x.posicao === 1 ? `É o maior fornecedor do período, entre ${numero(m.itens.length)}.` : `É o ${numero(x.posicao)}º maior fornecedor do período, entre ${numero(m.itens.length)}.` }),
      criar('p', { class: 'ficha-texto' }, [criar('strong', { text: `${g.curto}: ` }), `${textoRegra(g, m.p).toLowerCase()}. ${g.sobre}`]),
    ];

    // O resto (base, tributos das notas, colunas do relatório) fica guardado em "Mais detalhes".
    const detalhes = [['Base da CBS e do IBS', dinheiro(x.base)]];
    for (const t of (l.ordem || []).filter((t) => l.tributos && l.tributos[t])) {
      const v = l.tributos[t];
      detalhes.push([t, `${dinheiro(v.valor || 0)}${v.base ? ` (base ${dinheiro(v.base)})` : ''}`]);
    }
    if (l.campos) for (const t of m.cruz.colunas) if (l.campos[t] != null && String(l.campos[t]).trim() !== '') detalhes.push([t, String(l.campos[t])]);
    if (l.nota) detalhes.push(['Nota do cruzamento', l.nota]);
    corpo.push(criar('details', null, [criar('summary', { text: 'Mais detalhes' }), criar('dl', null, detalhes.flatMap(([t, v]) => [criar('dt', { text: t }), criar('dd', { text: v })]))]));

    el.fichaCorpo.replaceChildren(...corpo);
    el.ficha.scrollTop = 0;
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

  // Redesenha o que depende da largura quando a janela muda de tamanho.
  let esperaTamanho = 0;
  const observador = new ResizeObserver(() => {
    clearTimeout(esperaTamanho);
    esperaTamanho = setTimeout(() => {
      if (!estado.modelo) return;
      if (estado.modelo.conta) ajustarCobre();
      if (estado.modelo.fat && !estado.tabelaMeses && el.meses._largura !== Math.max(280, Math.round(el.meses.clientWidth))) mostrarMeses();
    }, 120);
  });
  observador.observe(el.cobre);
  observador.observe(el.meses);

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
