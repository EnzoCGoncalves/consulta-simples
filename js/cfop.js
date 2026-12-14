/*
 * CFOP: o que cada operação é e se ela entra na conta da CBS e do IBS.
 * - Saídas (5, 6 e 7): faturamento (venda e serviço: entra), exportação (imune: fica fora) ou fora do faturamento
 *   (transferência, devolução de compra, remessa, venda de ativo…).
 * - Entradas (1, 2 e 3): compra que dá crédito, devolução de venda (diminui o imposto sobre o faturamento) ou sem crédito
 *   (transferência, remessa, retorno…).
 * Os três últimos dígitos dizem a operação; o primeiro, a direção e o lugar (1/5 no estado, 2/6 em outro estado,
 * 3/7 exterior). A tabela é a do Convênio s/nº de 1970 (Ajuste SINIEF 07/2001), com nomes encurtados.
 * É uma separação inicial: a pessoa pode trocar qualquer CFOP na tela.
 * Não usa DOM: funciona no navegador (window.Cfop) e no Node.
 */
(function (raiz, fabrica) {
  const node = typeof module === 'object' && module.exports;
  const api = fabrica();
  if (node) module.exports = api;
  else raiz.Cfop = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------- saídas: [três últimos dígitos, nome, grupo, motivo?]
  // grupo: 'fat' = faturamento (entra), 'fora' = não é faturamento.
  const SAIDAS = [
    [101, 'Venda de produção do estabelecimento', 'fat'],
    [102, 'Venda de mercadoria de terceiros', 'fat'],
    [103, 'Venda de produção, fora do estabelecimento', 'fat'],
    [104, 'Venda de mercadoria de terceiros, fora do estabelecimento', 'fat'],
    [105, 'Venda de produção que não passa pelo estabelecimento', 'fat'],
    [106, 'Venda de mercadoria de terceiros que não passa pelo estabelecimento', 'fat'],
    [107, 'Venda de produção a não contribuinte', 'fat'],
    [108, 'Venda de mercadoria de terceiros a não contribuinte', 'fat'],
    [109, 'Venda de produção para a Zona Franca de Manaus ou ALC', 'fat'],
    [110, 'Venda de mercadoria de terceiros para a Zona Franca de Manaus ou ALC', 'fat'],
    [111, 'Venda de produção remetida antes em consignação industrial', 'fat'],
    [112, 'Venda de mercadoria de terceiros remetida antes em consignação industrial', 'fat'],
    [113, 'Venda de produção remetida antes em consignação mercantil', 'fat'],
    [114, 'Venda de mercadoria de terceiros remetida antes em consignação mercantil', 'fat'],
    [115, 'Venda de mercadoria recebida em consignação mercantil', 'fat'],
    [116, 'Venda de produção para entrega futura (a entrega)', 'fat'],
    [117, 'Venda de mercadoria de terceiros para entrega futura (a entrega)', 'fat'],
    [118, 'Venda de produção entregue por conta e ordem do comprador (venda à ordem)', 'fat'],
    [119, 'Venda de mercadoria de terceiros entregue por conta e ordem do comprador (venda à ordem)', 'fat'],
    [120, 'Venda de mercadoria de terceiros entregue pelo vendedor remetente (venda à ordem)', 'fat'],
    [122, 'Venda de produção remetida para industrialização por conta do comprador', 'fat'],
    [123, 'Venda de mercadoria de terceiros remetida para industrialização por conta do comprador', 'fat'],
    [124, 'Industrialização feita para outra empresa', 'fat'],
    [125, 'Industrialização feita para outra empresa, sem a mercadoria passar pelo estabelecimento', 'fat'],
    [[151, 159], 'Transferência para outro estabelecimento da empresa', 'fora'],
    [[201, 212], 'Devolução de compra', 'fora', 'É devolução de compra, não é venda'],
    [[251, 258], 'Venda de energia elétrica', 'fat'],
    [[301, 307], 'Prestação de serviço de comunicação', 'fat'],
    [[351, 360], 'Prestação de serviço de transporte', 'fat'],
    [401, 'Venda de produção com ICMS-ST (substituto)', 'fat'],
    [402, 'Venda de produção com ICMS-ST, entre substitutos', 'fat'],
    [403, 'Venda de mercadoria de terceiros com ICMS-ST (substituto)', 'fat'],
    [405, 'Venda de mercadoria de terceiros com ICMS-ST já recolhido (substituído)', 'fat'],
    [[408, 409], 'Transferência com ICMS-ST', 'fora'],
    [[410, 413], 'Devolução de compra com ICMS-ST', 'fora', 'É devolução de compra, não é venda'],
    [[414, 415], 'Remessa para venda fora do estabelecimento, com ICMS-ST', 'fora'],
    [451, 'Remessa de animal ou insumo para produtor integrado', 'fora'],
    [501, 'Remessa de produção com fim específico de exportação', 'exp'],
    [502, 'Remessa de mercadoria de terceiros com fim específico de exportação', 'exp'],
    [503, 'Devolução de mercadoria recebida com fim específico de exportação', 'fora'],
    [[504, 505], 'Remessa para formação de lote de exportação', 'fora'],
    [551, 'Venda de bem do ativo imobilizado', 'fora', 'Não é faturamento; a venda de ativo tem CBS e IBS'],
    [552, 'Transferência de bem do ativo imobilizado', 'fora'],
    [553, 'Devolução de compra de bem para o ativo imobilizado', 'fora', 'É devolução de compra, não é venda'],
    [554, 'Remessa de bem do ativo para uso fora do estabelecimento', 'fora'],
    [555, 'Devolução de bem do ativo de terceiros', 'fora'],
    [556, 'Devolução de compra de material de uso ou consumo', 'fora', 'É devolução de compra, não é venda'],
    [557, 'Transferência de material de uso ou consumo', 'fora'],
    [[601, 606], 'Transferência ou ressarcimento de crédito de ICMS', 'fora'],
    [[651, 656], 'Venda de combustível ou lubrificante', 'fat'],
    [657, 'Remessa de combustível para venda fora do estabelecimento', 'fora'],
    [[658, 659], 'Transferência de combustível', 'fora'],
    [[660, 662], 'Devolução de compra de combustível', 'fora', 'É devolução de compra, não é venda'],
    [[663, 666], 'Remessa ou retorno de combustível para armazenagem', 'fora'],
    [667, 'Venda de combustível a consumidor de outro estado', 'fat'],
    [901, 'Remessa para industrialização por encomenda', 'fora'],
    [902, 'Retorno de mercadoria usada na industrialização por encomenda', 'fora'],
    [903, 'Retorno de mercadoria recebida para industrialização e não usada', 'fora'],
    [904, 'Remessa para venda fora do estabelecimento', 'fora'],
    [905, 'Remessa para depósito fechado ou armazém geral', 'fora'],
    [906, 'Retorno de mercadoria de depósito fechado ou armazém geral', 'fora'],
    [907, 'Retorno simbólico de mercadoria depositada', 'fora'],
    [908, 'Remessa de bem em comodato', 'fora'],
    [909, 'Retorno de bem recebido em comodato', 'fora'],
    [910, 'Remessa em bonificação, doação ou brinde', 'fora'],
    [911, 'Remessa de amostra grátis', 'fora'],
    [912, 'Remessa para demonstração', 'fora'],
    [913, 'Retorno de mercadoria recebida para demonstração', 'fora'],
    [914, 'Remessa para exposição ou feira', 'fora'],
    [915, 'Remessa para conserto ou reparo', 'fora'],
    [916, 'Retorno de mercadoria recebida para conserto ou reparo', 'fora'],
    [917, 'Remessa em consignação', 'fora', 'A venda entra quando a mercadoria consignada é vendida (CFOPs 5111 a 5115 e 6111 a 6115)'],
    [918, 'Devolução de mercadoria recebida em consignação', 'fora'],
    [919, 'Devolução simbólica de mercadoria vendida em consignação', 'fora'],
    [920, 'Remessa de vasilhame ou sacaria', 'fora'],
    [921, 'Devolução de vasilhame ou sacaria', 'fora'],
    [922, 'Simples faturamento de venda para entrega futura', 'fora', 'A venda entra na entrega (CFOPs 5116, 5117, 6116 e 6117)'],
    [923, 'Remessa por conta e ordem de terceiros, em venda à ordem', 'fora'],
    [924, 'Remessa para industrialização por conta e ordem do comprador', 'fora'],
    [925, 'Retorno de mercadoria recebida para industrialização por conta e ordem do comprador', 'fora'],
    [926, 'Reclassificação de mercadoria (kit)', 'fora'],
    [927, 'Baixa de estoque por perda, roubo ou deterioração', 'fora'],
    [928, 'Baixa de estoque por encerramento de atividade', 'fora'],
    [929, 'Nota de operação já registrada em cupom fiscal', 'fora', 'A venda já está no cupom fiscal'],
    [931, 'Ressarcimento de ICMS retido por substituição tributária', 'fora'],
    [932, 'Prestação de serviço de transporte iniciada em outro estado', 'fat'],
    [933, 'Prestação de serviço tributado pelo ISS', 'fat'],
    [934, 'Remessa simbólica de mercadoria depositada em armazém geral', 'fora'],
    [949, 'Outra saída não especificada', 'fora', 'Confira o que é: pode ser venda'],
  ];

  // ---------------------------------------------------------------- entradas
  // grupo: 'credito' = compra que dá crédito, 'devolucao' = devolução de venda, 'sem' = sem crédito.
  const ENTRADAS = [
    [101, 'Compra para industrialização', 'credito'],
    [102, 'Compra para comercialização', 'credito'],
    [111, 'Compra para industrialização, recebida antes em consignação industrial', 'credito'],
    [113, 'Compra para comercialização, recebida antes em consignação mercantil', 'credito'],
    [116, 'Compra para industrialização, encomenda para recebimento futuro', 'credito'],
    [117, 'Compra para comercialização, encomenda para recebimento futuro', 'credito'],
    [118, 'Compra para comercialização entregue pelo vendedor remetente (venda à ordem)', 'credito'],
    [120, 'Compra para industrialização em venda à ordem', 'credito'],
    [121, 'Compra para comercialização em venda à ordem', 'credito'],
    [122, 'Compra para industrialização remetida pelo fornecedor ao industrializador', 'credito'],
    [124, 'Industrialização feita por outra empresa', 'credito'],
    [125, 'Industrialização feita por outra empresa, sem a mercadoria passar pelo estabelecimento', 'credito'],
    [126, 'Compra para uso na prestação de serviço sujeita ao ICMS', 'credito'],
    [127, 'Compra para industrialização sob o regime de drawback', 'credito'],
    [128, 'Compra para uso na prestação de serviço sujeita ao ISS', 'credito'],
    [[151, 159], 'Transferência de outro estabelecimento da empresa', 'sem'],
    [[201, 212], 'Devolução de venda', 'devolucao'],
    [[251, 257], 'Compra de energia elétrica', 'credito'],
    [[301, 306], 'Aquisição de serviço de comunicação', 'credito'],
    [[351, 360], 'Aquisição de serviço de transporte', 'credito'],
    [401, 'Compra para industrialização com ICMS-ST', 'credito'],
    [403, 'Compra para comercialização com ICMS-ST', 'credito'],
    [406, 'Compra de bem para o ativo imobilizado com ICMS-ST', 'credito'],
    [407, 'Compra de material de uso ou consumo com ICMS-ST', 'credito'],
    [[408, 409], 'Transferência com ICMS-ST', 'sem'],
    [[410, 411], 'Devolução de venda com ICMS-ST', 'devolucao'],
    [[414, 415], 'Retorno de mercadoria remetida para venda fora do estabelecimento', 'sem'],
    [[451, 452], 'Retorno de animal ou insumo de produtor integrado', 'sem'],
    [[501, 506], 'Entrada ou retorno de mercadoria com fim específico de exportação', 'sem'],
    [551, 'Compra de bem para o ativo imobilizado', 'credito'],
    [552, 'Transferência de bem do ativo imobilizado', 'sem'],
    [553, 'Devolução de venda de bem do ativo imobilizado', 'sem'],
    [554, 'Retorno de bem do ativo remetido para uso fora do estabelecimento', 'sem'],
    [555, 'Entrada de bem do ativo de terceiros', 'sem'],
    [556, 'Compra de material de uso ou consumo', 'credito'],
    [557, 'Transferência de material de uso ou consumo', 'sem'],
    [[601, 605], 'Recebimento ou ressarcimento de crédito de ICMS', 'sem'],
    [[651, 653], 'Compra de combustível ou lubrificante', 'credito'],
    [[658, 659], 'Transferência de combustível', 'sem'],
    [[660, 662], 'Devolução de venda de combustível', 'devolucao'],
    [[663, 666], 'Entrada ou retorno de combustível de armazenagem', 'sem'],
    [901, 'Entrada para industrialização por encomenda', 'sem'],
    [902, 'Retorno de mercadoria remetida para industrialização por encomenda', 'sem'],
    [903, 'Entrada de mercadoria remetida para industrialização e não usada', 'sem'],
    [904, 'Retorno de remessa para venda fora do estabelecimento', 'sem'],
    [905, 'Entrada para depósito fechado ou armazém geral', 'sem'],
    [906, 'Retorno de mercadoria de depósito fechado ou armazém geral', 'sem'],
    [907, 'Retorno simbólico de mercadoria depositada', 'sem'],
    [908, 'Entrada de bem em comodato', 'sem'],
    [909, 'Retorno de bem remetido em comodato', 'sem'],
    [910, 'Entrada de bonificação, doação ou brinde', 'sem'],
    [911, 'Entrada de amostra grátis', 'sem'],
    [912, 'Entrada para demonstração', 'sem'],
    [913, 'Retorno de mercadoria remetida para demonstração', 'sem'],
    [914, 'Retorno de mercadoria remetida para exposição ou feira', 'sem'],
    [915, 'Entrada para conserto ou reparo', 'sem'],
    [916, 'Retorno de mercadoria remetida para conserto ou reparo', 'sem'],
    [917, 'Entrada em consignação', 'sem'],
    [918, 'Devolução de mercadoria remetida em consignação', 'sem'],
    [919, 'Devolução simbólica de mercadoria vendida em consignação', 'sem'],
    [920, 'Entrada de vasilhame ou sacaria', 'sem'],
    [921, 'Retorno de vasilhame ou sacaria', 'sem'],
    [922, 'Simples faturamento de compra para recebimento futuro', 'sem', 'A compra entra no recebimento (CFOPs 1116, 1117, 2116 e 2117)'],
    [923, 'Entrada de mercadoria do vendedor remetente, em venda à ordem', 'sem'],
    [924, 'Entrada para industrialização por conta e ordem do comprador', 'sem'],
    [925, 'Retorno de mercadoria remetida para industrialização por conta e ordem do comprador', 'sem'],
    [926, 'Reclassificação de mercadoria (kit)', 'sem'],
    [931, 'ICMS-ST de serviço de transporte', 'sem'],
    [932, 'Aquisição de serviço de transporte iniciado em outro estado', 'credito'],
    [933, 'Aquisição de serviço tributado pelo ISS', 'credito'],
    [934, 'Entrada simbólica de mercadoria depositada em armazém geral', 'sem'],
    [949, 'Outra entrada não especificada', 'sem', 'Confira o que é: pode ser compra'],
  ];

  function indexar(tabela) {
    const mapa = new Map();
    for (const [n, nome, grupo, motivo] of tabela) {
      const [de, ate] = Array.isArray(n) ? n : [n, n];
      for (let i = de; i <= ate; i++) mapa.set(i, { nome, grupo, motivo: motivo || '' });
    }
    return mapa;
  }
  const DE_SAIDA = indexar(SAIDAS);
  const DE_ENTRADA = indexar(ENTRADAS);

  /** "5.102", "CFOP: 5102" ou 5102 → "5102"; sem quatro dígitos → "". */
  function codigo(v) {
    const m = /([1-7])\.?(\d{3})\b/.exec(String(v == null ? '' : v));
    return m ? m[1] + m[2] : '';
  }

  const ONDE = { 1: 'no estado', 2: 'de outro estado', 3: 'do exterior', 5: 'no estado', 6: 'para outro estado', 7: 'para o exterior' };

  /**
   * Saída: { cfop, nome, grupo: 'faturamento' | 'exportacao' | 'fora', entra (boolean), motivo }.
   * Exportação é imune à CBS e ao IBS: fica fora da conta mesmo sendo venda.
   */
  function saida(v) {
    const cfop = codigo(v);
    const d = cfop[0];
    const info = cfop && '567'.includes(d) ? DE_SAIDA.get(Number(cfop.slice(1))) : null;
    if (!info) return { cfop, nome: cfop ? 'CFOP fora da tabela do site' : 'CFOP inválido', grupo: 'fora', entra: false, motivo: 'Confira o que é' };
    const nome = d === '7' && info.grupo !== 'fora' ? `${info.nome} ${ONDE[7]}` : info.nome;
    if (d === '7' && info.grupo === 'fat') return { cfop, nome, grupo: 'exportacao', entra: false, motivo: 'Exportação: não tem CBS nem IBS' };
    if (info.grupo === 'exp') return { cfop, nome, grupo: 'exportacao', entra: false, motivo: 'Exportação: não tem CBS nem IBS' };
    const fat = info.grupo === 'fat';
    return { cfop, nome, grupo: fat ? 'faturamento' : 'fora', entra: fat, motivo: info.motivo || (fat ? '' : 'Não é faturamento') };
  }

  /** Entrada: { cfop, nome, grupo: 'credito' | 'devolucao' | 'sem', motivo }. */
  function entrada(v) {
    const cfop = codigo(v);
    const d = cfop[0];
    const info = cfop && '123'.includes(d) ? DE_ENTRADA.get(Number(cfop.slice(1))) : null;
    if (!info) return { cfop, nome: cfop ? 'CFOP fora da tabela do site' : 'CFOP inválido', grupo: 'sem', motivo: 'Confira o que é' };
    // Devolução de uma exportação: a venda não teve CBS nem IBS, então não há imposto a recuperar.
    if (d === '3' && info.grupo === 'devolucao') return { cfop, nome: `${info.nome} ${ONDE[3]}`, grupo: 'sem', motivo: 'A exportação não teve CBS nem IBS' };
    const nome = d === '3' ? `${info.nome} (importação)` : info.nome;
    return { cfop, nome, grupo: info.grupo, motivo: info.motivo || '' };
  }

  /** É CFOP de saída (5, 6 ou 7)? */
  const ehSaida = (v) => '567'.includes(codigo(v)[0] || 'x');

  return { codigo, saida, entrada, ehSaida };
});
