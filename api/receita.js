/* Rota /consultaoptantes do site (vercel.json): repassa a Consulta Optantes da Receita. A lógica fica em _receita.js. */
'use strict';

const { criarTratador } = require('./_receita.js');

module.exports = criarTratador();
