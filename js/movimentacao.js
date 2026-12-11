/*
 * Página Entradas e Faturamento (movimentacao.html): recebe o relatório de fornecedores e o Acompanhamento de Entradas,
 * mostra o cruzamento e baixa a planilha. A lógica fica em entradas.js; tudo roda no navegador.
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const E = window.Entradas;
  const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const SIMPLES = 'Situação no Simples Nacional';

  const el = {
    zonaForn: $('zonaForn'),
    arquivoForn: $('arquivoForn'),
    statusForn: $('statusForn'),
    zonaEnt: $('zonaEnt'),
    arquivoEnt: $('arquivoEnt'),
    statusEnt: $('statusEnt'),
    erro: $('erro'),
    limpar: $('limpar'),
    cartao: $('cartaoResultado'),
    contagem: $('contagem'),
    confere: $('confere'),
    grupos: $('grupos'),
    baixar: $('baixar'),
    corpo: $('corpo'),
  };

  const estado = { fornecedores: null, entradas: null, nomeForn: '', nomeEnt: '', cruz: null, filtro: '' };
  const numero = (n) => n.toLocaleString('pt-BR');

  function mostrarErro(msg) {
    el.erro.textContent = msg || '';
    el.erro.hidden = !msg;
  }

  const alvo = (tipo) => (tipo === 'entradas' ? el.statusEnt : el.statusForn);
  function status(tipo, classe, msg) {
    alvo(tipo).textContent = msg;
    alvo(tipo).dataset.tipo = classe;
    (tipo === 'entradas' ? el.zonaEnt : el.zonaForn).classList.toggle('pronta', classe === 'ok');
  }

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
        } else {
          const x = r.fornecedores;
          estado.fornecedores = x;
          estado.nomeForn = arquivo.name;
          status('fornecedores', 'ok', `${arquivo.name}: ${numero(x.fornecedores.length)} fornecedores com CNPJ (aba “${x.aba}”).`);
        }
      } catch (e) {
        status(onde, ...antes);
        erros.push(`${arquivo.name}: ${e && e.message ? e.message : e}`);
      }
    }
    mostrarErro(erros.join('\n'));
    atualizar();
  }

  /** Tira os dois arquivos e o resultado, para começar de novo com outros. */
  function limpar() {
    Object.assign(estado, { fornecedores: null, entradas: null, nomeForn: '', nomeEnt: '', cruz: null, filtro: '' });
    status('fornecedores', '', '');
    status('entradas', '', '');
    mostrarErro('');
    el.corpo.replaceChildren();
    el.grupos.replaceChildren();
    atualizar();
    el.arquivoForn.focus();
  }

  function atualizar() {
    el.limpar.hidden = !estado.fornecedores && !estado.entradas;
    estado.cruz = null;
    if (!estado.fornecedores || !estado.entradas) {
      el.cartao.hidden = true;
      return;
    }
    try {
      estado.cruz = E.cruzar(estado.entradas, estado.fornecedores);
    } catch (e) {
      mostrarErro(`Não deu para cruzar as planilhas: ${e && e.message ? e.message : e}`);
      el.cartao.hidden = true;
      return;
    }
    estado.filtro = '';
    mostrar();
    el.cartao.hidden = false;
  }

  function mostrar() {
    const c = estado.cruz;
    const varios = c.nomesComVarios ? ` (${numero(c.nomesComVarios)} ${c.nomesComVarios === 1 ? 'nome tem' : 'nomes têm'} mais de um CNPJ)` : '';
    el.contagem.textContent = `${numero(c.linhas.length)} com CNPJ${varios}`;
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

    el.grupos.replaceChildren(
      ...c.resumo.map((x) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'rel-grupo';
        b.setAttribute('aria-pressed', String(estado.filtro === x.classe));
        const nome = document.createElement('span');
        nome.textContent = x.classe;
        const qtd = document.createElement('strong');
        qtd.textContent = numero(x.fornecedores);
        const valor = document.createElement('small');
        valor.textContent = E.dinheiro(x.valor);
        b.append(nome, qtd, valor);
        b.addEventListener('click', () => {
          estado.filtro = estado.filtro === x.classe ? '' : x.classe;
          mostrar();
        });
        return b;
      })
    );

    const sem = estado.filtro === E.SEM_CNPJ;
    const classe = (l) => (c.tituloClasse ? String(l.campos[c.tituloClasse] || '') : '');
    const lista = sem ? c.semCnpj : c.linhas.filter((l) => !estado.filtro || classe(l) === estado.filtro);
    const td = (texto, css) => {
      const x = document.createElement('td');
      x.textContent = texto == null ? '' : String(texto);
      if (css) x.className = css;
      return x;
    };
    el.corpo.replaceChildren(
      ...lista.map((l) => {
        const tr = document.createElement('tr');
        tr.append(
          td(sem ? E.SEM_CNPJ : classe(l)),
          td(l.nome),
          td(l.cnpj, 'cnpj'),
          td(E.dinheiro(l.valorContabil), 'valor'),
          td(l.ordem.join(', ')),
          td(sem ? '' : l.campos[SIMPLES]),
          td(l.nota, 'obs')
        );
        return tr;
      })
    );
    if (!lista.length) {
      const tr = document.createElement('tr');
      const x = td('Nenhum fornecedor aqui.');
      x.colSpan = 7;
      tr.append(x);
      el.corpo.append(tr);
    }
  }

  async function baixar() {
    if (!estado.cruz) return;
    el.baixar.disabled = true;
    mostrarErro('');
    try {
      const hoje = new Date();
      const data = hoje.toLocaleDateString('pt-BR');
      const bytes = await E.gerar(window.JSZip, estado.cruz, { data, arquivoFornecedores: estado.nomeForn, arquivoEntradas: estado.nomeEnt });
      salvarArquivo(bytes, E.nomeArquivo(hoje));
    } catch (e) {
      mostrarErro(`Não deu para gerar a planilha: ${e && e.message ? e.message : e}`);
    } finally {
      el.baixar.disabled = false;
    }
  }

  // Arrastar e soltar nos dois quadros; fora deles, o navegador não abre o arquivo.
  ['dragover', 'drop'].forEach((tipo) => window.addEventListener(tipo, (e) => e.preventDefault()));
  for (const [zona, input, onde] of [
    [el.zonaForn, el.arquivoForn, 'fornecedores'],
    [el.zonaEnt, el.arquivoEnt, 'entradas'],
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
  el.baixar.addEventListener('click', baixar);
  el.limpar.addEventListener('click', limpar);
})();
