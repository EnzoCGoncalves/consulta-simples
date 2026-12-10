/*
 * Renovação automática dos resultados salvos do Simples Nacional e do SIMEI.
 * Consulta de novo os fornecedores (aba Fornecedores) das empresas ativas que nunca deram resultado ou cujo
 * resultado venceu, e grava para cada empresa que tem o CNPJ na lista (consulta uma vez só por CNPJ).
 * Quem chama: a Vercel Cron, de hora em hora (vercel.json), que só trabalha nos dias das datas de vencimento
 * do Simples e SIMEI (Administração); e o botão "Renovar agora" da Administração, em qualquer dia.
 * IBS e CBS ficam de fora: a Consulta Optantes da Receita tem captcha e continua na Verificação Semi-Manual.
 * Fica separado de renovar.js para poder ser testado sem a Vercel e sem o Supabase.
 */
'use strict';

const { createHash, timingSafeEqual } = require('node:crypto');
const N = require('../js/nucleo.js');
const B = require('../js/base.js');
const { ErroAdmin, conferirAmbiente, conferirAdmin } = require('./_admin.js');

const PRAZO_MS = 235000; // depois disso não começa consulta nova
const CORTE_MS = 255000; // e cancela as que estiverem no meio (vercel.json dá 300 s para a função)
const SIMULTANEAS = 3; // como o padrão da página
const PAUSA_MS = 500;
const TRAVA_MS = 6 * 60 * 1000; // outra renovação começou há menos que isso e não terminou: não roda junto
const TENTATIVAS_NO_DIA = 3; // quem falhou isso no dia fica pendente (a página ainda consulta)
const LIMITE_DADOS = 9000; // como em js/base.js: o banco recusa dados grandes
const GUARDAR_DIAS = 60; // registros de renovação mais velhos são apagados
const DIA_MS = 24 * 60 * 60 * 1000;

const FORMATO_DIA = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Dia de Brasília (AAAA-MM-DD) de um instante: o servidor roda em UTC. */
function diaBrasilia(ms) {
  const p = Object.fromEntries(FORMATO_DIA.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Meia-noite de Brasília do dia (o Brasil não tem horário de verão desde 2019). */
const inicioDoDia = (dia) => `${dia}T00:00:00-03:00`;

const semTabela = (e) => !!e && (e.code === '42P01' || e.code === 'PGRST205');

/** Lê todas as linhas, de mil em mil (o limite do Supabase por pedido). */
async function lerTodas(montar) {
  const linhas = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await montar().range(de, de + 999);
    if (error) throw error;
    linhas.push(...data);
    if (data.length < 1000) return linhas;
  }
}

async function lerVencimentos(sb) {
  const { data, error } = await sb.from('configuracao').select('vencimentos_simples').eq('id', 1).maybeSingle();
  if (error) throw error;
  return data && B.datasValidas(data.vencimentos_simples) ? data.vencimentos_simples : B.PADRAO.simples;
}

/** O dia (AAAA-MM-DD) é uma das datas de vencimento (mês-dia)? */
const ehDiaDeRenovar = (dia, datas) => datas.includes(dia.slice(5));

/** Próximo dia de renovação automática: hoje, se for uma das datas; senão a próxima. */
const proximaRenovacao = (dia, datas) => (ehDiaDeRenovar(dia, datas) ? dia : B.proximoVencimento(dia, datas));

/** Empresas não suspensas e dentro do "acesso até". */
async function empresasAtivas(sb, hoje) {
  let empresas;
  try {
    empresas = await lerTodas(() => sb.from('empresas').select('id, ativa, ativa_ate').order('id'));
  } catch (e) {
    if (e.code !== '42703') throw e;
    empresas = await lerTodas(() => sb.from('empresas').select('id, ativa').order('id')); // antes de 5-fase3.sql
  }
  return empresas.filter((e) => e.ativa && (!e.ativa_ate || e.ativa_ate >= hoje)).map((e) => e.id);
}

/**
 * Fornecedores das empresas ativas sem resultado valendo, um item por CNPJ com as empresas que o têm na lista.
 * Os que já tinham resultado (vencido) vêm antes dos que nunca deram resultado, que costumam falhar de novo.
 */
async function levantar(sb, hoje, datas) {
  const desde = B.ultimoVencimento(hoje, datas); // consultado antes disso = vencido
  const porCnpj = new Map();
  for (const empresaId of await empresasAtivas(sb, hoje)) {
    const lista = await lerTodas(() => sb.from('fornecedores').select('cnpj, nome').eq('empresa_id', empresaId).order('cnpj'));
    const salvos = new Map(); // cnpj → dia da consulta salva
    for (let i = 0; i < lista.length; i += 100) {
      const cnpjs = lista.slice(i, i + 100).map((f) => f.cnpj);
      const { data, error } = await sb.from('base_simples').select('cnpj, consultado_em').eq('empresa_id', empresaId).in('cnpj', cnpjs);
      if (error) throw error;
      for (const l of data) salvos.set(l.cnpj, l.consultado_em);
    }
    for (const f of lista) {
      const dia = salvos.get(f.cnpj);
      if (dia && dia >= desde) continue; // ainda vale
      if (!porCnpj.has(f.cnpj)) porCnpj.set(f.cnpj, { cnpj: f.cnpj, vencido: false, empresas: [] });
      const item = porCnpj.get(f.cnpj);
      if (dia) item.vencido = true;
      item.empresas.push({ id: empresaId, nome: f.nome || '' });
    }
  }
  const fila = [...porCnpj.values()].sort((a, b) => b.vencido - a.vencido || (a.cnpj < b.cnpj ? -1 : a.cnpj > b.cnpj ? 1 : 0));
  return { desde, fila };
}

// ------------------------------------------------------------ registro (tabela renovacao, de 6-renovacao.sql)

/**
 * Anota o começo. null = a tabela ainda não existe (roda sem registro e sem trava);
 * { ocupado: true } = outra renovação está rodando agora.
 */
async function abrirRegistro(sb, origem, inicio, hoje) {
  const { data, error } = await sb
    .from('renovacao')
    .select('inicio, fim, falharam')
    .gte('inicio', inicioDoDia(hoje))
    .order('inicio', { ascending: false })
    .limit(200);
  if (error) {
    if (semTabela(error)) return null;
    throw error;
  }
  if (data.some((l) => !l.fim && Date.parse(l.inicio) > inicio - TRAVA_MS)) return { ocupado: true };
  const falhasHoje = new Map(); // cnpj → quantas rodadas de hoje ele falhou
  for (const l of data) for (const c of l.falharam || []) falhasHoje.set(c, (falhasHoje.get(c) || 0) + 1);
  const r = await sb.from('renovacao').insert({ origem, inicio: new Date(inicio).toISOString() }).select('id').single();
  if (r.error) throw r.error;
  return { id: r.data.id, falhasHoje };
}

async function fecharRegistro(sb, registro, resumo, falharam, agora) {
  if (!registro) return;
  const { error } = await sb
    .from('renovacao')
    .update({
      fim: new Date(agora()).toISOString(),
      pendentes: resumo.pendentes,
      renovados: resumo.renovados,
      falhas: resumo.falhas,
      adiados: resumo.adiados,
      faltam: resumo.faltam,
      falharam: falharam.slice(0, 5000),
      erro: resumo.erro ? resumo.erro.slice(0, 500) : null,
    })
    .eq('id', registro.id);
  if (error) console.error('Renovação: registro não atualizado', error);
  const velhos = await sb.from('renovacao').delete().lt('inicio', new Date(agora() - GUARDAR_DIAS * DIA_MS).toISOString());
  if (velhos.error) console.warn('Renovação: registros antigos não apagados', velhos.error);
}

// ------------------------------------------------------------ consulta e gravação

function criarGravacao(sb, agora) {
  const linhas = [];

  async function descarregar() {
    while (linhas.length) {
      const lote = linhas.splice(0, 200);
      const { error } = await sb.from('base_simples').upsert(lote, { onConflict: 'empresa_id,cnpj' });
      if (error) throw error;
    }
  }

  /** Guarda o resultado para cada empresa que tem o CNPJ na lista. false se for grande demais para o banco. */
  async function gravar(item, consulta, hoje) {
    if (JSON.stringify(consulta.dados).length > LIMITE_DADOS) return false;
    const gravadoEm = new Date(agora()).toISOString();
    for (const e of item.empresas) {
      linhas.push({
        empresa_id: e.id,
        cnpj: item.cnpj,
        fonte: String(consulta.fonte || '').slice(0, 40),
        dados: consulta.dados,
        consultado_em: hoje,
        gravado_em: gravadoEm,
      });
    }
    if (linhas.length >= 50) await descarregar();
    // Quem entrou na lista sem nome fica com a razão social (como a página faz depois de consultar).
    const nome = String(consulta.dados.razaoSocial || '').trim().replace(/\s+/g, ' ').slice(0, 200);
    for (const e of item.empresas) {
      if (e.nome || !nome) continue;
      const { error } = await sb.from('fornecedores').update({ nome }).eq('empresa_id', e.id).eq('cnpj', item.cnpj).eq('nome', '');
      if (error) console.warn('Renovação: nome do fornecedor não salvo', error);
    }
    return true;
  }

  return { gravar, descarregar };
}

/** Consulta a fila até acabar ou até o prazo. Devolve quantos CNPJs foram consultados até o fim. */
async function consultarFila(o) {
  const { sb, fila, hoje, agora, dormir, inicio, resumo, falharam } = o;
  const controle = new AbortController();
  const relogio = setTimeout(() => controle.abort(), Math.max(0, inicio + o.corteMs - agora()));
  const consultor = N.criarConsultor({ fetch: o.fetch, esperar: dormir, agora });
  const gravacao = criarGravacao(sb, agora);
  let limite = SIMULTANEAS;
  let proximo = 0;
  let feitos = 0;
  let erroGravacao = null;
  // A API pediu calma (erro 429): passa a consultar uma por vez, como a página.
  const avisar = (ev) => {
    if (ev.tipo === 'nova_tentativa' && ev.limite && ev.api !== 'CNPJá') limite = 1;
  };

  async function trabalhador(id) {
    while (proximo < fila.length && id < limite && agora() - inicio < o.prazoMs && !controle.signal.aborted) {
      const item = fila[proximo++];
      let consulta;
      try {
        consulta = await consultor.consultar(item.cnpj, { signal: controle.signal, avisar });
      } catch (e) {
        if (e && e.name === 'AbortError') return; // acabou o tempo: fica para a próxima
        consulta = { tipo: 'falha' };
      }
      feitos++;
      try {
        if (consulta.tipo === 'ok' && (await gravacao.gravar(item, consulta, hoje))) resumo.renovados++;
        else {
          resumo.falhas++;
          falharam.push(item.cnpj);
        }
      } catch (e) {
        erroGravacao = erroGravacao || e;
        controle.abort(); // o banco recusou: não adianta continuar consultando
        return;
      }
      if (proximo >= fila.length) return;
      try {
        await dormir(PAUSA_MS, controle.signal);
      } catch (e) {
        return;
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(limite, fila.length) }, (_, i) => trabalhador(i)));
  } finally {
    clearTimeout(relogio);
  }
  if (!erroGravacao) {
    try {
      await gravacao.descarregar();
    } catch (e) {
      erroGravacao = e;
    }
  }
  if (erroGravacao) throw erroGravacao;
  return feitos;
}

function descreverErro(e) {
  if (e && e.code) return `erro no banco de dados (código ${e.code})`;
  return (e && e.message) || 'erro inesperado';
}

/**
 * Uma rodada de renovação. o: { sb, origem ('agendada' | 'manual'), fetch, agora, esperar, prazoMs, corteMs }.
 * Devolve { hoje, pendentes, renovados, falhas, adiados, faltam, erro? }, { ocupado: true } ou, na agendada fora
 * das datas de vencimento, { hoje, foraDaData: true, proxima } sem consultar nada.
 * Quem já falhou hoje vai para o fim da fila; na agendada, depois de 3 falhas no dia, desiste (adiados).
 */
async function renovar(o) {
  const sb = o.sb;
  const agora = o.agora || Date.now;
  const dormir = o.esperar || N.esperar;
  const inicio = agora();
  const hoje = diaBrasilia(inicio);
  const resumo = { hoje, pendentes: 0, renovados: 0, falhas: 0, adiados: 0, faltam: 0 };
  let datas;
  try {
    datas = await lerVencimentos(sb);
  } catch (e) {
    console.error('Renovação automática:', e);
    return Object.assign(resumo, { erro: descreverErro(e) });
  }
  if (o.origem === 'agendada' && !ehDiaDeRenovar(hoje, datas)) return { hoje, foraDaData: true, proxima: proximaRenovacao(hoje, datas) };
  const registro = await abrirRegistro(sb, o.origem, inicio, hoje);
  if (registro && registro.ocupado) return { ocupado: true };
  const falharam = [];
  try {
    const { fila: todos } = await levantar(sb, hoje, datas);
    const falhasHoje = registro ? registro.falhasHoje : new Map();
    const vezes = (i) => falhasHoje.get(i.cnpj) || 0;
    const fila = todos
      .filter((i) => o.origem !== 'agendada' || vezes(i) < TENTATIVAS_NO_DIA)
      .sort((a, b) => vezes(a) - vezes(b)); // estável: quem não falhou vem antes, na ordem de levantar()
    resumo.pendentes = todos.length;
    resumo.adiados = todos.length - fila.length;
    resumo.faltam = fila.length;
    if (fila.length) {
      const feitos = await consultarFila({
        sb,
        fila,
        hoje,
        agora,
        dormir,
        inicio,
        resumo,
        falharam,
        fetch: o.fetch,
        prazoMs: o.prazoMs || PRAZO_MS,
        corteMs: o.corteMs || CORTE_MS,
      });
      resumo.faltam = fila.length - feitos;
    }
  } catch (e) {
    console.error('Renovação automática:', e);
    resumo.erro = descreverErro(e);
  } finally {
    await fecharRegistro(sb, registro, resumo, falharam, agora);
  }
  return resumo;
}

// ------------------------------------------------------------ rota

/** Compara sem vazar pelo tempo de resposta quanto do segredo bateu. */
function segredoConfere(recebido, segredo) {
  if (!segredo) return false;
  const hash = (s) => createHash('sha256').update(String(s)).digest();
  return timingSafeEqual(hash(recebido), hash(segredo));
}

/** opcoes: repassadas a renovar() (para testes: fetch, agora, esperar, prazoMs, corteMs). */
function criarTratador({ criarCliente, ambiente = process.env, opcoes = {} }) {
  return async function tratar(req, res) {
    const responder = (status, corpo) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(corpo));
    };
    try {
      if (req.method !== 'GET' && req.method !== 'POST') {
        res.setHeader('Allow', 'GET, POST');
        throw new ErroAdmin('Use GET ou POST.', 405);
      }
      const { url, chave } = conferirAmbiente(ambiente);
      const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
      const sb = criarCliente(url, chave);
      let origem;
      if (m && segredoConfere(m[1], ambiente.CRON_SECRET)) {
        origem = 'agendada'; // a Vercel Cron manda "Authorization: Bearer <CRON_SECRET>"
      } else if (m && req.method === 'POST') {
        await conferirAdmin(sb, m[1]); // botão "Renovar agora"
        origem = 'manual';
      } else {
        if (!ambiente.CRON_SECRET) console.error('Renovação automática: falta configurar CRON_SECRET na Vercel.');
        throw new ErroAdmin(ambiente.CRON_SECRET ? 'Sem autorização.' : 'Falta configurar CRON_SECRET na Vercel.', 401);
      }
      const r = await renovar(Object.assign({ sb, origem }, opcoes));
      if (r.ocupado) throw new ErroAdmin('Já tem uma renovação em andamento. Espere alguns minutos e confira de novo.', 409);
      responder(r.erro ? 502 : 200, r.erro ? Object.assign({}, r, { erro: `A renovação parou: ${r.erro}. Tente de novo.` }) : r);
    } catch (e) {
      if (e instanceof ErroAdmin) return responder(e.status, { erro: e.message });
      console.error(e);
      responder(500, { erro: 'Erro inesperado no servidor.' });
    }
  };
}

module.exports = { criarTratador, renovar, levantar, diaBrasilia, proximaRenovacao, segredoConfere };
