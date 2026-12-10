/* Lê o texto da página de resultado da Consulta Optantes. Sem DOM, para poder ser testado no Node. */
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.LeitorReceita = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ROTULOS = [
    'Nome Empresarial',
    'Situação no Simples Nacional',
    'Situação no SIMEI',
    'Situação no Regime Regular do IBS',
    'Situação no Regime Regular da CBS',
  ];
  // Onde termina o valor de um campo.
  const FIM = new RegExp(
    `(?:${ROTULOS.join('|')}|Situação Atual|Períodos? Anteriores|Opções pel[oa]|Enquadramentos no|Eventos? Futuros?|Mais [Ii]nformações|Identificação do Contribuinte|Data da [Cc]onsulta|Voltar|Gerar PDF)`
  );
  const FIM_DE_EVENTOS = /Períodos? Anteriores|Opções pel[oa] |Enquadramentos no|Situação no |Situação Atual|Mais [Ii]nformações|Voltar|Gerar PDF/;

  const limpar = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  function campo(texto, rotulo) {
    const i = texto.indexOf(rotulo);
    if (i < 0) return '';
    const resto = texto.slice(i + rotulo.length).replace(/^\s*:\s*/, '');
    const fim = resto.search(FIM);
    return limpar(fim < 0 ? resto.slice(0, 200) : resto.slice(0, fim)).replace(/[\s+|–-]+$/, '');
  }

  /** Blocos "Eventos Futuros (…)". Devolve [{ titulo, texto }]; texto vazio = não há eventos. */
  function eventos(texto) {
    const re = /Eventos? Futuros?\s*(\([^)]*\)|(?:d[oae]s?|no|na)\s+(?:Simples Nacional|SIMEI|Regime Regular(?: d[oae] (?:IBS e (?:da )?CBS|IBS|CBS))?))?\s*:?/gi;
    const achados = [];
    let m;
    while ((m = re.exec(texto))) achados.push({ titulo: limpar(m[1]).replace(/^\(|\)$/g, ''), ini: m.index, fim: re.lastIndex });
    return achados.map((a, k) => {
      let corpo = texto.slice(a.fim, k + 1 < achados.length ? achados[k + 1].ini : undefined);
      const corte = corpo.search(FIM_DE_EVENTOS);
      if (corte >= 0) corpo = corpo.slice(0, corte);
      corpo = limpar(corpo).replace(/^[:–-]\s*/, '').slice(0, 400);
      if (/^(n[ãa]o (existem|há|possui)|nenhum)/i.test(corpo)) corpo = '';
      return { titulo: a.titulo, texto: corpo };
    });
  }

  function temResultado(texto) {
    return limpar(texto).includes('Situação no Simples Nacional');
  }

  /** CNPJs (só letras e números) que aparecem no texto. */
  function cnpjs(texto) {
    const lista = String(texto).match(/[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-\d{2}|CNPJ\s*:?\s*[0-9A-Z]{12}\d{2}\b/g) || [];
    return lista.map((c) => c.replace(/^CNPJ\s*:?\s*/, '').replace(/[^0-9A-Z]/g, ''));
  }

  function ler(bruto) {
    const texto = limpar(bruto);
    const ev = eventos(texto);
    const ehRegime = (s) => /IBS|CBS|Regime Regular/i.test(s);
    const doRegime = (e) => ehRegime(e.titulo) || ehRegime(e.texto);
    const juntar = (e) => limpar(`${e.titulo ? `${e.titulo}: ` : ''}${e.texto}`);
    return {
      nome: campo(texto, ROTULOS[0]),
      simples: campo(texto, ROTULOS[1]),
      simei: campo(texto, ROTULOS[2]),
      ibs: campo(texto, ROTULOS[3]),
      cbs: campo(texto, ROTULOS[4]),
      // Só afirma que leu os eventos do IBS/CBS se a página tiver um bloco que trate deles.
      eventosLidos: ev.some(doRegime),
      eventosRegime: ev.filter((e) => e.texto && doRegime(e)).map(juntar),
      eventosOutros: ev.filter((e) => e.texto && !doRegime(e)).map(juntar),
    };
  }

  return { limpar, temResultado, cnpjs, ler };
});
