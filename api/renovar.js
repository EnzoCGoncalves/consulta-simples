/* Rota /api/renovar da Vercel: a Vercel Cron chama de manhã (vercel.json). A lógica fica em _renovar.js. */
'use strict';

const { createClient } = require('@supabase/supabase-js');
const { criarTratador } = require('./_renovar.js');

module.exports = criarTratador({
  criarCliente: (url, chave) =>
    createClient(url, chave, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }),
});
