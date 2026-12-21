/*
 * Carregar relatórios prontos (Administração): o relatório de fornecedores que o próprio site gerou volta a ser
 * resultado salvo da empresa, sem consultar nada de novo.
 *
 * - Os resultados vão para o banco da empresa (base_simples e base_receita), no mesmo formato que a consulta grava:
 *   quem entrar nela e consultar esses CNPJs recebe o resultado na hora, em qualquer computador.
 * - Cada linha só entra se, refeita pelo site, der exatamente as mesmas 4 colunas do relatório (Simples, SIMEI, IBS e
 *   CBS). O que não bater, o que estiver vencido e o que a empresa já tiver mais novo ficam de fora (são consultados
 *   de novo quando alguém consultar).
 * - A planilha fica pronta na Consulta em lote e em Entradas e Faturamento da empresa, guardada na conta dela
 *   (guardados.js): abre assim em qualquer computador, para o administrador e para os usuários da empresa.
 *
 * As funções de leitura não usam o navegador: funcionam no Node (module.exports) para poder ser testadas.
 */
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.Importar = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FONTE = 'Relatório importado';
  const DATA_BR = '(\\d{2}\\/\\d{2}\\/\\d{4})';

  /** O trecho da Observação depois do rótulo, até o próximo ";" ('' se não tiver). */
  function trecho(obs, rotulo) {
    const m = new RegExp(`${rotulo}([^;]+)`).exec(obs || '');
    return m ? m[1].trim() : '';
  }

  /**
   * Lê o relatório de fornecedores do site (aba "Consulta completa", com as colunas EMPRESA, CNPJ, as 4 situações e a
   * Observação). Devolve { arquivo, linhas: [{ empresa, cnpjBruto, cnpj, valores: [simples, simei, ibs, cbs], obs,
   * consultadoEm }] } ou lança erro se não for um relatório do site.
   */
  function lerRelatorio(XLSX, dados, N) {
    const wb = XLSX.read(dados, { type: 'array', cellDates: false });
    const acharAba = (nome) => wb.SheetNames.find((n) => N.normalizarCabecalho(n) === nome);
    const nomeAba = acharAba('CONSULTA COMPLETA');
    if (!nomeAba) throw new Error('Não é um relatório de fornecedores do site: falta a aba “Consulta completa”.');
    const matriz = XLSX.utils.sheet_to_json(wb.Sheets[nomeAba], { header: 1, raw: true, defval: '' });
    const esperado = N.COLUNAS_SAIDA.map(N.normalizarCabecalho);
    let cab = -1;
    let indices = [];
    for (let r = 0; r < Math.min(matriz.length, 10) && cab < 0; r++) {
      const linha = (matriz[r] || []).map((v) => N.normalizarCabecalho(v));
      indices = esperado.map((t) => linha.indexOf(t));
      if (indices.every((i) => i >= 0)) cab = r;
    }
    if (cab < 0) throw new Error('A aba “Consulta completa” não tem as colunas do relatório do site.');

    const linhas = [];
    for (let r = cab + 1; r < matriz.length; r++) {
      const [empresa, cnpjBruto, simples, simei, ibs, cbs, obs] = indices.map((i) => String((matriz[r] || [])[i] == null ? '' : matriz[r][i]).trim());
      if (!empresa && !cnpjBruto) continue;
      const t = N.tratarCnpj(cnpjBruto);
      const data = new RegExp(`Consultado em ${DATA_BR}`).exec(obs);
      linhas.push({
        empresa,
        cnpjBruto,
        cnpj: t.valido ? t.cnpj : '',
        valores: [simples, simei, ibs, cbs],
        obs,
        consultadoEm: data ? N.paraISO(data[1]) : '',
      });
    }
    if (!linhas.length) throw new Error('A aba “Consulta completa” está vazia.');

    // O nome da planilha que foi consultada ("Arquivo: X  ·  Gerado em ...  ·  Um fornecedor por CNPJ" no Resumo).
    let arquivo = '';
    const resumo = acharAba('RESUMO');
    if (resumo) {
      for (const linha of XLSX.utils.sheet_to_json(wb.Sheets[resumo], { header: 1, raw: true, defval: '' }).slice(0, 12)) {
        for (const c of linha) {
          const m = /^Arquivo:\s*(.+?)(?:\s+·\s+Gerado em .*)?$/.exec(String(c).trim());
          if (m && !arquivo) arquivo = m[1].trim();
        }
      }
    }
    return { arquivo, linhas };
  }

  /** Data (AAAA-MM-DD) do texto, ou ''. */
  const dataDe = (texto, N) => {
    const m = new RegExp(DATA_BR).exec(texto || '');
    return m ? N.paraISO(m[1]) : '';
  };

  /**
   * O que a consulta do Simples teria gravado para a linha (dados no formato de nucleo.js), tirado das colunas e das
   * notas da Observação (exclusão prevista ou ocorrida, situação cadastral).
   */
  function consultaDaLinha(l, N) {
    const [simples, simei] = l.valores;
    const obs = l.obs;
    const optante = /^optante pelo simples/i.test(simples);
    const mei = /^enquadrado no simei/i.test(simei);
    const regime = (sim, texto, prevista, ocorrida) =>
      sim
        ? { optante: true, desde: dataDe(texto, N), exclusao: dataDe(trecho(obs, prevista), N) }
        : { optante: false, desde: '', exclusao: dataDe(trecho(obs, ocorrida), N) };
    return {
      tipo: 'ok',
      fonte: FONTE,
      falhas: [],
      consultadoEm: l.consultadoEm,
      dados: {
        razaoSocial: l.empresa,
        situacaoCadastral: trecho(obs, 'Situação cadastral: ') || 'ATIVA',
        simples: regime(optante, simples, 'Exclusão do Simples prevista para ', 'Excluída do Simples em '),
        mei: regime(mei, simei, 'Desenquadramento do SIMEI previsto para ', 'Desenquadrada do SIMEI em '),
        eventosRegimeRegular: [],
      },
    };
  }

  /** O que a Verificação Automática (Consulta Optantes) teria gravado para a linha: as colunas de IBS e CBS vêm dela. */
  function receitaDaLinha(l, N) {
    const [simples, simei, ibs, cbs] = l.valores;
    const obs = l.obs;
    const lista = (t) => (t ? t.split(' | ').map((x) => x.trim()).filter(Boolean) : []);
    let eventosRegime = lista(trecho(obs, 'Eventos futuros do IBS\\/CBS: '));
    // "Optante a partir de 01/01/2027" é a situação de hoje "Não optante" com o evento futuro da opção.
    const opcao = (texto) => new RegExp(`^Optante a partir de ${DATA_BR}$`).exec(texto);
    const futuro = (texto) => opcao(texto) || /^Evento futuro: /.test(texto);
    if (!eventosRegime.length && opcao(ibs) && opcao(cbs)) {
      eventosRegime = [`IBS Opção pelo Regime Regular ${opcao(ibs)[1]}`, `CBS Opção pelo Regime Regular ${opcao(cbs)[1]}`];
    }
    return N.validarReceita({
      cnpj: l.cnpj,
      em: Date.parse(`${l.consultadoEm}T12:00:00`), // meio-dia do dia da consulta, no horário local
      nome: l.empresa,
      simples,
      simei,
      ibs: futuro(ibs) ? 'Não optante' : ibs,
      cbs: futuro(cbs) ? 'Não optante' : cbs,
      eventosLidos: !/eventos futuros do IBS\/CBS não apareceram/i.test(obs),
      eventosRegime,
      eventosOutros: lista(trecho(obs, 'Outros eventos futuros: ')),
    });
  }

  /** As 4 colunas que o site mostraria com esta consulta (e o resultado da Receita da empresa, se houver). */
  function colunas(consulta, receita, N, hoje) {
    const r = N.montarResultado(receita ? Object.assign({}, consulta, { receita }) : consulta, hoje);
    return [r.simples, r.simei, r.ibs, r.cbs].join('\n');
  }

  /**
   * Monta o que vai para o banco: { simples: Map cnpj → consulta, receitas: Map raiz → resultado da Receita,
   * semResultado, naoBate }. Só entra o que, refeito, dá as mesmas 4 colunas do relatório.
   */
  function montar(relatorio, N, hoje) {
    const dia = hoje || N.hojeISO();
    const candidatos = [];
    const receitas = new Map();
    let semResultado = 0;
    for (const l of relatorio.linhas) {
      const [simples] = l.valores;
      if (!l.cnpj || !l.consultadoEm || !/^(optante|n[ãa]o optante) pelo simples/i.test(simples)) {
        if (l.cnpj) semResultado++; // falha, não encontrado ou sem data: fica para consultar
        continue;
      }
      const consulta = consultaDaLinha(l, N);
      const esperado = l.valores.join('\n');
      let receita = null;
      if (colunas(consulta, null, N, dia) !== esperado) {
        receita = receitaDaLinha(l, N); // o IBS e a CBS vieram da Verificação Automática
        const raiz = N.raizCnpj(l.cnpj);
        const atual = receitas.get(raiz);
        if (receita && (!atual || atual.em < receita.em)) receitas.set(raiz, receita);
      }
      candidatos.push({ l, consulta, esperado });
    }
    // O resultado da Receita vale para a empresa toda (matriz e filiais): confere cada linha com o da raiz dela.
    const simples = new Map();
    let naoBate = 0;
    for (const { l, consulta, esperado } of candidatos) {
      if (colunas(consulta, receitas.get(N.raizCnpj(l.cnpj)) || null, N, dia) === esperado) simples.set(l.cnpj, consulta);
      else naoBate++;
    }
    // Receita sem nenhuma linha que bata com ela não entra.
    for (const raiz of [...receitas.keys()]) if (![...simples.keys()].some((c) => N.raizCnpj(c) === raiz)) receitas.delete(raiz);
    return { simples, receitas, semResultado, naoBate };
  }

  /** Planilha simples (EMPRESA, CNPJ) com as linhas do relatório, para a Consulta em lote da empresa. */
  function planilha(XLSX, relatorio) {
    const ws = XLSX.utils.aoa_to_sheet([['EMPRESA', 'CNPJ'], ...relatorio.linhas.map((l) => [l.empresa, l.cnpjBruto])]);
    ws['!cols'] = [{ wch: 50 }, { wch: 20 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Fornecedores');
    return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
  }

  /** A empresa cujo nome (ou CNPJ) aparece no nome do arquivo, se for uma só. '' se não der para saber. */
  function sugerirEmpresa(textos, empresas, N) {
    const alvo = ` ${N.normalizarCabecalho(textos.join(' '))} `;
    const digitos = textos.join(' ').replace(/\D/g, '');
    const achadas = empresas.filter((e) => {
      const nome = N.normalizarCabecalho(e.nome);
      return (nome.length >= 4 && alvo.includes(` ${nome} `)) || (e.cnpj && /^\d{14}$/.test(e.cnpj) && digitos.includes(e.cnpj));
    });
    return achadas.length === 1 ? achadas[0].id : '';
  }

  async function enviar(sb, tabela, linhas, conflito) {
    for (let i = 0; i < linhas.length; i += 200) {
      const { error } = await sb.from(tabela).upsert(linhas.slice(i, i + 200), { onConflict: conflito });
      if (error) {
        if (error.code === '42501') throw new Error('O banco não deixou salvar: rode supabase/8-admin-nas-empresas.sql no Supabase.');
        throw new Error(`O banco recusou os resultados${error.code ? ` (código ${error.code})` : ''}. Tente de novo.`);
      }
    }
  }

  /**
   * Carrega o relatório na empresa: resultados no banco (o que a empresa já tiver mais novo fica) e, se `guardados`
   * vier, a planilha pronta na conta da empresa. Devolve as contagens para mostrar
   * (guardado: 'conta', 'navegador' = só neste navegador, ou '' = não coube).
   * o: { sb, empresaId, relatorio, bytes (o relatório), nome, XLSX, B, N, guardados }
   */
  async function carregar(o) {
    const { sb, empresaId, relatorio, B, N } = o;
    const m = montar(relatorio, N);
    const base = await B.abrir({ sb, empresaId, validarReceita: N.validarReceita });
    if (!(await base.carregar([...m.simples.keys()]))) throw new Error('Não deu para ler os resultados que a empresa já tem. Tente de novo.');
    const hoje = B.diaISO(Date.now());
    const agora = new Date().toISOString();
    const linhasSimples = [];
    const linhasReceita = [];
    let vencidos = 0;
    let maisNovos = 0;
    for (const [cnpj, c] of m.simples) {
      if (!(base.venceSimples(c.consultadoEm) > hoje)) {
        vencidos++;
        continue;
      }
      const atual = base.lerConsulta(cnpj);
      if (atual && atual.consultadoEm >= c.consultadoEm) {
        maisNovos++;
        continue;
      }
      linhasSimples.push({ empresa_id: empresaId, cnpj, fonte: c.fonte, dados: c.dados, consultado_em: c.consultadoEm, gravado_em: agora });
    }
    for (const [raiz, r] of m.receitas) {
      if (!base.receitaVale(r)) continue;
      const atual = base.lerReceita(raiz);
      if (atual && atual.em >= r.em) continue;
      linhasReceita.push({ empresa_id: empresaId, raiz, dados: r, consultado_em: new Date(r.em).toISOString(), gravado_em: agora });
    }
    await enviar(sb, 'base_simples', linhasSimples, 'empresa_id,cnpj');
    await enviar(sb, 'base_receita', linhasReceita, 'empresa_id,raiz');

    let guardado = '';
    if (o.guardados) {
      const nome = o.nome || relatorio.arquivo || 'Fornecedores';
      const a = await o.guardados.gravar('consulta', { nome, bytes: planilha(o.XLSX, relatorio), digitados: [], consultou: true });
      const b = await o.guardados.gravar('relatorio-consulta', { bytes: o.bytes, arquivo: nome });
      if (a && b) guardado = a.nuvem && b.nuvem ? 'conta' : 'navegador';
    }
    return {
      fornecedores: relatorio.linhas.length,
      salvos: linhasSimples.length,
      receita: linhasReceita.length,
      maisNovos,
      vencidos,
      naoBate: m.naoBate,
      semResultado: m.semResultado,
      guardado,
    };
  }

  return { FONTE, lerRelatorio, consultaDaLinha, receitaDaLinha, montar, planilha, sugerirEmpresa, carregar };
});
