/* Rota POST /api/admin da Vercel. A lógica fica em _admin.js. */
'use strict';

const { createClient } = require('@supabase/supabase-js');
const { criarTratador } = require('./_admin.js');

module.exports = criarTratador({
  criarCliente: (url, chave) =>
    createClient(url, chave, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }),
});
