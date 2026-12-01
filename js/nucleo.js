/*
 * Núcleo da consulta em lote do Simples Nacional.
 * Só funções sem DOM: tratamento de CNPJ, leitura da planilha, consulta às APIs,
 * montagem do resultado e geração do .xlsx. Funciona no navegador (window.Nucleo)
 * e no Node (module.exports), para poder ser testado.
 */
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.Nucleo = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const COLUNAS_SAIDA = [
    'EMPRESA',
    'CNPJ',
    'Situação no Simples Nacional',
    'Situação no SIMEI',
    'Situação no Regime Regular do IBS',
    'Situação no Regime Regular da CBS',
    'Observação',
  ];

  const TEXTO = {
    simplesSim: (data) => (data ? `Optante pelo Simples Nacional desde ${data}` : 'Optante pelo Simples Nacional'),
    simplesNao: 'NÃO optante pelo Simples Nacional',
    meiSim: (data) => (data ? `Enquadrado no SIMEI desde ${data}` : 'Enquadrado no SIMEI'),
    meiNao: 'NÃO enquadrado no SIMEI',
    regimeNaoOptante: 'Não optante',
    regimeMei: 'Não optante (MEI)',
    regimeVerificar: 'Verificar no portal do Simples Nacional',
    cnpjInvalido: 'CNPJ inválido',
    cnpjInvalidoDV: 'CNPJ inválido (dígito verificador)',
  };

  // ---------------------------------------------------------------- texto e datas

  /** "Cnpj ", "C.N.P.J.:", "empresa" → "CNPJ", "CNPJ", "EMPRESA" (sem acento, maiúsculas, sem pontuação). */
  function normalizarCabecalho(valor) {
    return String(valor == null ? '' : valor)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, ' ')
      .trim()
      .replace(/\bC N P J\b/g, 'CNPJ')
      .replace(/\bC P F\b/g, 'CPF')
      .replace(/\bC G C\b/g, 'CGC');
  }

  const doisDigitos = (n) => String(n).padStart(2, '0');

  /** Data local de hoje (ou de `d`) em AAAA-MM-DD. */
  function hojeISO(d) {
    const x = d || new Date();
    return `${x.getFullYear()}-${doisDigitos(x.getMonth() + 1)}-${doisDigitos(x.getDate())}`;
  }

  /** Aceita "2020-06-05", "2020-06-05T00:00:00Z", "05/06/2020" ou "20200605". Vazio se não for data. */
  function paraISO(valor) {
    if (valor == null || valor === '') return '';
    const s = String(valor).trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return m[1] === '0000' || m[2] === '00' ? '' : `${m[1]}-${m[2]}-${m[3]}`;
    m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
    if (m) return `${m[3]}-${m[2]}-${m[1]}`;
    m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
    if (m && m[1] !== '0000' && m[2] !== '00') return `${m[1]}-${m[2]}-${m[3]}`;
    return '';
  }

  /** "2020-06-05" → "05/06/2020". */
  function isoParaBR(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
  }

  // ---------------------------------------------------------------- CNPJ

  /** Os 8 primeiros caracteres: iguais na matriz e em todas as filiais. */
  const raizCnpj = (cnpj) => String(cnpj).slice(0, 8);

  const PESOS_DV1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const PESOS_DV2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

  // Valor de cada caractere = código ASCII − 48. Para dígitos dá o próprio número;
  // para letras (CNPJ alfanumérico, IN RFB 2.229/2024) dá A=17, B=18, …
  function digitoVerificador(base, pesos) {
    let soma = 0;
    for (let i = 0; i < pesos.length; i++) soma += (base.charCodeAt(i) - 48) * pesos[i];
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  }

  function dvCnpjValido(cnpj) {
    if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(cnpj)) return false;
    if (/^(.)\1{13}$/.test(cnpj)) return false; // 00000000000000, 11111111111111…
    const base = cnpj.slice(0, 12);
    const dv1 = digitoVerificador(base, PESOS_DV1);
    const dv2 = digitoVerificador(base + dv1, PESOS_DV2);
    return cnpj.slice(12) === `${dv1}${dv2}`;
  }

  /** Converte o valor bruto da célula em texto, sem notação científica para números. */
  function valorCelula(valor) {
    if (valor == null) return '';
    if (typeof valor === 'number') return Number.isFinite(valor) ? BigInt(Math.round(valor)).toString() : '';
    if (valor instanceof Date) return '';
    return String(valor);
  }

  /**
   * Regras: tira tudo que não é número; < 14 dígitos → zeros à esquerda; vazio ou > 14 → inválido;
   * confere os dígitos verificadores. CNPJ alfanumérico (letras nas 12 primeiras posições,
   * emitido desde jul/2026) é mantido com as letras, já que tirá-las geraria outro CNPJ.
   */
  function tratarCnpj(valor) {
    const texto = valorCelula(valor).trim();
    const alfanumerico = texto.toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (/[A-Z]/.test(alfanumerico) && /^[0-9A-Z]{12}[0-9]{2}$/.test(alfanumerico)) {
      return dvCnpjValido(alfanumerico)
        ? { valido: true, cnpj: alfanumerico, alfanumerico: true }
        : { valido: false, cnpj: alfanumerico, erro: TEXTO.cnpjInvalidoDV };
    }
    const digitos = texto.replace(/\D/g, '');
    if (!digitos || digitos.length > 14) return { valido: false, cnpj: digitos, erro: TEXTO.cnpjInvalido };
    const cnpj = digitos.padStart(14, '0');
    if (!dvCnpjValido(cnpj)) return { valido: false, cnpj, erro: TEXTO.cnpjInvalidoDV };
    return { valido: true, cnpj, alfanumerico: false };
  }

  function cpfValido(cpf) {
    if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
    const dv = (n) => {
      let soma = 0;
      for (let i = 0; i < n; i++) soma += Number(cpf[i]) * (n + 1 - i);
      const r = (soma * 10) % 11;
      return r === 10 ? 0 : r;
    };
    return dv(9) === Number(cpf[9]) && dv(10) === Number(cpf[10]);
  }

  /**
   * O valor da coluna CNPJ é, na verdade, um CPF (pessoa física)?
   * 'cpf' = ignorar a linha; 'talvez' = vale como CPF E como CNPJ (consulta como CNPJ);
   * false = não é CPF.
   * Cuidado: CNPJ guardado como número perde os zeros iniciais e pode ficar com 11 dígitos,
   * igual a um CPF. Por isso a decisão usa a máscara e os dígitos verificadores.
   */
  function classificarCpf(valor) {
    const texto = valorCelula(valor).trim();
    // Escrito como CPF: 123.456.789-09 (também dentro de um texto, como "CPF: 123.456.789-09")
    if (/^\d{3}\.?\d{3}\.?\d{3}-\d{2}$/.test(texto) || /(^|\D)\d{3}\.\d{3}\.\d{3}-\d{2}(\D|$)/.test(texto)) return 'cpf';
    if (/[A-Za-z/]/.test(texto)) return false; // letras (CNPJ alfanumérico) ou barra (máscara de CNPJ)
    const d = texto.replace(/\D/g, '');
    if (!d || d.length > 11) return false; // 12 a 14 dígitos só pode ser CNPJ
    if (!cpfValido(d.padStart(11, '0'))) return false;
    return dvCnpjValido(d.padStart(14, '0')) ? 'talvez' : 'cpf';
  }

  /** CEI (e CNO, mesmo formato): 12 dígitos, o último é o verificador. */
  function ceiValido(cei) {
    if (!/^\d{12}$/.test(cei) || /^(\d)\1{11}$/.test(cei)) return false;
    const pesos = [7, 4, 1, 8, 5, 2, 1, 6, 3, 7, 4];
    const soma = pesos.reduce((s, p, i) => s + p * Number(cei[i]), 0);
    const resto = ((soma % 10) + (Math.floor(soma / 10) % 10)) % 10;
    return (10 - resto) % 10 === Number(cei[11]);
  }

  /** CAEPF: 14 dígitos. Os verificadores são os do CNPJ somados a 12, então nunca vale também como CNPJ. */
  function caepfValido(caepf) {
    if (!/^\d{14}$/.test(caepf) || /^0{9}/.test(caepf)) return false;
    const base = caepf.slice(0, 12);
    const dv1 = digitoVerificador(base, PESOS_DV1);
    const dv2 = digitoVerificador(base + dv1, PESOS_DV2);
    return (dv1 * 10 + dv2 + 12) % 100 === Number(caepf.slice(12));
  }

  /**
   * Documento que não é CNPJ e deve ser ignorado: 'CPF', 'CEI/CNO' ou 'CAEPF'. Senão ''.
   * `comZeros` = a coluna guarda os zeros iniciais (há CNPJs como "01352926000109"); então um texto de
   * 11 ou 12 dígitos não é um CNPJ que perdeu zeros.
   */
  function documentoIgnorado(valor, comZeros) {
    const texto = valorCelula(valor).trim();
    const digitos = texto.replace(/\D/g, '');
    if (!digitos) return '';
    const rotulo = /^(CPF|CEI|CNO|CAEPF)\b(?!.*CNPJ)/.exec(normalizarCabecalho(texto.replace(/([A-Z])\./gi, '$1')));
    if (rotulo) return rotulo[1] === 'CEI' || rotulo[1] === 'CNO' ? 'CEI/CNO' : rotulo[1];
    const cpf = classificarCpf(valor);
    if (cpf === 'cpf') return 'CPF';
    if (/[A-Za-z]/.test(texto)) return '';
    if (/^\d{2}\.\d{3}\.\d{5}\/\d{2}$/.test(texto)) return 'CEI/CNO';
    if (/^\d{3}\.\d{3}\.\d{3}\/\d{3}-\d{2}$/.test(texto)) return 'CAEPF';
    if (digitos.length > 14) return '';
    const zerosCertos = comZeros && typeof valor === 'string';
    if (zerosCertos && cpf === 'talvez' && digitos.length === 11) return 'CPF';
    if (zerosCertos && digitos.length === 12 && ceiValido(digitos)) return 'CEI/CNO';
    const cnpj = digitos.padStart(14, '0');
    if (dvCnpjValido(cnpj)) return '';
    if (digitos.length === 12 && ceiValido(digitos)) return 'CEI/CNO';
    if (digitos.length >= 11 && caepfValido(cnpj)) return 'CAEPF';
    if (/^\d{14}$/.test(digitos) && cnpj.startsWith('000') && cpfValido(cnpj.slice(3))) return 'CPF'; // CPF completado com zeros
    return '';
  }

  /** 36515322000110 → 36.515.322/0001-10 (só para exibir). */
  function formatarCnpj(cnpj) {
    return /^[0-9A-Z]{12}[0-9]{2}$/.test(cnpj || '')
      ? `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`
      : cnpj || '';
  }

  // ---------------------------------------------------------------- leitura da planilha

  /**
   * Alguns sistemas contábeis exportam .xls com células gravadas ANTES do início da aba. O Excel
   * tolera, mas o SheetJS para de ler ali e perde a aba inteira. Aqui essas células são movidas
   * para dentro da aba. Arquivo normal (ou qualquer imprevisto) volta exatamente como veio.
   */
  function corrigirXls(XLSX, dados) {
    const ASSINATURA = [0xd0, 0xcf, 0x11, 0xe0];
    const BOF = 0x0809; // início de bloco (pasta de trabalho ou aba)
    const EOF = 0x000a; // fim de bloco
    const BOUNDSHEET = 0x0085; // índice: nome da aba e posição do BOF dela
    if (!ASSINATURA.every((b, i) => dados[i] === b)) return dados; // não é .xls antigo
    try {
      const cfb = XLSX.CFB.read(dados, { type: 'array' });
      const entrada = cfb.FileIndex.find((f) => /^(Workbook|Book)$/i.test(f.name) && f.size > 0);
      if (!entrada) return dados;
      const original = Uint8Array.from(entrada.content);
      const u16 = (v, p) => v[p] | (v[p + 1] << 8);

      const partes = [];
      let soltos = []; // registros fora de qualquer bloco, esperando o próximo BOF
      let nivel = 0;
      let corrigiu = false;
      for (let pos = 0; pos + 4 <= original.length; ) {
        const tipo = u16(original, pos);
        const fim = pos + 4 + u16(original, pos + 2);
        const registro = original.subarray(pos, fim);
        if (tipo === BOF) {
          partes.push(registro);
          if (nivel === 0 && soltos.length) {
            for (const s of soltos) partes.push(s);
            soltos = [];
            corrigiu = true;
          }
          nivel++;
        } else if (nivel === 0) {
          soltos.push(registro);
        } else {
          partes.push(registro);
          if (tipo === EOF) nivel--;
        }
        pos = fim;
      }
      if (!corrigiu) return dados;

      const novo = new Uint8Array(partes.reduce((soma, p) => soma + p.length, 0));
      let n = 0;
      for (const p of partes) {
        novo.set(p, n);
        n += p.length;
      }
      // Refaz o índice: cada aba aponta para o seu BOF, na ordem.
      const abas = [];
      const indice = [];
      nivel = 0;
      for (let pos = 0; pos + 4 <= novo.length; pos += 4 + u16(novo, pos + 2)) {
        const tipo = u16(novo, pos);
        if (tipo === BOF && nivel++ === 0 && pos > 0) abas.push(pos);
        else if (tipo === EOF) nivel--;
        else if (tipo === BOUNDSHEET) indice.push(pos);
      }
      if (abas.length !== indice.length) return dados;
      indice.forEach((p, i) => new DataView(novo.buffer).setUint32(p + 4, abas[i], true));

      entrada.content = novo;
      entrada.size = novo.length;
      return new Uint8Array(XLSX.CFB.write(cfb, { type: 'array' }));
    } catch (e) {
      return dados;
    }
  }

  /** O título é de coluna de CNPJ? 2 = só "CNPJ"; 1 = contém CNPJ ("CPF/CNPJ", "CNPJ do fornecedor"…); 0 = não. */
  function tituloCnpj(valor) {
    const texto = valorCelula(valor);
    if (texto.length > 80 || texto.replace(/\D/g, '').length > 4) return 0; // frase longa ou "CNPJ: 12.345…"
    const nome = normalizarCabecalho(texto);
    if (nome === 'CNPJ') return 2;
    return /\b(CNPJ|CGC)/.test(nome) ? 1 : 0;
  }

  // Títulos de coluna com o nome da empresa, do preferido ao menos preferido.
  const TITULOS_EMPRESA = [
    /^EMPRESA$/,
    /\b(RAZAO|EMPRESARIAL|DENOMINACAO)\b/,
    /^NOME\b(?!.*FANTASIA)/,
    /\b(FORNECEDOR|CLIENTE|EMITENTE|PARTICIPANTE|PRESTADOR|TOMADOR|DESTINATARIO|REMETENTE|CREDOR|CONTRIBUINTE|FAVORECIDO|EMPRESA)(ES|S)?\b/,
    /\bFANTASIA\b/,
    /^DESCRICAO$/,
  ];
  const NAO_E_NOME =
    /\b(COD|CODIGO|ID|CNPJ|CGC|CPF|NUMERO|TIPO|DATA|UF|ESTADO|CIDADE|MUNICIPIO|ENDERECO|BAIRRO|VALOR|CONTA|INSCRICAO|IE|IM|EMAIL|E MAIL|TELEFONE|FONE|SITUACAO|REGIME)\b/;

  /** Ordem de preferência do título como nome da empresa (0 = melhor); -1 = não é. */
  function tituloEmpresa(valor) {
    const nome = normalizarCabecalho(valor);
    if (!nome || nome.length > 60 || NAO_E_NOME.test(nome)) return -1;
    return TITULOS_EMPRESA.findIndex((re) => re.test(nome));
  }

  /** CNPJ da célula, se ela for só um CNPJ com os dígitos verificadores certos. Senão ''. */
  function cnpjDaCelula(valor) {
    const texto = valorCelula(valor).trim();
    if (!/^[0-9A-Z.\/\-\s]{11,24}$/i.test(texto)) return '';
    const limpo = texto.replace(/[^0-9A-Z]/gi, '');
    // Menos de 11 dígitos: pode ser telefone, código, data… não serve para reconhecer a coluna.
    if (limpo.length < 11 || limpo.length > 14 || classificarCpf(texto)) return '';
    const t = tratarCnpj(texto);
    return t.valido ? t.cnpj : '';
  }

  /** O que há na coluna `c` a partir da linha `desde`: CNPJs distintos, documentos e células preenchidas. */
  function resumirColuna(matriz, c, desde) {
    const cnpjs = new Set();
    let documentos = 0;
    let preenchidas = 0;
    let primeira = -1;
    for (let r = desde; r < matriz.length; r++) {
      const valor = (matriz[r] || [])[c];
      const texto = valorCelula(valor).trim();
      if (!texto) continue;
      preenchidas++;
      const cnpj = cnpjDaCelula(valor);
      if (cnpj) cnpjs.add(cnpj);
      if (cnpj || (texto.length >= 11 && documentoIgnorado(valor))) {
        documentos++;
        if (primeira < 0) primeira = r;
      }
    }
    return { cnpjs: cnpjs.size, documentos, preenchidas, primeira };
  }

  /**
   * Coluna onde estão os dados do título em (r, c). Com células mescladas, título e dados podem
   * cair em colunas vizinhas: só então procura entre os títulos ao lado.
   */
  function colunaDosDados(matriz, r, c, pontuar) {
    if (pontuar(c) > 0) return c;
    const linha = matriz[r];
    const vazia = (k) => !valorCelula(linha[k]).trim();
    let melhor = c;
    let pontos = 0;
    const testar = (k) => {
      const p = pontuar(k);
      if (p > pontos) {
        pontos = p;
        melhor = k;
      }
    };
    for (let k = c + 1; k < linha.length && vazia(k); k++) testar(k);
    for (let k = c - 1; k >= 0 && vazia(k); k--) testar(k);
    return melhor;
  }

  /** Coluna do nome, pelo título (na linha do cabeçalho ou vizinha) ou, sem título, pelo conteúdo. */
  function localizarEmpresa(matriz, linhaCab, iCnpj) {
    const dados = matriz.slice(linhaCab + 1).filter((l) => /\d{3}/.test(valorCelula(l[iCnpj])));
    const textos = (c) => {
      const distintos = new Set();
      let total = 0;
      if (c !== iCnpj) {
        for (const l of dados) {
          const t = valorCelula(l[c]).trim();
          if (/[A-Za-zÀ-ÿ]{2}/.test(t)) {
            total++;
            distintos.add(t);
          }
        }
      }
      return { total, distintos: distintos.size };
    };

    for (const r of [linhaCab, linhaCab - 1, linhaCab + 1]) {
      const linha = matriz[r];
      if (linhaCab < 0 || !linha || /\d{3}/.test(valorCelula(linha[iCnpj]))) continue;
      const achados = [];
      linha.forEach((v, c) => {
        const ordem = tituloEmpresa(v);
        if (ordem < 0 || c === iCnpj) return;
        if (r !== linhaCab && /:\s*$/.test(valorCelula(v))) return; // "Empresa:" do topo do relatório
        achados.push({ ordem, c, coluna: colunaDosDados(matriz, r, c, (k) => textos(k).total), linhaTitulo: r });
      });
      achados.sort((a, b) => a.ordem - b.ordem || a.c - b.c);
      // Prefere a que tem nomes de verdade (não só códigos, nem sempre o mesmo nome).
      const bom = achados.find((a) => {
        const t = textos(a.coluna);
        return t.total * 2 >= dados.length && (t.distintos > 1 || dados.length <= 2);
      });
      const escolhido = bom || achados.find((a) => textos(a.coluna).total > 0) || achados[0];
      if (escolhido) return escolhido;
    }

    // Sem título reconhecido: coluna com terminações de nome empresarial.
    let melhor = null;
    const largura = matriz.reduce((m, l) => Math.max(m, l.length), 0);
    for (let c = 0; c < largura; c++) {
      if (c === iCnpj) continue;
      const n = dados.filter((l) => /\b(LTDA|EIRELI|EPP|MEI|ME|SA|S A|CIA)\b/.test(normalizarCabecalho(l[c]))).length;
      if (!n || n < dados.length * 0.2) continue;
      if (!melhor || n > melhor.n || (n === melhor.n && Math.abs(c - iCnpj) < Math.abs(melhor.coluna - iCnpj))) {
        melhor = { n, c: -1, coluna: c, linhaTitulo: -1 };
      }
    }
    return melhor;
  }

  /**
   * Descobre onde estão o CNPJ e o nome da empresa.
   * 1) pelo título da coluna ("CNPJ", "C.N.P.J./C.P.F.", "CNPJ do fornecedor"…), conferindo se há
   *    CNPJs abaixo dele; 2) se nenhum título servir, pela coluna que tem CNPJs.
   * Devolve null se não achar. `linha` = -1 quando a lista começa na primeira linha, sem cabeçalho.
   */
  function localizarColunas(matriz, maxLinhas) {
    const limite = Math.min(matriz.length, maxLinhas || 50);
    const candidatos = [];
    for (let r = 0; r < limite; r++) {
      const linha = matriz[r] || [];
      // Linha com um CNPJ preenchido não é cabeçalho (ex.: "C.N.P.J.: | 04.157.639/0001-36" no topo do relatório).
      if (linha.some((v) => cnpjDaCelula(v))) continue;
      for (let c = 0; c < linha.length; c++) {
        const tipo = tituloCnpj(linha[c]);
        if (!tipo) continue;
        const coluna = colunaDosDados(matriz, r, c, (k) => {
          const s = resumirColuna(matriz, k, r + 1);
          return s.cnpjs + s.documentos / 1e7;
        });
        const { cnpjs, documentos } = resumirColuna(matriz, coluna, r + 1);
        const titulos = linha.filter((v) => valorCelula(v).trim()).length;
        candidatos.push({ r, c, coluna, tipo, cnpjs, documentos, titulos });
      }
    }
    // Mais CNPJs abaixo; no empate, título bem em cima dos dados e linha com mais títulos (o cabeçalho
    // de verdade, e não uma frase como "RELAÇÃO DE FORNECEDORES POR CNPJ"); depois, o primeiro.
    candidatos.sort(
      (a, b) =>
        b.cnpjs - a.cnpjs ||
        b.documentos - a.documentos ||
        (b.coluna === b.c) - (a.coluna === a.c) ||
        b.titulos - a.titulos ||
        a.r - b.r
    );
    // "CNPJ" puro ganha; mas se quase não tiver CNPJs (ex.: sempre o da própria empresa), vale a coluna mais completa.
    const maximo = candidatos.length ? candidatos[0].cnpjs : 0;
    let escolhido = null;
    if (maximo > 0) escolhido = candidatos.find((x) => x.tipo === 2 && x.cnpjs * 2 >= maximo) || candidatos[0];

    let porConteudo = null;
    if (!escolhido) {
      const largura = matriz.reduce((m, l) => Math.max(m, (l || []).length), 0);
      for (let c = 0; c < largura; c++) {
        const primeira = resumirColuna(matriz, c, 0).primeira;
        if (primeira < 0) continue;
        const s = resumirColuna(matriz, c, primeira);
        if (!s.cnpjs || s.documentos * 2 < s.preenchidas) continue;
        if (!porConteudo || s.cnpjs > porConteudo.cnpjs) porConteudo = { r: primeira - 1, c: -1, coluna: c, cnpjs: s.cnpjs };
      }
      // Um CNPJ só, com título de CNPJ em outro lugar, costuma ser o da empresa no topo do relatório.
      escolhido = porConteudo && (porConteudo.cnpjs > 1 || !candidatos.length) ? porConteudo : null;
      // Título existe, mas sem nenhum CNPJ válido (todos inválidos ou só CPFs): usa assim mesmo.
      if (!escolhido) {
        escolhido = candidatos.find((x) => x.documentos > 0) || candidatos.find((x) => x.tipo === 2) || candidatos[0] || null;
      }
    }
    if (!escolhido) return null;

    const emp = localizarEmpresa(matriz, escolhido.r, escolhido.coluna);
    const titulo = (r, c) => (r >= 0 && c >= 0 ? valorCelula(matriz[r][c]).trim() : '');
    return {
      linha: escolhido.r,
      iEmpresa: emp ? emp.coluna : -1,
      iCnpj: escolhido.coluna,
      cnpjs: escolhido.cnpjs,
      tituloCnpj: titulo(escolhido.r, escolhido.c),
      tituloEmpresa: emp ? titulo(emp.linhaTitulo, emp.c) : '',
    };
  }

  /** Linha que é só enfeite do relatório (título repetido a cada página, total, rodapé), e não uma empresa. */
  function linhaDeRelatorio(empresa, cnpjBruto, topo, tituloDoCnpj) {
    if (tituloDoCnpj && cnpjBruto === tituloDoCnpj) return true; // cabeçalho repetido
    if (!empresa) return false;
    const nome = normalizarCabecalho(empresa);
    const rotulo = /:\s*$/.test(empresa);
    // "Empresa: | …" e "C.N.P.J.: | 04.157…": o valor ao lado é do dono do relatório, não da lista.
    if ((tituloCnpj(empresa) || tituloEmpresa(empresa) >= 0) && (rotulo || topo.has(nome))) return true;
    if (cnpjBruto.replace(/\D/g, '').length >= 11) return false; // tem documento: é uma linha da lista
    if (rotulo || (!cnpjBruto && topo.has(nome))) return true;
    return /^(SUB ?)?TOTA(L|IS)( (GERAL|DE|DO|DA|DOS|DAS|ITENS|REGISTROS)\b.*)?$/.test(nome) && !/\b(LTDA|EIRELI|EPP|ME|SA|S A)\b/.test(nome);
  }

  /** Acha a lista de empresas na planilha e devolve as linhas com EMPRESA e CNPJ já tratado. */
  function lerPlanilha(XLSX, dados) {
    const wb = XLSX.read(corrigirXls(XLSX, dados), { type: 'array', cellDates: false });
    const abas = [];
    for (const nome of wb.SheetNames) {
      const ws = wb.Sheets[nome];
      if (!ws || !ws['!ref']) continue;
      const inicio = XLSX.utils.decode_range(ws['!ref']).s;
      const matriz = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: true });
      abas.push({ nome, inicio, matriz, cab: localizarColunas(matriz) });
    }
    if (!abas.length) throw new Error('A planilha está vazia ou não foi possível ler o conteúdo dela.');
    // A primeira aba que tiver CNPJs; se nenhuma tiver, a primeira com título de CNPJ.
    const aba = abas.find((a) => a.cab && a.cab.cnpjs > 0) || abas.find((a) => a.cab);
    if (!aba) {
      throw new Error(
        'Não encontrei nenhuma coluna com CNPJ nesta planilha. ' +
          'Confira se os CNPJs estão em uma coluna só (um por linha), ou use a planilha modelo.'
      );
    }

    const { matriz, inicio, cab } = aba;
    const topo = new Set();
    if (cab.iEmpresa >= 0) {
      for (let r = 0; r <= cab.linha; r++) topo.add(normalizarCabecalho((matriz[r] || [])[cab.iEmpresa]));
      topo.delete('');
    }
    const linhas = [];
    const ignorados = []; // { linha, tipo } dos CPFs, CEIs e CAEPFs, que ficam fora do resultado
    const comZeros = matriz.some((l) => {
      const v = l[cab.iCnpj];
      return typeof v === 'string' && /^0\d{13}$/.test(v.trim()) && dvCnpjValido(v.trim());
    });
    const linhasRelatorio = []; // idem, das linhas de título, total e rodapé
    for (let r = cab.linha + 1; r < matriz.length; r++) {
      const linha = matriz[r] || [];
      const empresa = cab.iEmpresa >= 0 ? valorCelula(linha[cab.iEmpresa]).trim() : '';
      const cnpjBruto = valorCelula(linha[cab.iCnpj]).trim();
      if (!empresa && !cnpjBruto) continue; // linha em branco
      const linhaExcel = inicio.r + r + 1;
      if (linhaDeRelatorio(empresa, cnpjBruto, topo, cab.tituloCnpj)) {
        linhasRelatorio.push(linhaExcel);
        continue;
      }
      const tipo = documentoIgnorado(linha[cab.iCnpj], comZeros);
      if (tipo) {
        ignorados.push({ linha: linhaExcel, tipo });
        continue;
      }
      const talvezCpf = classificarCpf(linha[cab.iCnpj]) === 'talvez';
      linhas.push(Object.assign({ linhaExcel, empresa, cnpjBruto, talvezCpf }, tratarCnpj(linha[cab.iCnpj])));
    }
    const coluna = (c, titulo) => (c >= 0 ? { letra: XLSX.utils.encode_col(inicio.c + c), titulo } : null);
    return {
      nomeAba: aba.nome,
      linhas,
      ignorados,
      linhasRelatorio,
      temColunaEmpresa: cab.iEmpresa >= 0,
      colunaCnpj: coluna(cab.iCnpj, cab.tituloCnpj),
      colunaEmpresa: coluna(cab.iEmpresa, cab.tituloEmpresa),
      outrasAbas: abas.filter((a) => a !== aba && a.cab && a.cab.cnpjs > 0).map((a) => a.nome),
    };
  }

  // ---------------------------------------------------------------- interpretação das APIs

  const simNao = (v) => v === true || /^(S|SIM|TRUE)$/i.test(String(v == null ? '' : v).trim());

  /** BrasilAPI e Minha Receita usam o mesmo formato (dados abertos da Receita). */
  function interpretarPadraoReceita(j) {
    if (!j || typeof j !== 'object' || !('opcao_pelo_simples' in j)) return null;
    return {
      razaoSocial: j.razao_social || '',
      situacaoCadastral: j.descricao_situacao_cadastral || '',
      simples: {
        optante: simNao(j.opcao_pelo_simples),
        desde: paraISO(j.data_opcao_pelo_simples),
        exclusao: paraISO(j.data_exclusao_do_simples),
      },
      mei: {
        optante: simNao(j.opcao_pelo_mei),
        desde: paraISO(j.data_opcao_pelo_mei),
        exclusao: paraISO(j.data_exclusao_do_mei),
      },
      eventosRegimeRegular: [],
    };
  }

  /** CNPJá: company.simples / company.simei = { optant, since, history[{from, until, text}], events[] }. */
  function regimeCnpja(r) {
    if (!r || typeof r !== 'object') return { optante: false, desde: '', exclusao: '' };
    const optante = r.optant === true;
    let ultimo = null;
    if (!optante && Array.isArray(r.history)) {
      for (const p of r.history) if (p && (!ultimo || paraISO(p.until) > paraISO(ultimo.until))) ultimo = p;
    }
    return { optante, desde: paraISO(r.since), exclusao: ultimo ? paraISO(ultimo.until) : '' };
  }

  function interpretarCnpja(j) {
    if (!j || typeof j !== 'object' || !j.company || typeof j.company !== 'object' || !('simples' in j.company)) return null;
    const c = j.company;
    const eventos = (c.simples && Array.isArray(c.simples.events) ? c.simples.events : [])
      .filter((e) => e && (e.regime === 'IBS' || e.regime === 'CBS'))
      .map((e) => ({ regime: e.regime, desde: paraISO(e.from), texto: String(e.text || '').trim() }));
    return {
      razaoSocial: c.name || '',
      situacaoCadastral: (j.status && j.status.text) || '',
      atualizadoEm: paraISO(j.updated),
      simples: regimeCnpja(c.simples),
      mei: regimeCnpja(c.simei),
      eventosRegimeRegular: eventos,
    };
  }

  // ---------------------------------------------------------------- resultado (textos da Receita)

  /**
   * Decide se o período está vigente hoje, olhando a data de exclusão:
   * exclusão futura = ainda optante (exclusão prevista); exclusão já ocorrida que encerra
   * o período atual = não optante. Exclusão anterior a uma nova opção = reingressou.
   * Opção e exclusão no mesmo dia (ex.: 01/07/2007 em grandes empresas, início do Simples)
   * é um período de duração zero: a empresa nunca foi optante, então não vale "Excluída".
   */
  function avaliarPeriodo(reg, hoje) {
    let optante = !!reg.optante;
    let nota = null;
    if (reg.exclusao && reg.exclusao === reg.desde) {
      optante = false;
    } else if (reg.exclusao) {
      if (reg.exclusao > hoje) {
        nota = { tipo: optante ? 'prevista' : 'ocorrida', data: reg.exclusao };
      } else if (!optante || !reg.desde || reg.exclusao >= reg.desde) {
        optante = false;
        nota = { tipo: 'ocorrida', data: reg.exclusao };
      }
    }
    return { optante, desde: reg.desde, nota };
  }

  // Último dia para optar pelo Regime Regular do IBS/CBS no 1º semestre de 2027 (Manual da Opção, CGSN).
  // Há novo prazo a cada semestre (março e setembro): atualizar aqui quando a Receita divulgar o próximo.
  const FIM_DA_OPCAO_IBS_CBS = '2026-10-30';

  /** MEI sem data de saída: não pode optar pelo Regime Regular (Res. CGSN 186/2026, art. 4º). */
  const meiSemSaida = (mei) => mei.optante && !mei.nota;

  function textoRegimeRegular(eventos, regime) {
    const doRegime = (eventos || []).filter((e) => e.regime === regime);
    if (!doRegime.length) return TEXTO.regimeVerificar;
    const ev = doRegime.sort((a, b) => (a.desde < b.desde ? 1 : -1))[0];
    return `${ev.texto || 'Opção pelo Regime Regular'}${ev.desde ? ` a partir de ${isoParaBR(ev.desde)}` : ''}`;
  }

  /**
   * Data da opção, se os eventos forem só "IBS Opção pelo regime regular 01/01/2027" (e o mesmo da CBS).
   * Qualquer outra coisa (renúncia, duas datas, texto novo) devolve vazio e fica para conferência.
   */
  function dataDaOpcao(eventos, regime) {
    const texto = eventos.join(' | ');
    const linhas = [...texto.matchAll(/(?<!\/\s*|\be\s+)\b(IBS|CBS)\s+([^\d|]+?)\s+(\d{2}\/\d{2}\/\d{4})/g)];
    if (linhas.length !== (texto.match(/\d{2}\/\d{2}\/\d{4}/g) || []).length) return '';
    if (!linhas.every((l) => /^op[çc][ãa]o pelo regime regular$/i.test(l[2]))) return '';
    const doRegime = linhas.filter((l) => l[1] === regime);
    return doRegime.length === 1 ? doRegime[0][3] : '';
  }

  /** Texto da coluna de IBS ou CBS a partir da Consulta Optantes (extensão). */
  function colunaDaReceita(receita, regime) {
    const situacao = receita[regime.toLowerCase()];
    // "Não optante" é a situação de hoje; a opção para o próximo semestre fica só nos eventos futuros.
    const outro = regime === 'IBS' ? 'CBS' : 'IBS';
    const eventos = receita.eventosRegime.filter((t) => t.includes(regime) || !t.includes(outro));
    if (/^n[ãa]o\b/i.test(situacao) && eventos.length) {
      const data = dataDaOpcao(eventos, regime);
      return data ? `Optante a partir de ${data}` : `Evento futuro: ${eventos.join(' | ')}`;
    }
    return situacao || TEXTO.regimeVerificar;
  }

  /** Confere o que veio da extensão. Devolve só os campos esperados, ou null. */
  function validarReceita(r) {
    if (!r || typeof r !== 'object' || !/^[0-9A-Z]{12}\d{2}$/.test(r.cnpj) || !Number.isFinite(r.em)) return null;
    const txt = (v) => (typeof v === 'string' ? v.slice(0, 400) : '');
    const lista = (v) => (Array.isArray(v) ? v.map(txt).filter(Boolean).slice(0, 10) : []);
    const s = { cnpj: r.cnpj, em: r.em, eventosLidos: r.eventosLidos === true };
    for (const k of ['nome', 'simples', 'simei', 'ibs', 'cbs']) s[k] = txt(r[k]);
    for (const k of ['eventosRegime', 'eventosOutros']) s[k] = lista(r[k]);
    return s.simples && s.ibs && s.cbs ? s : null;
  }

  function resultadoDaReceita(receita, consulta) {
    const obs = [];
    let avisoReceita = '';
    if (receita.eventosRegime.length) obs.push(`Eventos futuros do IBS/CBS: ${receita.eventosRegime.join(' | ')}`);
    else if (!receita.eventosLidos && /^optante/i.test(receita.simples)) {
      avisoReceita = 'eventos futuros do IBS/CBS não apareceram na página: conferir no portal a opção para 2027';
      obs.push(avisoReceita.charAt(0).toUpperCase() + avisoReceita.slice(1));
    }
    if (receita.eventosOutros.length) obs.push(`Outros eventos futuros: ${receita.eventosOutros.join(' | ')}`);
    const cadastral = (consulta.dados && consulta.dados.situacaoCadastral) || ''; // sem dados se a consulta principal falhou
    const situacao = normalizarCabecalho(cadastral);
    if (situacao && situacao !== 'ATIVA') obs.push(`Situação cadastral na Receita: ${String(cadastral).toUpperCase()}`);
    obs.push(`Fonte: Consulta Optantes (portal da Receita) – consultado em ${isoParaBR(hojeISO(new Date(receita.em)))}`);
    return {
      tipo: 'ok',
      optanteSimples: /^optante/i.test(receita.simples),
      simples: receita.simples,
      simei: receita.simei,
      ibs: colunaDaReceita(receita, 'IBS'),
      cbs: colunaDaReceita(receita, 'CBS'),
      avisoReceita,
      observacao: obs.join('; '),
    };
  }

  /** Transforma a resposta da consulta nas colunas da planilha de saída. */
  function montarResultado(consulta, hoje) {
    if (consulta.receita) return resultadoDaReceita(consulta.receita, consulta);
    const dia = hoje || hojeISO();
    const diaBR = isoParaBR(dia);
    const vazio = { simples: '', simei: '', ibs: '', cbs: '' };

    if (consulta.tipo === 'ok') {
      const d = consulta.dados;
      const sn = avaliarPeriodo(d.simples, dia);
      const mei = avaliarPeriodo(d.mei, dia);
      const obs = [];
      if (sn.nota) {
        obs.push(
          sn.nota.tipo === 'prevista'
            ? `Exclusão do Simples prevista para ${isoParaBR(sn.nota.data)}`
            : `Excluída do Simples em ${isoParaBR(sn.nota.data)}`
        );
      }
      if (mei.nota) {
        obs.push(
          mei.nota.tipo === 'prevista'
            ? `Desenquadramento do SIMEI previsto para ${isoParaBR(mei.nota.data)}`
            : `Desenquadrada do SIMEI em ${isoParaBR(mei.nota.data)}`
        );
      }
      // IBS/CBS: eventos vêm da própria resposta (se a fonte foi a CNPJá) ou da busca extra na CNPJá.
      const rr =
        consulta.fonte === 'CNPJá'
          ? { status: 'ok', eventos: d.eventosRegimeRegular || [], dadosDe: d.atualizadoEm }
          : consulta.regimeRegular;
      const eventos =
        d.eventosRegimeRegular && d.eventosRegimeRegular.length
          ? d.eventosRegimeRegular
          : rr && rr.status === 'ok'
            ? rr.eventos
            : [];
      const pulaMei = meiSemSaida(mei) && !eventos.length;
      if (sn.optante && pulaMei) {
        obs.push('IBS/CBS: MEI não pode optar pelo Regime Regular; conferir se a empresa sair do SIMEI');
      } else if (sn.optante && rr) {
        const quando = rr.doCache && rr.consultadoEm ? ` (consultado em ${isoParaBR(rr.consultadoEm)}, reaproveitado)` : '';
        if (rr.status === 'ok') {
          const dado = rr.dadosDe ? `cadastro atualizado em ${isoParaBR(rr.dadosDe)}` : 'data do cadastro não informada';
          const antigo =
            rr.dadosDe && rr.dadosDe <= FIM_DA_OPCAO_IBS_CBS
              ? `, antes do fim do prazo de opção (${isoParaBR(FIM_DA_OPCAO_IBS_CBS)}): a opção pode não aparecer`
              : '';
          obs.push(
            eventos.length
              ? `IBS/CBS: fonte CNPJá, ${dado}${quando}`
              : `IBS/CBS: nenhuma opção registrada na CNPJá, ${dado}${quando}${antigo} – conferir no portal`
          );
        } else if (rr.status === 'fila' || rr.status === 'pendente') {
          obs.push('IBS/CBS: consulta na CNPJá ainda em andamento – conferir no portal');
        } else if (rr.status === 'cancelado') {
          obs.push('IBS/CBS: não consultado na CNPJá (consulta cancelada) – conferir no portal');
        } else {
          obs.push(`IBS/CBS: CNPJá indisponível (${rr.motivo}) – conferir no portal`);
        }
      }
      const situacao = normalizarCabecalho(d.situacaoCadastral);
      if (situacao && situacao !== 'ATIVA') obs.push(`Situação cadastral na Receita: ${String(d.situacaoCadastral).toUpperCase()}`);
      const atualizacao = d.atualizadoEm ? ` (dados de ${isoParaBR(d.atualizadoEm)})` : '';
      const consultadoEm = isoParaBR(consulta.consultadoEm) || diaBR;
      obs.push(
        `Fonte: ${consulta.fonte}${atualizacao} – consultado em ${consultadoEm}` +
          (consulta.doCache ? ' (resultado reaproveitado)' : '')
      );

      return {
        tipo: 'ok',
        optanteSimples: sn.optante,
        simples: sn.optante ? TEXTO.simplesSim(isoParaBR(sn.desde)) : TEXTO.simplesNao,
        simei: mei.optante ? TEXTO.meiSim(isoParaBR(mei.desde)) : TEXTO.meiNao,
        // Só quem é do Simples pode optar pelo Regime Regular do IBS/CBS.
        ibs: !sn.optante ? TEXTO.regimeNaoOptante : pulaMei ? TEXTO.regimeMei : textoRegimeRegular(eventos, 'IBS'),
        cbs: !sn.optante ? TEXTO.regimeNaoOptante : pulaMei ? TEXTO.regimeMei : textoRegimeRegular(eventos, 'CBS'),
        observacao: obs.join('; '),
      };
    }

    const falhas = consulta.falhas && consulta.falhas.length ? ` (${consulta.falhas.join('; ')})` : '';
    if (consulta.tipo === 'nao_encontrado') {
      return Object.assign({ tipo: 'nao_encontrado' }, vazio, {
        observacao: `CNPJ não encontrado na base pública de CNPJ da Receita${falhas} – consultado em ${diaBR}`,
      });
    }
    return Object.assign({ tipo: 'falha' }, vazio, {
      observacao: `Falha na consulta${falhas} – tentativa em ${diaBR}`,
    });
  }

  // ---------------------------------------------------------------- consulta às APIs

  // Ordem de tentativa. A BrasilAPI só repassa a consulta para a Minha Receita (ver services/cnpj.js
  // no código dela), então a Minha Receita é chamada direto, sem intermediário; a BrasilAPI fica de
  // reserva caso o acesso direto falhe.
  const APIS = [
    {
      id: 'minhareceita',
      nome: 'Minha Receita',
      url: (cnpj) => `https://minhareceita.org/${cnpj}`,
      interpretar: interpretarPadraoReceita,
      intervaloMinimoMs: 0,
    },
    {
      id: 'brasilapi',
      nome: 'BrasilAPI',
      url: (cnpj) => `https://brasilapi.com.br/api/cnpj/v1/${cnpj}`,
      interpretar: interpretarPadraoReceita,
      intervaloMinimoMs: 0,
    },
    {
      id: 'cnpja',
      nome: 'CNPJá',
      url: (cnpj) => `https://open.cnpja.com/office/${cnpj}`,
      interpretar: interpretarCnpja,
      intervaloMinimoMs: 12500, // API aberta: 5 consultas por minuto por IP
    },
  ];

  const NOVAS_TENTATIVAS = 3;

  function erroCancelado() {
    const e = new Error('Consulta cancelada');
    e.name = 'AbortError';
    return e;
  }

  /** setTimeout que pode ser interrompido pelo botão Cancelar. */
  function esperar(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) return reject(erroCancelado());
      const aoCancelar = () => {
        clearTimeout(timer);
        reject(erroCancelado());
      };
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', aoCancelar);
        resolve();
      }, Math.max(0, ms));
      if (signal) signal.addEventListener('abort', aoCancelar, { once: true });
    });
  }

  /** Retry-After em segundos ou data HTTP → milissegundos (máx. 2 min). */
  function retryAfterMs(valor, agora) {
    if (!valor) return 0;
    const seg = Number(valor);
    const ms = Number.isFinite(seg) ? seg * 1000 : Date.parse(valor) - agora;
    return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 120000) : 0;
  }

  /** GET com tempo limite. status 0 = falha de rede ou tempo esgotado. */
  async function requisitar(fetchFn, url, signal, tempoLimiteMs) {
    if (signal && signal.aborted) throw erroCancelado();
    const ctrl = new AbortController();
    let estourou = false;
    const aoCancelar = () => ctrl.abort();
    if (signal) signal.addEventListener('abort', aoCancelar, { once: true });
    const timer = setTimeout(() => {
      estourou = true;
      ctrl.abort();
    }, tempoLimiteMs);
    try {
      const resp = await fetchFn(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: ctrl.signal,
      });
      let corpo = null;
      if (resp.status === 200) {
        try {
          corpo = JSON.parse(await resp.text());
        } catch (e) {
          corpo = null;
        }
      }
      return { status: resp.status, retryAfter: resp.headers.get('retry-after'), corpo };
    } catch (e) {
      if (signal && signal.aborted) throw erroCancelado();
      return { status: 0, erro: estourou ? 'tempo de resposta esgotado' : 'falha de rede' };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', aoCancelar);
    }
  }

  /**
   * Cria o consultor. Guarda o horário da última chamada de cada API para respeitar
   * o limite da CNPJá entre um CNPJ e outro.
   * opcoes: fetch, esperar, agora, apis, tempoLimiteMs, esperaLimiteMs, esperaRedeMs (para testes).
   */
  function criarConsultor(opcoes) {
    const o = opcoes || {};
    const fetchFn = o.fetch || ((url, init) => fetch(url, init));
    const dormir = o.esperar || esperar;
    const agora = o.agora || (() => Date.now());
    const apis = o.apis || APIS;
    const tempoLimiteMs = o.tempoLimiteMs || 20000;
    const esperaLimiteMs = o.esperaLimiteMs != null ? o.esperaLimiteMs : 5000; // 429: 5 s, 10 s, 20 s
    const esperaRedeMs = o.esperaRedeMs != null ? o.esperaRedeMs : 3000; // rede: 3 s, 6 s, 12 s
    const filaDaApi = new Map(); // api.id → promessa com o horário REAL da última chamada

    // Fila rigorosa: cada chamada espera a anterior realmente sair e só então conta o intervalo.
    // Mesmo com várias consultas em paralelo (e atrasos do relógio do navegador), duas chamadas
    // à CNPJá nunca saem com menos de 12,5 s de diferença.
    async function aguardarVez(api, signal, avisar) {
      if (!api.intervaloMinimoMs) return;
      const anterior = filaDaApi.get(api.id) || Promise.resolve(-Infinity);
      let liberar;
      filaDaApi.set(api.id, new Promise((resolve) => (liberar = resolve)));
      const ultima = await anterior;
      try {
        const falta = ultima + api.intervaloMinimoMs - agora();
        if (falta > 0) {
          avisar({ tipo: 'espera', api: api.nome, ms: falta });
          await dormir(falta, signal);
        }
        liberar(agora()); // esta chamada sai agora
      } catch (e) {
        liberar(ultima); // cancelada: não houve chamada, a fila segue com o horário anterior
        throw e;
      }
    }

    async function consultarNaApi(api, cnpj, signal, avisar) {
      let motivo = 'sem resposta';
      for (let tentativa = 0; tentativa <= NOVAS_TENTATIVAS; tentativa++) {
        await aguardarVez(api, signal, avisar);
        avisar({ tipo: 'consultando', api: api.nome, tentativa });

        const r = await requisitar(fetchFn, api.url(cnpj), signal, tempoLimiteMs);
        let espera;
        if (r.status === 200) {
          const dados = r.corpo ? api.interpretar(r.corpo) : null;
          return dados ? { ok: true, dados } : { ok: false, motivo: 'resposta em formato inesperado' };
        }
        if (r.status === 404) return { ok: false, naoEncontrado: true };
        if (r.status === 429) {
          motivo = 'limite de requisições (erro 429)';
          espera = retryAfterMs(r.retryAfter, agora()) || esperaLimiteMs * 2 ** tentativa;
        } else if (r.status === 0) {
          motivo = r.erro;
          espera = esperaRedeMs * 2 ** tentativa;
        } else if (r.status >= 500) {
          motivo = `erro ${r.status} no servidor`;
          espera = esperaRedeMs * 2 ** tentativa;
        } else {
          return { ok: false, motivo: `erro ${r.status}` }; // 400, 403…: repetir não resolve
        }
        if (tentativa < NOVAS_TENTATIVAS) {
          avisar({
            tipo: 'nova_tentativa',
            api: api.nome,
            motivo,
            ms: espera,
            tentativa: tentativa + 1,
            total: NOVAS_TENTATIVAS,
            limite: r.status === 429,
          });
          await dormir(espera, signal);
        }
      }
      return { ok: false, motivo: `${motivo}, mesmo após ${NOVAS_TENTATIVAS} novas tentativas` };
    }

    /** Consulta extra na CNPJá só para pegar os eventos do Regime Regular do IBS/CBS. */
    async function buscarRegimeRegular(cnpj, signal, avisar) {
      const cnpja = apis.find((a) => a.id === 'cnpja');
      if (!cnpja) return { status: 'falha', motivo: 'CNPJá não configurada' };
      const avisarIbs = avisar || function () {};
      const r = await consultarNaApi(cnpja, cnpj, signal, (ev) => avisarIbs(Object.assign({ finalidade: 'ibscbs' }, ev)));
      if (r.ok) return { status: 'ok', eventos: r.dados.eventosRegimeRegular || [], dadosDe: r.dados.atualizadoEm || '' };
      return { status: 'falha', naoEncontrado: !!r.naoEncontrado, motivo: r.naoEncontrado ? 'CNPJ não encontrado na CNPJá' : r.motivo };
    }

    /**
     * Tenta a API principal; se falhar (ou não achar o CNPJ), passa para as reservas.
     * Com ctx.regimeRegular = true, faz uma 2ª consulta na CNPJá para as optantes do Simples
     * (só o IBS/CBS; o resto continua vindo da API que respondeu).
     */
    async function consultar(cnpj, ctx) {
      const signal = ctx && ctx.signal;
      const avisar = (ctx && ctx.avisar) || function () {};
      const falhas = [];
      let naoEncontrado = false;
      for (let i = 0; i < apis.length; i++) {
        const api = apis[i];
        const r = await consultarNaApi(api, cnpj, signal, avisar);
        if (r.ok) {
          const resultado = { tipo: 'ok', fonte: api.nome, dados: r.dados, falhas };
          if (ctx && ctx.regimeRegular && precisaRegimeRegular(resultado, ctx.hoje)) {
            resultado.regimeRegular = await buscarRegimeRegular(cnpj, signal, avisar);
          }
          return resultado;
        }
        if (r.naoEncontrado) naoEncontrado = true;
        else falhas.push(`${api.nome}: ${r.motivo}`);
        if (i < apis.length - 1) {
          avisar({ tipo: 'reserva', api: api.nome, proxima: apis[i + 1].nome, naoEncontrado: !!r.naoEncontrado });
        }
      }
      return naoEncontrado ? { tipo: 'nao_encontrado', falhas } : { tipo: 'falha', falhas };
    }

    return {
      consultar,
      buscarRegimeRegular: (cnpj, ctx) => buscarRegimeRegular(cnpj, ctx && ctx.signal, ctx && ctx.avisar),
    };
  }

  /** A empresa é optante do Simples HOJE (considerando datas de exclusão)? */
  function optanteHoje(consulta, hoje) {
    return !!(consulta && consulta.tipo === 'ok' && avaliarPeriodo(consulta.dados.simples, hoje || hojeISO()).optante);
  }

  /**
   * É preciso buscar o IBS/CBS na CNPJá? Só de quem é optante do Simples hoje, não é MEI
   * (a não ser que já tenha data para sair do SIMEI) e não veio da própria CNPJá, que já traz os eventos.
   */
  function precisaRegimeRegular(consulta, hoje) {
    const dia = hoje || hojeISO();
    return optanteSemMei(consulta, dia) && consulta.fonte !== 'CNPJá';
  }

  /** Optante do Simples hoje e não MEI (ou MEI com data para sair do SIMEI)? */
  function optanteSemMei(consulta, hoje) {
    const dia = hoje || hojeISO();
    return optanteHoje(consulta, dia) && !meiSemSaida(avaliarPeriodo(consulta.dados.mei, dia));
  }

  // ---------------------------------------------------------------- resultados guardados

  const DIA_MS = 24 * 60 * 60 * 1000;

  /**
   * Guarda no navegador (localStorage) as respostas já consultadas, para não consultar de novo.
   * Só guarda respostas corretas (nunca falhas ou "não encontrado") e só reaproveita
   * as que tiverem até `validadeDias` dias. Tudo protegido por try/catch: se o navegador
   * bloquear o armazenamento, o site só deixa de reaproveitar.
   */
  function criarCache(storage, opcoes) {
    const o = opcoes || {};
    const PREFIXO = 'consultaSimples:v1:';
    const agora = o.agora || (() => Date.now());

    function ler(chave) {
      try {
        const v = storage && storage.getItem(PREFIXO + chave);
        return v ? JSON.parse(v) : null;
      } catch (e) {
        return null;
      }
    }
    function gravar(chave, valor) {
      try {
        if (storage) storage.setItem(PREFIXO + chave, JSON.stringify(valor));
      } catch (e) {
        /* armazenamento cheio ou bloqueado: segue sem guardar */
      }
    }
    function chaves() {
      const lista = [];
      try {
        for (let i = 0; storage && i < storage.length; i++) {
          const k = storage.key(i);
          if (k && k.indexOf(PREFIXO) === 0) lista.push(k);
        }
      } catch (e) {
        /* ignora */
      }
      return lista;
    }
    const valido = (e, dias) => !!(e && typeof e.salvoEm === 'number' && dias > 0 && agora() - e.salvoEm < dias * DIA_MS);

    return {
      lerConsulta(cnpj, dias) {
        const e = ler(`s:${cnpj}`);
        if (!valido(e, dias) || e.tipo !== 'ok' || !e.dados) return null;
        return { tipo: 'ok', fonte: e.fonte, dados: e.dados, falhas: [], consultadoEm: e.consultadoEm, doCache: true };
      },
      gravarConsulta(cnpj, consulta) {
        if (!consulta || consulta.tipo !== 'ok') return;
        gravar(`s:${cnpj}`, {
          tipo: 'ok',
          fonte: consulta.fonte,
          dados: consulta.dados,
          consultadoEm: consulta.consultadoEm,
          salvoEm: agora(),
        });
      },
      // O IBS/CBS é guardado pela raiz do CNPJ: vale para a matriz e as filiais.
      lerIbs(raiz, dias) {
        const e = ler(`i:${raiz}`);
        if (!valido(e, dias) || e.status !== 'ok') return null;
        return { status: 'ok', eventos: e.eventos || [], dadosDe: e.dadosDe || '', consultadoEm: e.consultadoEm, doCache: true };
      },
      gravarIbs(raiz, rr) {
        if (!rr || rr.status !== 'ok') return;
        gravar(`i:${raiz}`, {
          status: 'ok',
          eventos: rr.eventos || [],
          dadosDe: rr.dadosDe || '',
          consultadoEm: rr.consultadoEm,
          salvoEm: agora(),
        });
      },
      // Consulta Optantes (extensão): o prazo conta da consulta, não de quando o site recebeu.
      lerReceita(raiz, dias) {
        const e = ler(`r:${raiz}`);
        return valido(e, dias) ? validarReceita(e.dados) : null;
      },
      gravarReceita(raiz, dados) {
        gravar(`r:${raiz}`, { dados, salvoEm: dados.em });
      },
      /** Apaga o que passou do prazo (ou estiver corrompido). */
      podar(dias) {
        for (const k of chaves()) {
          const e = ler(k.slice(PREFIXO.length));
          if (!valido(e, Math.max(dias || 0, 7))) {
            try {
              storage.removeItem(k);
            } catch (err) {
              /* ignora */
            }
          }
        }
      },
      limpar() {
        for (const k of chaves()) {
          try {
            storage.removeItem(k);
          } catch (e) {
            /* ignora */
          }
        }
      },
      contar() {
        return chaves().filter((k) => k.indexOf(`${PREFIXO}s:`) === 0).length;
      },
    };
  }

  // ---------------------------------------------------------------- geração do .xlsx

  function larguraColunas(aoa, minimo, maximo) {
    const larguras = [];
    for (const linha of aoa) {
      linha.forEach((v, c) => {
        const tam = String(v == null ? '' : v).length;
        larguras[c] = Math.max(larguras[c] || 0, tam);
      });
    }
    return larguras.map((l, c) => ({ wch: Math.min(Math.max(l + 2, (minimo && minimo[c]) || 10), maximo || 70) }));
  }

  /**
   * O SheetJS gratuito não grava negrito nem painel congelado. Depois de gerar o arquivo,
   * ajusta o XML: fonte negrita no cabeçalho, 1ª linha congelada e coluna de texto ("@").
   * Se algo der errado, devolve o arquivo original (sem esses detalhes visuais).
   */
  async function formatarXlsx(JSZip, dados, colunaTexto) {
    if (!JSZip) return new Uint8Array(dados);
    try {
      const zip = await JSZip.loadAsync(dados);
      const caminho = Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort()[0];
      let estilos = await zip.file('xl/styles.xml').async('string');
      let planilha = await zip.file(caminho).async('string');

      // 1) fonte negrita = cópia da fonte padrão + <b/>
      const reFontes = /<fonts\b([^>]*)>([\s\S]*?)<\/fonts>/;
      const mF = reFontes.exec(estilos);
      if (!mF) throw new Error('styles.xml sem <fonts>');
      const fontes = mF[2].match(/<font\b[^>]*\/>|<font\b[^>]*>[\s\S]*?<\/font>/g) || [];
      const primeira = fontes[0] && !/\/>$/.test(fontes[0]) ? fontes[0].replace(/^<font\b[^>]*>|<\/font>$/g, '') : '';
      const fonteNegrito = `<font><b/>${primeira.replace(/<b\s*\/>/g, '') || '<sz val="11"/><name val="Calibri"/>'}</font>`;
      const idFonteNegrito = fontes.length;
      estilos = estilos.replace(
        reFontes,
        () => `<fonts${mF[1].replace(/\bcount="\d+"/, `count="${fontes.length + 1}"`)}>${mF[2]}${fonteNegrito}</fonts>`
      );

      // 2) estilos de célula: negrito (cabeçalho) e texto "@" (coluna CNPJ)
      const reXfs = /<cellXfs\b([^>]*)>([\s\S]*?)<\/cellXfs>/;
      const mX = reXfs.exec(estilos);
      if (!mX) throw new Error('styles.xml sem <cellXfs>');
      const qtdXfs = (mX[2].match(/<xf\b[^>]*\/>|<xf\b[^>]*>[\s\S]*?<\/xf>/g) || []).length;
      const idNegrito = qtdXfs;
      const idTexto = qtdXfs + 1;
      const novos =
        `<xf numFmtId="0" fontId="${idFonteNegrito}" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
        '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>';
      estilos = estilos.replace(
        reXfs,
        () => `<cellXfs${mX[1].replace(/\bcount="\d+"/, `count="${qtdXfs + 2}"`)}>${mX[2]}${novos}</cellXfs>`
      );

      // 3) cabeçalho (linha 1) em negrito
      planilha = planilha.replace(
        /<row\b([^>]*\br="1"[^>]*)>([\s\S]*?)<\/row>/,
        (m, attrs, celulas) =>
          `<row${attrs}>${celulas.replace(
            /<c\b([^>]*?)(\/?)>/g,
            (m2, at, fecha) => `<c${at.replace(/\s+s="\d+"/, '')} s="${idNegrito}"${fecha}>`
          )}</row>`
      );

      // 4) congelar a primeira linha
      const painel =
        '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
        '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/>';
      if (/<sheetView\b[^>]*\/>/.test(planilha)) {
        planilha = planilha.replace(/<sheetView\b([^>]*)\/>/, (m, at) => `<sheetView${at}>${painel}</sheetView>`);
      } else if (!/<sheetViews\b/.test(planilha)) {
        planilha = planilha.replace(
          /(<dimension\b[^>]*\/>)/,
          (m) => `${m}<sheetViews><sheetView workbookViewId="0">${painel}</sheetView></sheetViews>`
        );
      }

      // 5) coluna inteira como texto, para quem digitar novos CNPJs não perder o zero inicial
      if (colunaTexto != null) {
        const n = colunaTexto + 1;
        planilha = planilha.replace(/<col\b([^>]*?)\/>/g, (m, at) => {
          const min = Number((/\bmin="(\d+)"/.exec(at) || [])[1]);
          const max = Number((/\bmax="(\d+)"/.exec(at) || [])[1]);
          return min <= n && n <= max ? `<col${at.replace(/\s+style="\d+"/, '')} style="${idTexto}"/>` : m;
        });
      }

      zip.file('xl/styles.xml', estilos);
      zip.file(caminho, planilha);
      return await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('Formatação extra do Excel não aplicada:', e);
      return new Uint8Array(dados);
    }
  }

  /**
   * Gera o .xlsx: cabeçalho + linhas. A coluna `colunaTexto` (CNPJ) é gravada como TEXTO.
   * Devolve Uint8Array.
   */
  async function gerarXlsx(XLSX, JSZip, cabecalho, linhas, opcoes) {
    const o = opcoes || {};
    const aoa = [cabecalho].concat(linhas);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    if (o.colunaTexto != null) {
      for (let r = 1; r < aoa.length; r++) {
        const ref = XLSX.utils.encode_cell({ r, c: o.colunaTexto });
        const v = aoa[r][o.colunaTexto];
        ws[ref] = { t: 's', v: v == null ? '' : String(v), z: '@' };
      }
    }
    ws['!cols'] = larguraColunas(aoa, o.larguraMinima, 70);
    if (linhas.length) {
      ws['!autofilter'] = {
        ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: cabecalho.length - 1 } }),
      };
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, String(o.nomeAba || 'Consulta').slice(0, 31));
    const bruto = XLSX.write(wb, { bookType: 'xlsx', type: 'array', compression: true, bookSST: true });
    return formatarXlsx(JSZip, bruto, o.colunaTexto);
  }

  function nomeArquivoResultado(d) {
    return `consulta_simples_${hojeISO(d)}.xlsx`;
  }

  return {
    COLUNAS_SAIDA,
    TEXTO,
    APIS,
    normalizarCabecalho,
    hojeISO,
    paraISO,
    isoParaBR,
    dvCnpjValido,
    cpfValido,
    classificarCpf,
    ceiValido,
    caepfValido,
    documentoIgnorado,
    tratarCnpj,
    formatarCnpj,
    localizarColunas,
    lerPlanilha,
    interpretarPadraoReceita,
    interpretarCnpja,
    montarResultado,
    optanteHoje,
    precisaRegimeRegular,
    optanteSemMei,
    raizCnpj,
    validarReceita,
    esperar,
    criarConsultor,
    criarCache,
    gerarXlsx,
    formatarXlsx,
    nomeArquivoResultado,
  };
});
