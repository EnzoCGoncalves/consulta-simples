/*
 * Resultados salvos e fornecedores da empresa, no servidor (Supabase). Cada empresa só vê os seus.
 * Um resultado vale até a próxima data de vencimento depois do dia em que foi consultado
 * (as datas ficam na Administração; ex.: consultado em 15/12 → vale até 01/02, se 01/02 for uma delas).
 * As funções de data não usam o navegador: funcionam no Node (module.exports) para poder ser testadas.
 */
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.Base = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Datas padrão (mês-dia), iguais às do banco. */
  const PADRAO = { simples: ['02-01', '04-01', '10-01'], receita: ['04-01', '10-01'] };
  /**
   * Clique automático no Consultar da Verificação Semi-Manual (Administração), igual ao padrão do banco.
   * atraso em segundos; x e y em pixels na página da Receita dentro da janela (o meio do botão em telas de computador).
   */
  const PADRAO_CLIQUE = { ligado: true, atraso: 2, x: 117, y: 162 };
  const LIMITES_CLIQUE = { atraso: [1, 30], x: [0, 2000], y: [0, 2000] };
  const DIAS_NO_MES = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // 29/02 não: não existe todo ano

  const doisDigitos = (n) => String(n).padStart(2, '0');

  /** Dia local (AAAA-MM-DD) de um instante em milissegundos. */
  function diaISO(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
  }

  /** Lista válida de datas mês-dia, como vem do banco. */
  function datasValidas(lista) {
    return (
      Array.isArray(lista) &&
      lista.length > 0 &&
      lista.every((md) => {
        const m = /^(\d{2})-(\d{2})$/.exec(md);
        return m && Number(m[2]) >= 1 && Number(m[2]) <= (DIAS_NO_MES[Number(m[1]) - 1] || 0);
      })
    );
  }

  /** Primeira data de vencimento DEPOIS do dia (AAAA-MM-DD). Consultado no próprio dia do vencimento vale até a próxima. */
  function proximoVencimento(dia, datas) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia || '') || !datasValidas(datas)) return '';
    const ano = Number(dia.slice(0, 4));
    const candidatos = [];
    for (const a of [ano, ano + 1]) for (const md of datas) candidatos.push(`${a}-${md}`);
    return candidatos.filter((d) => d > dia).sort()[0];
  }

  /** Última data de vencimento até o dia (inclusive). O que foi consultado nela ou depois ainda vale. */
  function ultimoVencimento(dia, datas) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia || '') || !datasValidas(datas)) return '';
    const ano = Number(dia.slice(0, 4));
    const candidatos = [];
    for (const a of [ano - 1, ano]) for (const md of datas) candidatos.push(`${a}-${md}`);
    return candidatos.filter((d) => d <= dia).sort().pop();
  }

  /** "01/02, 01/04 e 01/10" (ou "1/4; 1/10") → ['02-01', '04-01', '10-01']. Lança erro com a explicação. */
  function lerDatas(texto) {
    const partes = String(texto == null ? '' : texto)
      .split(/[\s,;]+|\be\b/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (!partes.length) throw new Error('Informe pelo menos uma data, no formato dia/mês (ex.: 01/04).');
    if (partes.length > 12) throw new Error('Use no máximo 12 datas.');
    const datas = new Set();
    for (const p of partes) {
      const m = /^(\d{1,2})\/(\d{1,2})$/.exec(p);
      const dia = m ? Number(m[1]) : 0;
      const mes = m ? Number(m[2]) : 0;
      if (!m || dia < 1 || dia > (DIAS_NO_MES[mes - 1] || 0)) {
        throw new Error(`Data inválida: “${p}”. Use dia/mês, como 01/04${p === '29/02' ? ' (29/02 não vale: não existe todo ano)' : ''}.`);
      }
      datas.add(`${doisDigitos(mes)}-${doisDigitos(dia)}`);
    }
    return [...datas].sort();
  }

  /** ['02-01', '04-01'] → "01/02, 01/04" */
  const formatarDatas = (lista) => (lista || []).map((md) => `${md.slice(3)}/${md.slice(0, 2)}`).join(', ');

  /** AAAA-MM-DD → DD/MM/AAAA */
  const paraBR = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? `${iso.slice(8)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

  /** Configuração do clique conferida, ou null se algum valor estiver fora dos limites. */
  function cliqueValido(c) {
    if (!c || typeof c.ligado !== 'boolean') return null;
    const num = (v) => (v == null || (typeof v === 'string' && !v.trim()) ? NaN : Number(v)); // vazio não vira 0
    const s = { ligado: c.ligado, atraso: Math.round(num(c.atraso) * 10) / 10, x: num(c.x), y: num(c.y) };
    const dentro = (k) => Number.isFinite(s[k]) && s[k] >= LIMITES_CLIQUE[k][0] && s[k] <= LIMITES_CLIQUE[k][1];
    return dentro('atraso') && dentro('x') && dentro('y') && Number.isInteger(s.x) && Number.isInteger(s.y) ? s : null;
  }

  /** Lê o clique automático do banco. Sem as colunas (7-clique-automatico.sql) ou sem conexão, vale o padrão. */
  async function lerClique(sb) {
    try {
      const { data, error } = await sb.from('configuracao').select('clique_ligado, clique_atraso, clique_x, clique_y').eq('id', 1).maybeSingle();
      const c = !error && data && cliqueValido({ ligado: data.clique_ligado, atraso: data.clique_atraso, x: data.clique_x, y: data.clique_y });
      if (c) return { clique: c, doBanco: true };
    } catch (e) {
      // sem o banco, vale o padrão
    }
    return { clique: Object.assign({}, PADRAO_CLIQUE), doBanco: false };
  }

  /**
   * Abre a base da empresa: lê as datas de vencimento e devolve as funções de leitura e gravação.
   * o: { sb (cliente Supabase), empresaId, validarReceita, aoFalhar(tipo, erro), agora }
   */
  async function abrir(o) {
    const sb = o.sb;
    const empresaId = o.empresaId;
    const agora = o.agora || (() => Date.now());
    const validarReceita = o.validarReceita || ((d) => d);
    const aoFalhar = o.aoFalhar || function () {};
    const datas = { simples: PADRAO.simples, receita: PADRAO.receita };
    try {
      const { data } = await sb.from('configuracao').select('vencimentos_simples, vencimentos_receita').eq('id', 1).maybeSingle();
      if (data && datasValidas(data.vencimentos_simples)) datas.simples = data.vencimentos_simples;
      if (data && datasValidas(data.vencimentos_receita)) datas.receita = data.vencimentos_receita;
    } catch (e) {
      // sem as datas do banco, valem as padrão
    }

    const simples = new Map(); // cnpj → { fonte, dados, consultadoEm }
    const receita = new Map(); // raiz → dados da Consulta Optantes (com em = instante da consulta)
    const hoje = () => diaISO(agora());
    /** Data de vencimento, se ainda não venceu; senão ''. */
    const vale = (dia, lista) => {
      const v = proximoVencimento(dia, lista);
      return v && hoje() < v ? v : '';
    };

    async function buscar(tabela, campo, valores, colunas) {
      const linhas = [];
      for (let i = 0; i < valores.length; i += 100) {
        const { data, error } = await sb.from(tabela).select(colunas).eq('empresa_id', empresaId).in(campo, valores.slice(i, i + 100));
        if (error) throw error;
        linhas.push(...data);
      }
      return linhas;
    }

    // Gravação em lotes: uma planilha grande não vira milhares de pedidos ao servidor.
    const CONFLITO = { base_simples: 'empresa_id,cnpj', base_receita: 'empresa_id,raiz' };
    const fila = { base_simples: new Map(), base_receita: new Map() };
    let relogio = null;
    let enviando = Promise.resolve(true);
    let pendentes = 0;

    async function enviar(tabela, linhas) {
      for (let i = 0; i < linhas.length; i += 200) {
        const { error } = await sb.from(tabela).upsert(linhas.slice(i, i + 200), { onConflict: CONFLITO[tabela] });
        if (error) throw error;
      }
    }

    /** Manda o que estiver na fila. Devolve false se o servidor recusou. */
    function descarregar() {
      clearTimeout(relogio);
      relogio = null;
      const lotes = [];
      for (const tabela of Object.keys(fila)) {
        if (fila[tabela].size) lotes.push([tabela, [...fila[tabela].values()]]);
        fila[tabela].clear();
      }
      if (!lotes.length) return enviando;
      const n = lotes.reduce((s, l) => s + l[1].length, 0);
      pendentes += n;
      enviando = enviando.then(async () => {
        try {
          for (const [tabela, linhas] of lotes) await enviar(tabela, linhas);
          return true;
        } catch (e) {
          aoFalhar('gravar', e);
          return false;
        } finally {
          pendentes -= n;
        }
      });
      return enviando;
    }

    function enfileirar(tabela, chave, linha, agora) {
      // O banco recusa dados com mais de 20 mil bytes (e o lote inteiro iria junto): esse fica só nesta página.
      if (JSON.stringify(linha.dados).length > 9000) return;
      fila[tabela].set(chave, linha);
      if (agora || fila.base_simples.size + fila.base_receita.size >= 50) descarregar();
      else if (!relogio) relogio = setTimeout(descarregar, 1500);
    }

    return {
      datas,

      /** Traz do servidor o que estiver salvo destes CNPJs (e das raízes deles). false se não conseguiu. */
      async carregar(cnpjs) {
        const lista = [...new Set(cnpjs)];
        const raizes = [...new Set(lista.map((c) => c.slice(0, 8)))];
        try {
          const [s, r] = await Promise.all([
            buscar('base_simples', 'cnpj', lista, 'cnpj, fonte, dados, consultado_em'),
            buscar('base_receita', 'raiz', raizes, 'raiz, dados'),
          ]);
          for (const l of s) simples.set(l.cnpj, { fonte: l.fonte, dados: l.dados, consultadoEm: l.consultado_em });
          for (const l of r) receita.set(l.raiz, l.dados);
          return true;
        } catch (e) {
          aoFalhar('ler', e);
          return false;
        }
      },

      /** Consulta do Simples/SIMEI salva e ainda valendo, no formato do consultor; senão null. */
      lerConsulta(cnpj) {
        const e = simples.get(cnpj);
        const venceEm = e ? vale(e.consultadoEm, datas.simples) : '';
        if (!venceEm) return null;
        return { tipo: 'ok', fonte: e.fonte, dados: e.dados, falhas: [], consultadoEm: e.consultadoEm, doCache: true, venceEm };
      },

      /** Só guarda respostas corretas (nunca falha ou "não encontrado"). Vai para o servidor em lotes. */
      gravarConsulta(cnpj, consulta) {
        if (!consulta || consulta.tipo !== 'ok' || !consulta.consultadoEm) return false;
        simples.set(cnpj, { fonte: consulta.fonte, dados: consulta.dados, consultadoEm: consulta.consultadoEm });
        enfileirar('base_simples', cnpj, {
          empresa_id: empresaId,
          cnpj,
          fonte: String(consulta.fonte || '').slice(0, 40),
          dados: consulta.dados,
          consultado_em: consulta.consultadoEm,
          gravado_em: new Date(agora()).toISOString(),
        });
        return true;
      },

      /** Até quando vale uma consulta do Simples feita no dia (AAAA-MM-DD). */
      venceSimples: (dia) => proximoVencimento(dia, datas.simples),

      /** O resultado da Consulta Optantes ainda vale? (r.em = instante da consulta) */
      receitaVale: (r) => !!(r && Number.isFinite(r.em) && vale(diaISO(r.em), datas.receita)),
      venceReceita: (r) => (r && Number.isFinite(r.em) ? proximoVencimento(diaISO(r.em), datas.receita) : ''),

      lerReceita(raizCnpj) {
        const d = receita.get(raizCnpj);
        const r = d ? validarReceita(d) : null;
        return r && vale(diaISO(r.em), datas.receita) ? r : null;
      },

      /** Resultado da Consulta Optantes: vai na hora (cada um custou um captcha). */
      gravarReceita(raizCnpj, dados) {
        receita.set(raizCnpj, dados);
        enfileirar(
          'base_receita',
          raizCnpj,
          { empresa_id: empresaId, raiz: raizCnpj, dados, consultado_em: new Date(dados.em).toISOString(), gravado_em: new Date(agora()).toISOString() },
          true
        );
        return true;
      },

      descarregar,
      /** Ainda tem gravação na fila ou a caminho do servidor? */
      pendente: () => pendentes > 0 || fila.base_simples.size + fila.base_receita.size > 0,

      /** Quantos CNPJs a empresa tem salvos e ainda valendo (null se não deu para contar). */
      async contar() {
        try {
          const desde = ultimoVencimento(hoje(), datas.simples);
          const { count, error } = await sb
            .from('base_simples')
            .select('cnpj', { count: 'exact', head: true })
            .eq('empresa_id', empresaId)
            .gte('consultado_em', desde);
          if (error) throw error;
          return count || 0;
        } catch (e) {
          return null;
        }
      },

      /** Até quando vale o que for consultado hoje. */
      venceHoje: () => proximoVencimento(hoje(), datas.simples),

      /** Apaga todos os resultados salvos da empresa (a lista de fornecedores fica). */
      async limpar() {
        await descarregar();
        for (const tabela of ['base_simples', 'base_receita']) {
          const { error } = await sb.from(tabela).delete().eq('empresa_id', empresaId);
          if (error) throw error;
        }
        simples.clear();
        receita.clear();
      },

      // ---------------------------------------------------------- fornecedores

      async listarFornecedores() {
        const todos = [];
        for (let de = 0; ; de += 1000) {
          const { data, error } = await sb
            .from('fornecedores')
            .select('cnpj, nome')
            .eq('empresa_id', empresaId)
            .order('nome')
            .order('cnpj')
            .range(de, de + 999);
          if (error) throw error;
          todos.push(...data);
          if (data.length < 1000) return todos;
        }
      },

      /** Acrescenta à lista; quem já estiver nela fica como está. */
      async adicionarFornecedores(lista) {
        for (let i = 0; i < lista.length; i += 500) {
          const linhas = lista.slice(i, i + 500).map((f) => ({ empresa_id: empresaId, cnpj: f.cnpj, nome: String(f.nome || '').trim().slice(0, 200) }));
          const { error } = await sb.from('fornecedores').upsert(linhas, { onConflict: 'empresa_id,cnpj', ignoreDuplicates: true });
          if (error) throw error;
        }
      },

      /** Põe o nome em quem entrou na lista sem nome (não troca nome que alguém digitou). */
      async nomearFornecedor(cnpj, nome) {
        const { error } = await sb
          .from('fornecedores')
          .update({ nome: String(nome || '').trim().slice(0, 200) })
          .eq('empresa_id', empresaId)
          .eq('cnpj', cnpj)
          .eq('nome', '');
        if (error) throw error;
      },

      async removerFornecedor(cnpj) {
        const { error } = await sb.from('fornecedores').delete().eq('empresa_id', empresaId).eq('cnpj', cnpj);
        if (error) throw error;
      },
    };
  }

  return {
    PADRAO,
    PADRAO_CLIQUE,
    LIMITES_CLIQUE,
    diaISO,
    datasValidas,
    proximoVencimento,
    ultimoVencimento,
    lerDatas,
    formatarDatas,
    paraBR,
    cliqueValido,
    lerClique,
    abrir,
  };
});
