/*
 * Ações do painel de administração (só o administrador da Foxcont).
 * Roda na Vercel com a chave secreta do Supabase, que nunca vai para o navegador.
 * Fica separado de admin.js para poder ser testado sem o Supabase (arquivos com _ não viram rota na Vercel).
 */
'use strict';

const { randomInt } = require('node:crypto');

const BANIMENTO = '876000h'; // ~100 anos: o Supabase recusa o login e a renovação da sessão
const LETRAS_SENHA = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'; // sem 0/O, 1/l/I
const PESOS_DV1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const PESOS_DV2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const CAMPOS_EMPRESA = 'id, nome, cnpj, ativa, criada_em';

class ErroAdmin extends Error {
  constructor(mensagem, status = 400) {
    super(mensagem);
    this.status = status;
  }
}

/**
 * Senha temporária no formato Abcd-efGh-2345 (~69 bits). A pessoa troca no primeiro acesso.
 * Sempre tem minúscula, maiúscula, número e símbolo (o hífen), como o Supabase exige.
 */
function gerarSenha() {
  for (;;) {
    const grupos = [];
    for (let g = 0; g < 3; g++) {
      let s = '';
      for (let i = 0; i < 4; i++) s += LETRAS_SENHA[randomInt(LETRAS_SENHA.length)];
      grupos.push(s);
    }
    const senha = grupos.join('-');
    if (/[a-z]/.test(senha) && /[A-Z]/.test(senha) && /[0-9]/.test(senha)) return senha;
  }
}

// ------------------------------------------------------------ validação

function texto(valor, campo) {
  const s = typeof valor === 'string' ? valor.trim().replace(/\s+/g, ' ') : '';
  if (s.length < 2 || s.length > 120) throw new ErroAdmin(`${campo}: use de 2 a 120 caracteres.`);
  return s;
}

function email(valor) {
  const s = typeof valor === 'string' ? valor.trim().toLowerCase() : '';
  if (s.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new ErroAdmin('E-mail inválido.');
  return s;
}

function uuid(valor, campo) {
  if (typeof valor !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor)) {
    throw new ErroAdmin(`${campo} inválido.`);
  }
  return valor.toLowerCase();
}

function digitoVerificador(base, pesos) {
  let soma = 0;
  for (let i = 0; i < pesos.length; i++) soma += (base.charCodeAt(i) - 48) * pesos[i];
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

/** Mesma regra de js/nucleo.js, inclusive para o CNPJ alfanumérico. Vazio = sem CNPJ. */
function cnpj(valor) {
  if (valor == null || String(valor).trim() === '') return null;
  const s = String(valor).toUpperCase().replace(/[^0-9A-Z]/g, '');
  const valido =
    /^[0-9A-Z]{12}[0-9]{2}$/.test(s) &&
    !/^(.)\1{13}$/.test(s) &&
    s.slice(12) === `${digitoVerificador(s, PESOS_DV1)}${digitoVerificador(s, PESOS_DV2)}`;
  if (!valido) throw new ErroAdmin('CNPJ inválido. Confira os números ou deixe em branco.');
  return s;
}

/** Último dia de acesso (AAAA-MM-DD). Vazio = sem data para acabar. */
function dataAcesso(valor) {
  if (valor == null || valor === '') return null;
  const m = typeof valor === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor);
  const d = m && new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (!m || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3]) || Number(m[1]) < 2020 || Number(m[1]) > 2100) {
    throw new ErroAdmin('Data de acesso inválida.');
  }
  return valor;
}

const DIAS_NO_MES = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // 29/02 não: não existe todo ano

/** Datas de vencimento (mês-dia, ex.: '04-01'), como em js/base.js. Devolve sem repetição e em ordem. */
function datasMesDia(valor, campo) {
  const lista = Array.isArray(valor) ? valor : [];
  const ok = (md) => {
    const m = typeof md === 'string' && /^(\d{2})-(\d{2})$/.exec(md);
    return !!m && Number(m[2]) >= 1 && Number(m[2]) <= (DIAS_NO_MES[Number(m[1]) - 1] || 0);
  };
  if (!lista.length || lista.length > 12 || !lista.every(ok)) throw new ErroAdmin(`${campo}: informe de 1 a 12 datas válidas (dia/mês).`);
  return [...new Set(lista)].sort();
}

/** Número entre min e max (aceita vírgula). `casas`: 0 = inteiro; 1 = uma casa decimal. */
function numeroEntre(valor, min, max, casas, campo) {
  const n = typeof valor === 'number' ? valor : typeof valor === 'string' && valor.trim() ? Number(valor.trim().replace(',', '.')) : NaN;
  const fator = 10 ** casas;
  if (!Number.isFinite(n) || n < min || n > max || Math.abs(Math.round(n * fator) - n * fator) > 1e-9) {
    throw new ErroAdmin(`${campo}: use ${casas ? `um número com até ${casas} casa decimal` : 'um número inteiro'} de ${min} a ${max}.`);
  }
  return Math.round(n * fator) / fator;
}

/** Clique automático no Consultar (mesmos limites de js/base.js e de 7-clique-automatico.sql). */
function clique(dados) {
  if (typeof dados.ligado !== 'boolean') throw new ErroAdmin('Clique automático: ligado ou desligado inválido.');
  return {
    clique_ligado: dados.ligado,
    clique_atraso: numeroEntre(dados.atraso, 1, 30, 1, 'Atraso'),
    clique_x: numeroEntre(dados.x, 0, 2000, 0, 'Posição X'),
    clique_y: numeroEntre(dados.y, 0, 2000, 0, 'Posição Y'),
  };
}

// ------------------------------------------------------------ erros do Supabase

function erroBanco(e, duplicado) {
  const codigo = (e && e.code) || '';
  if (codigo === '23505' && duplicado) return new ErroAdmin(duplicado, 409);
  console.error('Supabase (banco):', e);
  if (codigo === '42501') {
    return new ErroAdmin('O banco recusou a chave do servidor (código 42501). Rode supabase/3-permissoes.sql no SQL Editor do Supabase.', 502);
  }
  return new ErroAdmin(`Erro no banco de dados${/^[0-9A-Z]{5,8}$/.test(codigo) ? ` (código ${codigo})` : ''}. Tente de novo.`, 502);
}

/** A chave pública no lugar da secreta faz tudo parar com "permissão negada": melhor avisar direto. */
function chavePublica(chave) {
  if (/^sb_publishable_/i.test(chave)) return true;
  try {
    return JSON.parse(Buffer.from(chave.split('.')[1], 'base64url').toString()).role === 'anon';
  } catch (e) {
    return false;
  }
}

function erroAuth(e) {
  const codigo = (e && e.code) || '';
  if (codigo === 'email_exists' || codigo === 'user_already_exists' || /already been registered/i.test((e && e.message) || '')) {
    return new ErroAdmin('Já existe um usuário com este e-mail.', 409);
  }
  if (codigo === 'user_not_found') return new ErroAdmin('Usuário não encontrado.', 404);
  console.error('Supabase (auth):', e);
  return new ErroAdmin('O Supabase recusou a operação. Tente de novo.', 502);
}

// ------------------------------------------------------------ ações

async function buscarEmpresa(sb, id) {
  const { data, error } = await sb.from('empresas').select('id, ativa').eq('id', id).maybeSingle();
  if (error) throw erroBanco(error);
  if (!data) throw new ErroAdmin('Empresa não encontrada.', 404);
  return data;
}

/**
 * Apaga os arquivos que a empresa deixou guardados na conta (Storage, balde "arquivos", pasta <empresa>/<nome>/).
 * Nunca impede a exclusão: sem o balde (9-arquivos-na-conta.sql não rodou) ou se falhar, só ficam para trás.
 */
async function apagarArquivos(sb, empresaId) {
  try {
    const balde = sb.storage.from('arquivos');
    const { data: pastas, error } = await balde.list(empresaId, { limit: 1000 });
    if (error || !pastas) return;
    for (const pasta of pastas) {
      const caminho = `${empresaId}/${pasta.name}`;
      const { data: arquivos, error: e } = await balde.list(caminho, { limit: 1000 });
      if (e || !arquivos || !arquivos.length) continue;
      await balde.remove(arquivos.map((a) => `${caminho}/${a.name}`));
    }
  } catch (e) {
    console.warn('Arquivos da empresa excluída não apagados:', e);
  }
}

async function buscarPerfil(sb, id) {
  const { data, error } = await sb.from('perfis').select('id, email, papel').eq('id', id).maybeSingle();
  if (error) throw erroBanco(error);
  if (!data) throw new ErroAdmin('Usuário não encontrado.', 404);
  return data;
}

/** Suspende (ou libera) o login de todos os usuários da empresa direto no Supabase Auth. */
async function bloquearUsuarios(sb, empresaId, bloquear) {
  const { data, error } = await sb.from('perfis').select('id').eq('empresa_id', empresaId);
  if (error) throw erroBanco(error);
  for (const { id } of data || []) {
    const { error: e } = await sb.auth.admin.updateUserById(id, { ban_duration: bloquear ? BANIMENTO : 'none' });
    if (e) throw erroAuth(e);
  }
}

const ACOES = {
  async criarEmpresa(sb, dados) {
    const linha = { nome: texto(dados.nome, 'Nome da empresa'), cnpj: cnpj(dados.cnpj) };
    const { data, error } = await sb.from('empresas').insert(linha).select(CAMPOS_EMPRESA).single();
    if (error) throw erroBanco(error, 'Já existe uma empresa com este CNPJ.');
    return { empresa: data };
  },

  async editarEmpresa(sb, dados, admin) {
    const id = uuid(dados.id, 'Empresa');
    const mudar = {};
    if ('nome' in dados) mudar.nome = texto(dados.nome, 'Nome da empresa');
    if ('cnpj' in dados) mudar.cnpj = cnpj(dados.cnpj);
    if ('ativa' in dados) {
      if (typeof dados.ativa !== 'boolean') throw new ErroAdmin('Situação inválida.');
      if (!dados.ativa && id === admin.empresaId) throw new ErroAdmin('Não dá para suspender a empresa do administrador.');
      mudar.ativa = dados.ativa;
    }
    if ('ativaAte' in dados) {
      mudar.ativa_ate = dataAcesso(dados.ativaAte);
      if (mudar.ativa_ate && id === admin.empresaId) throw new ErroAdmin('A empresa do administrador não tem data para acabar o acesso.');
    }
    if (!Object.keys(mudar).length) throw new ErroAdmin('Nada para alterar.');
    await buscarEmpresa(sb, id);
    // Primeiro o login, depois a marcação: se falhar no meio, é só repetir.
    if ('ativa' in mudar) await bloquearUsuarios(sb, id, !mudar.ativa);
    const { data, error } = await sb.from('empresas').update(mudar).eq('id', id).select(CAMPOS_EMPRESA).single();
    if (error) {
      if (error.code === '42703') throw new ErroAdmin('Falta a coluna do acesso até. Rode supabase/5-fase3.sql no SQL Editor do Supabase.', 502);
      throw erroBanco(error, 'Já existe uma empresa com este CNPJ.');
    }
    return { empresa: data };
  },

  /**
   * Une a empresa a uma matriz (vira filial dela) ou tira da matriz (matrizId vazio). Só um nível: a matriz não pode
   * ser filial, e uma empresa com filiais não vira filial. A empresa do administrador fica fora dos grupos.
   */
  async definirMatriz(sb, dados, admin) {
    const id = uuid(dados.id, 'Empresa');
    const matrizId = dados.matrizId ? uuid(dados.matrizId, 'Matriz') : null;
    const buscar = async (eid) => {
      const { data, error } = await sb.from('empresas').select('id, nome, matriz_id').eq('id', eid).maybeSingle();
      if (error) {
        if (error.code === '42703') throw new ErroAdmin('Falta a coluna da matriz. Rode supabase/10-matriz-e-filiais.sql no SQL Editor do Supabase.', 502);
        throw erroBanco(error);
      }
      return data;
    };
    const empresa = await buscar(id);
    if (!empresa) throw new ErroAdmin('Empresa não encontrada.', 404);
    if (matrizId) {
      if (matrizId === id) throw new ErroAdmin('Uma empresa não pode ser filial dela mesma.');
      if (id === admin.empresaId) throw new ErroAdmin('A empresa do administrador não pode ser filial.');
      if (matrizId === admin.empresaId) throw new ErroAdmin('A empresa do administrador não pode ser matriz de clientes.');
      const matriz = await buscar(matrizId);
      if (!matriz) throw new ErroAdmin('Matriz não encontrada.', 404);
      if (matriz.matriz_id) throw new ErroAdmin(`${matriz.nome} já é filial de outra empresa: escolha a matriz dela.`);
      const { data: filiais, error: e1 } = await sb.from('empresas').select('id').eq('matriz_id', id).limit(1);
      if (e1) throw erroBanco(e1);
      if ((filiais || []).length) throw new ErroAdmin(`${empresa.nome} é matriz de outras empresas: ela não pode virar filial.`);
      const { data: admins, error: e2 } = await sb.from('perfis').select('id').eq('empresa_id', id).eq('papel', 'admin').limit(1);
      if (e2) throw erroBanco(e2);
      if ((admins || []).length) throw new ErroAdmin('Esta empresa tem um administrador: ela não pode ser filial.');
    }
    const { data, error } = await sb.from('empresas').update({ matriz_id: matrizId }).eq('id', id).select('id, nome, matriz_id').single();
    if (error && error.code === 'P0001') throw new ErroAdmin(error.message, 409); // a regra de um nível só, no banco
    if (error) throw erroBanco(error);
    return { empresa: data };
  },

  /** Apaga a empresa, os usuários, os fornecedores, os resultados salvos (on delete cascade) e os arquivos guardados dela. Não dá para desfazer. */
  async excluirEmpresa(sb, dados, admin) {
    const id = uuid(dados.id, 'Empresa');
    if (id === admin.empresaId) throw new ErroAdmin('Não dá para excluir a empresa do administrador.');
    await buscarEmpresa(sb, id);
    const { data: perfis, error } = await sb.from('perfis').select('id, papel').eq('empresa_id', id);
    if (error) throw erroBanco(error);
    if ((perfis || []).some((p) => p.papel === 'admin')) {
      throw new ErroAdmin('Esta empresa tem um administrador. Tire o papel de administrador dele no Supabase antes.');
    }
    for (const p of perfis || []) {
      const { error: e } = await sb.auth.admin.deleteUser(p.id); // o perfil sai junto (on delete cascade)
      if (e && e.code !== 'user_not_found') throw erroAuth(e);
    }
    const { error: e } = await sb.from('empresas').delete().eq('id', id);
    if (e) throw erroBanco(e);
    await apagarArquivos(sb, id);
    return { excluida: id, usuarios: (perfis || []).length };
  },

  async criarUsuario(sb, dados) {
    const empresaId = uuid(dados.empresaId, 'Empresa');
    const nome = texto(dados.nome, 'Nome');
    const mail = email(dados.email);
    const empresa = await buscarEmpresa(sb, empresaId);
    if (!empresa.ativa) throw new ErroAdmin('A empresa está suspensa. Reative antes de criar usuários.');
    const senha = gerarSenha();
    const { data, error } = await sb.auth.admin.createUser({ email: mail, password: senha, email_confirm: true, user_metadata: { nome } });
    if (error) throw erroAuth(error);
    const usuario = { id: data.user.id, empresa_id: empresaId, nome, email: mail, papel: 'usuario', trocar_senha: true };
    const { error: e } = await sb.from('perfis').insert(usuario);
    if (e) {
      await sb.auth.admin.deleteUser(usuario.id); // não deixa login sem perfil para trás
      throw erroBanco(e);
    }
    return { usuario, senha };
  },

  async redefinirSenha(sb, dados) {
    const id = uuid(dados.usuarioId, 'Usuário');
    const perfil = await buscarPerfil(sb, id);
    const senha = gerarSenha();
    const { error } = await sb.auth.admin.updateUserById(id, { password: senha });
    if (error) throw erroAuth(error);
    const { error: e } = await sb.from('perfis').update({ trocar_senha: true }).eq('id', id);
    if (e) throw erroBanco(e);
    return { email: perfil.email, senha };
  },

  /** Datas em que os resultados salvos de todas as empresas vencem. */
  async salvarVencimentos(sb, dados) {
    const linha = {
      id: 1,
      vencimentos_simples: datasMesDia(dados.simples, 'Simples Nacional e SIMEI'),
      vencimentos_receita: datasMesDia(dados.receita, 'IBS e CBS'),
      atualizado_em: new Date().toISOString(),
    };
    const { data, error } = await sb.from('configuracao').upsert(linha).select('vencimentos_simples, vencimentos_receita').single();
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') {
        throw new ErroAdmin('A tabela de configuração ainda não existe. Rode supabase/4-fase2.sql no SQL Editor do Supabase.', 502);
      }
      throw erroBanco(error);
    }
    return { simples: data.vencimentos_simples, receita: data.vencimentos_receita };
  },

  /** Clique automático no Consultar da Verificação Automática. Vale para todas as empresas. */
  async salvarClique(sb, dados) {
    const linha = Object.assign({ id: 1 }, clique(dados), { atualizado_em: new Date().toISOString() });
    const { data, error } = await sb.from('configuracao').upsert(linha).select('clique_ligado, clique_atraso, clique_x, clique_y').single();
    if (error) {
      if (error.code === '42703' || error.code === 'PGRST204') {
        throw new ErroAdmin('Faltam as colunas do clique automático. Rode supabase/7-clique-automatico.sql no SQL Editor do Supabase.', 502);
      }
      throw erroBanco(error);
    }
    return { ligado: data.clique_ligado, atraso: Number(data.clique_atraso), x: data.clique_x, y: data.clique_y };
  },

  async removerUsuario(sb, dados, admin) {
    const id = uuid(dados.usuarioId, 'Usuário');
    if (id === admin.id) throw new ErroAdmin('Você não pode remover o próprio usuário.');
    const perfil = await buscarPerfil(sb, id);
    if (perfil.papel === 'admin') throw new ErroAdmin('Administradores só podem ser removidos direto no Supabase.');
    const { error } = await sb.auth.admin.deleteUser(id); // o perfil sai junto (on delete cascade)
    if (error) throw erroAuth(error);
    return { removido: id };
  },
};

// ------------------------------------------------------------ rota

async function conferirAdmin(sb, token) {
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data || !data.user) throw new ErroAdmin('Sua sessão expirou. Entre de novo.', 401);
  const { data: perfil, error: e } = await sb
    .from('perfis')
    .select('id, papel, empresa_id, empresa:empresas(ativa)')
    .eq('id', data.user.id)
    .maybeSingle();
  if (e) throw erroBanco(e);
  if (!perfil || perfil.papel !== 'admin' || !(perfil.empresa && perfil.empresa.ativa)) {
    throw new ErroAdmin('Só o administrador pode fazer isso.', 403);
  }
  return { id: perfil.id, empresaId: perfil.empresa_id };
}

function lerCorpo(req) {
  let corpo;
  try {
    corpo = req.body; // a Vercel já entrega o JSON lido (e lança erro se vier quebrado)
  } catch (e) {
    corpo = null;
  }
  if (typeof corpo === 'string') {
    try {
      corpo = JSON.parse(corpo);
    } catch (e) {
      corpo = null;
    }
  }
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) throw new ErroAdmin('Pedido inválido.');
  return corpo;
}

/** Endereço e chave secreta do Supabase, conferidos. Também usado por _renovar.js. */
function conferirAmbiente(ambiente) {
  const url = ambiente.SUPABASE_URL;
  const chave = ambiente.SUPABASE_SECRET_KEY;
  if (!url || !chave) throw new ErroAdmin('Falta configurar SUPABASE_URL e SUPABASE_SECRET_KEY na Vercel.', 500);
  if (chavePublica(chave)) {
    throw new ErroAdmin('SUPABASE_SECRET_KEY na Vercel está com a chave pública. Troque pela chave secreta (sb_secret_...) e faça Redeploy.', 500);
  }
  if (!/^https:\/\/[^\s/]+\/?$/i.test(url)) {
    throw new ErroAdmin('SUPABASE_URL na Vercel está errada: use o endereço do projeto (https://xxxx.supabase.co).', 500);
  }
  return { url, chave };
}

function criarTratador({ criarCliente, ambiente = process.env }) {
  return async function tratar(req, res) {
    const responder = (status, corpo) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(corpo));
    };
    try {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        throw new ErroAdmin('Use POST.', 405);
      }
      const { url, chave } = conferirAmbiente(ambiente);
      const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
      if (!m) throw new ErroAdmin('Entre no sistema de novo.', 401);
      const sb = criarCliente(url, chave);
      const admin = await conferirAdmin(sb, m[1]);
      const corpo = lerCorpo(req);
      if (!Object.prototype.hasOwnProperty.call(ACOES, corpo.acao)) throw new ErroAdmin('Ação desconhecida.');
      responder(200, await ACOES[corpo.acao](sb, corpo, admin));
    } catch (e) {
      if (e instanceof ErroAdmin) return responder(e.status, { erro: e.message });
      console.error(e);
      responder(500, { erro: 'Erro inesperado no servidor.' });
    }
  };
}

module.exports = { criarTratador, gerarSenha, cnpj, datasMesDia, dataAcesso, clique, ErroAdmin, conferirAmbiente, conferirAdmin };
