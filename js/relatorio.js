/*
 * Relatório em Excel: separa os fornecedores em grupos e monta a pasta de trabalho
 * (resumo, tabela dinâmica, lista com botões de filtro e uma aba por grupo).
 * Não usa DOM: funciona no navegador (window.Relatorio) e no Node, para poder ser testado.
 */
(function (raiz, fabrica) {
  const api = typeof module === 'object' && module.exports ? fabrica(require('./nucleo.js')) : fabrica(raiz.Nucleo);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.Relatorio = api;
})(typeof self !== 'undefined' ? self : this, function (N) {
  'use strict';

  const GRUPOS = [
    {
      id: 'puro',
      nome: 'Simples Nacional puro',
      aba: 'Simples puro',
      tabela: 'Lista_SimplesPuro',
      significado: 'Optante do Simples com IBS e CBS dentro do DAS (inclui MEI). Quando a compra dá direito a crédito, ele fica limitado ao valor pago no Simples.',
    },
    {
      id: 'hibrido',
      nome: 'Simples Nacional com IBS e CBS',
      aba: 'Simples com IBS e CBS',
      tabela: 'Lista_SimplesComIbsCbs',
      significado: 'Optante do Simples que escolheu pagar IBS e CBS pelo regime regular, fora do DAS, a partir da data indicada. O crédito segue o regime regular.',
    },
    {
      id: 'nao',
      nome: 'Não é Simples Nacional',
      aba: 'Não é Simples',
      tabela: 'Lista_NaoSimples',
      significado: 'Não era optante do Simples na data da consulta. IBS e CBS seguem o regime da empresa.',
    },
    {
      id: 'conferir',
      nome: 'A conferir',
      aba: 'A conferir',
      tabela: 'Lista_AConferir',
      significado: 'Falta alguma resposta, ou há um evento que pode mudar a classificação. Veja a coluna “Motivo para conferir”.',
    },
  ];
  const GRUPO = Object.fromEntries(GRUPOS.map((g) => [g.id, g]));

  const MOTIVO = {
    invalido: 'CNPJ inválido',
    semConsulta: 'Não consultado',
    naoEncontrado: 'CNPJ não encontrado',
    falha: 'Falha na consulta',
    verificar: 'Falta verificar IBS e CBS na Receita',
    eventoRegime: 'Evento futuro de IBS e CBS a conferir',
    diferentes: 'IBS e CBS com situações diferentes',
    desconhecido: 'Situação de IBS e CBS a conferir',
  };

  /** Grupo do fornecedor a partir do resultado da consulta. Na dúvida, "A conferir". */
  function classificar(r) {
    const conferir = (motivo) => ({ grupo: 'conferir', motivo });
    if (!r) return conferir(MOTIVO.semConsulta);
    if (r.tipo === 'nao_encontrado') return conferir(MOTIVO.naoEncontrado);
    if (r.tipo !== 'ok') return conferir(MOTIVO.falha);
    if (r.alerta) return conferir(r.alerta);
    if (!r.optanteSimples) return { grupo: 'nao', motivo: '' };
    const textos = [r.ibs, r.cbs];
    if (textos.includes(N.TEXTO.regimeVerificar)) return conferir(MOTIVO.verificar);
    if (textos.some((t) => /^evento futuro/i.test(t))) return conferir(MOTIVO.eventoRegime);
    const opta = textos.map((t) => /^(optante|opção)/i.test(t));
    const naoOpta = textos.map((t) => /^n[ãa]o\s+optante/i.test(t));
    if (naoOpta[0] && naoOpta[1]) return { grupo: 'puro', motivo: '' };
    if (opta[0] && opta[1]) return r.ibs === r.cbs ? { grupo: 'hibrido', motivo: '' } : conferir(MOTIVO.diferentes);
    if (textos.every((t, i) => opta[i] || naoOpta[i])) return conferir(MOTIVO.diferentes);
    return conferir(MOTIVO.desconhecido);
  }

  const espacos = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

  /** item: { valido, nome, cnpj, cnpjBruto, linhas, resultado, observacao } → linha do relatório. */
  function montarFornecedor(item) {
    const r = item.valido ? item.resultado : null;
    const { grupo, motivo } = item.valido ? classificar(r) : { grupo: 'conferir', motivo: MOTIVO.invalido };
    const ok = !!(r && r.tipo === 'ok');
    const data = grupo === 'hibrido' ? /a partir de (\d{2}\/\d{2}\/\d{4})/.exec(r.ibs) : null;
    const nome = espacos(item.nome) || '(sem nome)';
    const cnpj = item.valido ? N.formatarCnpj(item.cnpj) : espacos(item.cnpjBruto);
    const linhas = item.linhas.slice().sort((a, b) => a - b).join(', ');
    return {
      grupo,
      classificacao: GRUPO[grupo].nome,
      motivo,
      nome,
      cnpj,
      mei: ok ? (r.mei ? 'Sim' : 'Não') : 'Não informado',
      inicio: data ? data[1] : '',
      cadastral: (ok && espacos(N.normalizarCabecalho(r.cadastral))) || 'NÃO INFORMADA',
      simples: ok ? r.simples : '',
      simei: ok ? r.simei : '',
      ibs: ok ? r.ibs : '',
      cbs: ok ? r.cbs : '',
      linhas,
      // Chave da tabela dinâmica: nunca se repete (o Excel não aceita itens iguais nem mudando só maiúsculas).
      chave: `${nome.slice(0, 150)} – ${item.valido ? cnpj : `linha ${linhas}`}`,
      observacao: item.observacao || '',
    };
  }

  function montarFornecedores(itens) {
    const ordem = GRUPOS.map((g) => g.id);
    return itens
      .map(montarFornecedor)
      .sort((a, b) => ordem.indexOf(a.grupo) - ordem.indexOf(b.grupo) || a.nome.localeCompare(b.nome, 'pt-BR') || (a.cnpj < b.cnpj ? -1 : 1));
  }

  function contar(fornecedores) {
    const total = {};
    for (const g of GRUPOS) total[g.id] = 0;
    for (const f of fornecedores) total[f.grupo]++;
    return total;
  }

  // ---------------------------------------------------------------- XML

  const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const NS_X14 = 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/main';
  const NS_X15 = 'http://schemas.microsoft.com/office/spreadsheetml/2010/11/main';
  const NS_XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
  const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const REL = `${NS_R}/`;
  const REL_MS = 'http://schemas.microsoft.com/office/2007/relationships/';
  const VERDE = '0B6B4F';

  // Sem caracteres que o XML não aceita e sem metade de emoji.
  const limparTexto = (v) =>
    String(v == null ? '' : v)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
      .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
  const esc = (v) => limparTexto(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function letra(c) {
    let s = '';
    for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  }
  function dataExcel(br) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(br || '');
    return m ? Math.round((Date.UTC(+m[3], +m[2] - 1, +m[1]) - Date.UTC(1899, 11, 30)) / 86400000) : null;
  }

  // Posições em cellXfs (ver XFS).
  const E = { normal: 0, titulo: 1, suave: 2, cabecalho: 3, texto: 4, inteiro: 5, porcento: 6, data: 7, quebra: 8, link: 9, totalTexto: 10, totalInteiro: 11, totalPorcento: 12, subtitulo: 13, aviso: 14, dinamica: 15, cabecalhoCentro: 16, dinheiro: 17, totalDinheiro: 18 };

  const fonte = (extra, cor) => `<font>${extra}<color rgb="FF${cor}"/><name val="Calibri"/><family val="2"/></font>`;
  const xf = (num, f, fill, borda, alinha, extra) =>
    `<xf numFmtId="${num}" fontId="${f}" fillId="${fill}" borderId="${borda}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${extra || ''}${
      alinha ? ` applyAlignment="1"><alignment ${alinha}/></xf>` : '/>'
    }`;
  const lado = (tag, corLinha) => (corLinha ? `<${tag} style="thin"><color rgb="FF${corLinha}"/></${tag}>` : `<${tag}/>`);
  const borda = (e, d, c, b) => `<border>${lado('left', e)}${lado('right', d)}${lado('top', c)}${lado('bottom', b)}<diagonal/></border>`;
  const fundo = (hex) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${hex}"/><bgColor indexed="64"/></patternFill></fill>`;
  const FORMATOS = ['0.0%', 'dd/mm/yyyy']; // numFmtId 164 em diante
  const FONTES = [
    fonte('<sz val="11"/>', '1F2933'),
    fonte('<b/><sz val="18"/>', VERDE),
    fonte('<sz val="10"/>', '667085'),
    fonte('<b/><sz val="11"/>', 'FFFFFF'),
    fonte('<u/><sz val="11"/>', '0B5CAD'),
    fonte('<b/><sz val="11"/>', '1F2933'),
    fonte('<b/><sz val="13"/>', '1F2933'),
    fonte('<b/><sz val="11"/>', '9A5B00'),
  ];
  const FUNDOS = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>', fundo(VERDE)];
  const BORDAS = [borda(), borda('', '', '', 'DDE2E8'), borda('', '', '667085', '')];
  const XFS = [
    xf(0, 0, 0, 0),
    xf(0, 1, 0, 0),
    xf(0, 2, 0, 0),
    xf(0, 3, 2, 0, 'vertical="center" wrapText="1"'),
    xf(49, 0, 0, 0),
    xf(3, 0, 0, 1, 'horizontal="center" vertical="center"'),
    xf(164, 0, 0, 1, 'horizontal="center" vertical="center"'),
    xf(165, 0, 0, 0, 'horizontal="left"'),
    xf(0, 0, 0, 1, 'vertical="center" wrapText="1"'),
    xf(0, 4, 0, 1, 'vertical="center"'),
    xf(0, 5, 0, 2),
    xf(3, 5, 0, 2, 'horizontal="center"'),
    xf(164, 5, 0, 2, 'horizontal="center"'),
    xf(0, 6, 0, 0),
    xf(0, 7, 0, 0),
    xf(0, 0, 0, 0, '', ' pivotButton="1"'),
    xf(0, 3, 2, 0, 'horizontal="center" vertical="center" wrapText="1"'),
    xf(4, 0, 0, 1, 'vertical="center"'),
    xf(4, 5, 0, 2),
  ];

  /**
   * Estilo fora da lista E, para abas desenhadas (js/painel-excel.js). Devolve a posição em cellXfs; pedir de novo o mesmo
   * estilo devolve a mesma. o: { tam, negrito, cor, fundo, borda: [esquerda, direita, cima, baixo] (cores), num (formato do
   * Excel), h, v (alinhamento), quebra (texto em várias linhas), recuo }.
   */
  function estilo(pasta, o) {
    const x = pasta.estilos || (pasta.estilos = { formatos: FORMATOS.slice(), fontes: FONTES.slice(), fundos: FUNDOS.slice(), bordas: BORDAS.slice(), xfs: XFS.slice() });
    const posicao = (lista, v) => {
      const i = lista.indexOf(v);
      return i < 0 ? lista.push(v) - 1 : i;
    };
    const alinha = `${o.h ? `horizontal="${o.h}" ` : ''}vertical="${o.v || 'center'}"${o.quebra ? ' wrapText="1"' : ''}${o.recuo ? ` indent="${o.recuo}"` : ''}`;
    return posicao(
      x.xfs,
      xf(
        o.num ? 164 + posicao(x.formatos, o.num) : 0,
        posicao(x.fontes, fonte(`${o.negrito ? '<b/>' : ''}<sz val="${o.tam || 11}"/>`, o.cor || '1F2933')),
        o.fundo ? posicao(x.fundos, fundo(o.fundo)) : 0,
        o.borda && o.borda.some(Boolean) ? posicao(x.bordas, borda(...o.borda)) : 0,
        alinha
      )
    );
  }

  function estilosXml(x) {
    const grupo = (tag, lista) => `<${tag} count="${lista.length}">${lista.join('')}</${tag}>`;
    return (
      `${XML}<styleSheet xmlns="${NS}">${grupo('numFmts', x.formatos.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`))}` +
      `${grupo('fonts', x.fontes)}${grupo('fills', x.fundos)}${grupo('borders', x.bordas)}` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${grupo('cellXfs', x.xfs)}` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/>' +
      '<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>'
    );
  }

  // Destaque 1: verde menos saturado que o do site, porque a tabela e os botões usam tons claros dele.
  const cor = (nome, hex) => `<a:${nome}><a:srgbClr val="${hex}"/></a:${nome}>`;
  const preenche = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const linhaTema = `<a:ln w="9525">${preenche}</a:ln>`;
  const efeito = '<a:effectStyle><a:effectLst/></a:effectStyle>';
  const TEMA =
    `${XML}<a:theme xmlns:a="${NS_A}" name="Relatorio"><a:themeElements><a:clrScheme name="Relatorio">` +
    `${cor('dk1', '1F2933')}${cor('lt1', 'FFFFFF')}${cor('dk2', '344054')}${cor('lt2', 'F2F4F7')}${cor('accent1', '4A7F6D')}${cor('accent2', '0B5CAD')}` +
    `${cor('accent3', '667085')}${cor('accent4', '9A5B00')}${cor('accent5', '4A7C9B')}${cor('accent6', '6B8E5A')}${cor('hlink', '0B5CAD')}${cor('folHlink', '5B4B8A')}</a:clrScheme>` +
    '<a:fontScheme name="Relatorio"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
    `<a:fmtScheme name="Relatorio"><a:fillStyleLst>${preenche.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${linhaTema.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${efeito.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${preenche.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

  /** Pasta de trabalho em construção: abas, arquivos e textos compartilhados. */
  function novaPasta() {
    const textos = new Map();
    let usos = 0;
    return {
      arquivos: {},
      tipos: [],
      abas: [],
      tabelas: 0,
      nomes: [],
      idTexto(v) {
        usos++;
        const t = limparTexto(v).slice(0, 32000);
        if (!textos.has(t)) textos.set(t, textos.size);
        return textos.get(t);
      },
      xmlTextos() {
        const si = [...textos.keys()].map((t) => `<si><t xml:space="preserve">${esc(t)}</t></si>`).join('');
        return `${XML}<sst xmlns="${NS}" count="${usos}" uniqueCount="${textos.size}">${si}</sst>`;
      },
    };
  }

  /** v: texto, número, null (vazio), { f: fórmula, v: valor já calculado } ou { partes: [{ t, cor, tam, negrito }] } (texto em cores). */
  function celula(pasta, c, r, v, s) {
    const at = `r="${letra(c)}${r}"${s ? ` s="${s}"` : ''}`;
    if (v == null || v === '') return s ? `<c ${at}/>` : '';
    if (typeof v === 'number') return `<c ${at}><v>${v}</v></c>`;
    if (v.partes) {
      const parte = (p) =>
        `<r><rPr>${p.negrito ? '<b/>' : ''}<sz val="${p.tam || 11}"/><color rgb="FF${p.cor || '1F2933'}"/><rFont val="Calibri"/><family val="2"/></rPr><t xml:space="preserve">${esc(p.t)}</t></r>`;
      return `<c ${at} t="inlineStr"><is>${v.partes.map(parte).join('')}</is></c>`;
    }
    if (typeof v === 'object') {
      const t = typeof v.v === 'string';
      return `<c ${at}${t ? ' t="str"' : ''}><f>${esc(v.f)}</f><v>${esc(v.v)}</v></c>`;
    }
    return `<c ${at} t="s"><v>${pasta.idTexto(v)}</v></c>`;
  }
  const linhaXml = (r, celulas, altura) => `<row r="${r}"${altura ? ` ht="${altura}" customHeight="1"` : ''}>${celulas.join('')}</row>`;

  /**
   * Barras dentro das células (0 = vazia, 1 = cheia), de cor lisa: o Excel 2007 só faz com degradê, o resto vai na extensão.
   * barras: [{ ref, cor }].
   */
  function barrasXml(barras) {
    const id = (i) => `{7B1C0F00-0000-4000-8000-${String(i + 1).padStart(12, '0')}}`;
    const limites = (tag, valor) => [0, 1].map((v) => valor(tag, v)).join('');
    return {
      regras: barras
        .map(
          (b, i) =>
            `<conditionalFormatting sqref="${b.ref}"><cfRule type="dataBar" priority="${i + 1}"><dataBar showValue="0">${limites('cfvo', (t, v) => `<${t} type="num" val="${v}"/>`)}<color rgb="FF${b.cor}"/></dataBar>` +
            `<extLst><ext uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}" xmlns:x14="${NS_X14}"><x14:id>${id(i)}</x14:id></ext></extLst></cfRule></conditionalFormatting>`
        )
        .join(''),
      extensao:
        `<ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" xmlns:x14="${NS_X14}"><x14:conditionalFormattings>` +
        barras
          .map(
            (b, i) =>
              `<x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:cfRule type="dataBar" id="${id(i)}"><x14:dataBar minLength="0" maxLength="100" showValue="0" gradient="0">` +
              `${limites('x14:cfvo', (t, v) => `<${t} type="num"><xm:f>${v}</xm:f></${t}>`)}<x14:negativeFillColor rgb="FFB42318"/><x14:axisColor rgb="FF000000"/></x14:dataBar></x14:cfRule><xm:sqref>${b.ref}</xm:sqref></x14:conditionalFormatting>`
          )
          .join('') +
        '</x14:conditionalFormattings></ext>',
    };
  }

  /**
   * o: { nome, cor (da guia), linhas, larguras, semGrade, congelar, repetir (linha do título na impressão), tabelas, links,
   * desenho, dinamica, filtros, mesclar ([refs]), barras (barrasXml), retrato (imprime em pé) }.
   */
  function adicionarAba(pasta, o) {
    const n = pasta.abas.length + 1;
    const rels = [];
    const relacionar = (tipo, alvo) => {
      rels.push(`<Relationship Id="rId${rels.length + 1}" Type="${tipo}" Target="${alvo}"/>`);
      return `rId${rels.length}`;
    };
    let fim = '';
    const barras = o.barras && o.barras.length ? barrasXml(o.barras) : { regras: '', extensao: '' };
    let extensoes = barras.extensao;
    if (o.desenho) {
      const id = relacionar(`${REL}drawing`, `../drawings/${o.desenho}.xml`);
      fim += `<drawing r:id="${id}"/>`;
    }
    const partes = (o.tabelas || []).map((t) => `<tablePart r:id="${relacionar(`${REL}table`, `../tables/${t}.xml`)}"/>`);
    if (partes.length) fim += `<tableParts count="${partes.length}">${partes.join('')}</tableParts>`;
    if (o.dinamica) relacionar(`${REL}pivotTable`, `../pivotTables/${o.dinamica}.xml`);
    if (o.filtros) {
      const id = relacionar(`${REL_MS}slicer`, `../slicers/${o.filtros.arquivo}.xml`);
      const x14 = `xmlns:x14="${NS_X14}"`;
      extensoes += o.filtros.deTabela
        ? `<ext uri="{3A4CF648-6AED-40f4-86FF-DC5316D8AED3}" xmlns:x15="${NS_X15}"><x14:slicerList ${x14}><x14:slicer r:id="${id}"/></x14:slicerList></ext>`
        : `<ext uri="{A8765BA9-456A-4dab-B4F3-ACF838C121DE}" ${x14}><x14:slicerList><x14:slicer r:id="${id}"/></x14:slicerList></ext>`;
    }
    if (extensoes) fim += `<extLst>${extensoes}</extLst>`;
    const painel = o.congelar
      ? `<pane ySplit="${o.congelar}" topLeftCell="A${o.congelar + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${o.congelar + 1}" sqref="A${o.congelar + 1}"/>`
      : '';
    const cols = o.larguras
      .map((l, i) => {
        const w = typeof l === 'object' ? l : { w: l };
        return `<col min="${i + 1}" max="${i + 1}" width="${w.w}" customWidth="1"${w.oculta ? ' hidden="1"' : ''}/>`;
      })
      .join('');
    const links = o.links && o.links.length ? `<hyperlinks>${o.links.map((l) => `<hyperlink ref="${l.ref}" location="${esc(l.destino)}" display="${esc(l.texto)}"/>`).join('')}</hyperlinks>` : '';
    const mesclas = o.mesclar && o.mesclar.length ? `<mergeCells count="${o.mesclar.length}">${o.mesclar.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
    const xml =
      `${XML}<worksheet xmlns="${NS}" xmlns:r="${NS_R}"><sheetPr><tabColor rgb="FF${o.cor || 'A6B0BC'}"/><pageSetUpPr fitToPage="1"/></sheetPr>` +
      `<sheetViews><sheetView${o.semGrade ? ' showGridLines="0"' : ''}${n === 1 ? ' tabSelected="1"' : ''} workbookViewId="0">${painel}</sheetView></sheetViews>` +
      `<sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${o.linhas.join('')}</sheetData>${mesclas}${barras.regras}${links}` +
      `<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${o.retrato ? 'portrait' : 'landscape'}" fitToWidth="1" fitToHeight="0"/>` +
      `${fim}</worksheet>`;
    pasta.arquivos[`xl/worksheets/sheet${n}.xml`] = xml;
    pasta.tipos.push([`/xl/worksheets/sheet${n}.xml`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml']);
    if (rels.length) pasta.arquivos[`xl/worksheets/_rels/sheet${n}.xml.rels`] = relsXml(rels);
    if (o.repetir) pasta.nomes.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${n - 1}">'${esc(o.nome)}'!$${o.repetir}:$${o.repetir}</definedName>`);
    pasta.abas.push({ nome: o.nome, n });
    return n;
  }
  const relsXml = (rels) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`;

  function adicionarTabela(pasta, nome, ref, colunas) {
    const id = ++pasta.tabelas;
    pasta.arquivos[`xl/tables/table${id}.xml`] =
      `${XML}<table xmlns="${NS}" id="${id}" name="${nome}" displayName="${nome}" ref="${ref}" totalsRowShown="0"><autoFilter ref="${ref}"/>` +
      `<tableColumns count="${colunas.length}">${colunas.map((c, i) => `<tableColumn id="${i + 1}" name="${esc(c)}"/>`).join('')}</tableColumns>` +
      '<tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>';
    pasta.tipos.push([`/xl/tables/table${id}.xml`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml']);
    return `table${id}`;
  }

  const ancora = (de, ate, dentro, modo) =>
    `<xdr:twoCellAnchor editAs="${modo}"><xdr:from><xdr:col>${de[0]}</xdr:col><xdr:colOff>${de[2] || 0}</xdr:colOff><xdr:row>${de[1]}</xdr:row><xdr:rowOff>${de[3] || 0}</xdr:rowOff></xdr:from>` +
    `<xdr:to><xdr:col>${ate[0]}</xdr:col><xdr:colOff>${ate[2] || 0}</xdr:colOff><xdr:row>${ate[1]}</xdr:row><xdr:rowOff>${ate[3] || 0}</xdr:rowOff></xdr:to>${dentro}<xdr:clientData/></xdr:twoCellAnchor>`;

  const quadro = (id, nome, uri, conteudo) =>
    `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${id}" name="${esc(nome)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>` +
    `<a:graphic><a:graphicData uri="${uri}">${conteudo}</a:graphicData></a:graphic></xdr:graphicFrame>`;

  /** Botões de filtro (segmentação de dados) em uma aba. */
  function desenhoDeFiltros(filtros, deTabela) {
    const requer = deTabela
      ? 'xmlns:sle15="http://schemas.microsoft.com/office/drawing/2012/slicer" Requires="sle15"'
      : 'xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14"';
    return filtros
      .map((f, i) => {
        const uri = 'http://schemas.microsoft.com/office/drawing/2010/slicer';
        const alt =
          '<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="0" name=""/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1800000" cy="900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr>' +
          '<xdr:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="pt-BR" sz="1000"/><a:t>Botões de filtro disponíveis no Excel 2013 ou mais novo.</a:t></a:r></a:p></xdr:txBody></xdr:sp>';
        return ancora(
          f.de,
          f.ate,
          `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice ${requer}>${quadro(
            i + 2,
            f.nome,
            uri,
            `<sle:slicer xmlns:sle="${uri}" name="${esc(f.nome)}"/>`
          )}</mc:Choice><mc:Fallback>${alt}</mc:Fallback></mc:AlternateContent>`,
          deTabela ? 'absolute' : 'oneCell'
        );
      })
      .join('');
  }
  const desenhoXml = (dentro) => `${XML}<xdr:wsDr xmlns:xdr="${NS_XDR}" xmlns:a="${NS_A}">${dentro}</xdr:wsDr>`;

  /** Barras de uma cor só: comparação de quantidade, com o valor em cada barra. */
  function graficoXml(aba, linhaIni, linhaFim, grupos, valores) {
    const ref = (col) => `'${aba}'!$${col}$${linhaIni}:$${col}$${linhaFim}`;
    const pts = (lista) => `<c:ptCount val="${lista.length}"/>${lista.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}`;
    const texto = (tam, corTexto, negrito) =>
      `<a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${tam}" b="${negrito ? 1 : 0}"><a:solidFill><a:srgbClr val="${corTexto}"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="pt-BR"/></a:p>`;
    return (
      `${XML}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="${NS_A}" xmlns:r="${NS_R}"><c:roundedCorners val="0"/><c:chart>` +
      '<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200" b="1"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill></a:defRPr></a:pPr><a:r><a:rPr lang="pt-BR" sz="1200" b="1"><a:solidFill><a:srgbClr val="1F2933"/></a:solidFill></a:rPr><a:t>Fornecedores por classificação</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>' +
      '<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/><c:barChart><c:barDir val="bar"/><c:grouping val="clustered"/><c:varyColors val="0"/>' +
      `<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>'${aba}'!$C$${linhaIni - 1}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>Fornecedores</c:v></c:pt></c:strCache></c:strRef></c:tx>` +
      `<c:spPr><a:solidFill><a:srgbClr val="${VERDE}"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/>` +
      `<c:dLbls><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:txPr>${texto(1000, '1F2933', true)}</c:txPr><c:dLblPos val="outEnd"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>` +
      `<c:cat><c:strRef><c:f>${ref('B')}</c:f><c:strCache>${pts(grupos)}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>${ref('C')}</c:f><c:numCache><c:formatCode>#,##0</c:formatCode>${pts(valores)}</c:numCache></c:numRef></c:val></c:ser>` +
      '<c:gapWidth val="70"/><c:axId val="111"/><c:axId val="222"/></c:barChart>' +
      `<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="maxMin"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="C8CFD8"/></a:solidFill></a:ln></c:spPr><c:txPr>${texto(1000, '344054')}</c:txPr><c:crossAx val="222"/><c:crosses val="autoZero"/></c:catAx>` +
      '<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling><c:delete val="1"/><c:axPos val="t"/><c:numFmt formatCode="#,##0" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="111"/><c:crosses val="autoZero"/></c:valAx>' +
      '</c:plotArea><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="DDE2E8"/></a:solidFill></a:ln></c:spPr></c:chartSpace>'
    );
  }

  // ---------------------------------------------------------------- abas

  const COLUNAS = [
    { t: 'Classificação', v: (f) => f.classificacao, w: 32 },
    { t: 'Fornecedor', v: (f) => f.nome, w: 46 },
    { t: 'CNPJ', v: (f) => f.cnpj, w: 21, s: E.texto },
    { t: 'MEI', v: (f) => f.mei, w: 14 },
    { t: 'IBS e CBS a partir de', v: (f) => dataExcel(f.inicio), w: 22, s: E.data },
    { t: 'Situação cadastral', v: (f) => f.cadastral, w: 20 },
    { t: 'Motivo para conferir', v: (f) => f.motivo, w: 38 },
    { t: 'Situação no Simples Nacional', v: (f) => f.simples, w: 44 },
    { t: 'Situação no SIMEI', v: (f) => f.simei, w: 38 },
    { t: 'Situação no Regime Regular do IBS', v: (f) => f.ibs, w: 36 },
    { t: 'Situação no Regime Regular da CBS', v: (f) => f.cbs, w: 36 },
    { t: 'Linha na planilha', v: (f) => f.linhas, w: 18, s: E.texto },
    { t: 'Observação', v: (f) => f.observacao, w: 70 },
    { t: 'Fornecedor e CNPJ', v: (f) => f.chave, w: 60, oculta: true },
  ];
  const coluna = (t) => COLUNAS.findIndex((c) => c.t === t);
  const VAZIO = 'Nenhum fornecedor neste grupo.';

  function linhasDeTabela(pasta, colunas, dados, inicio) {
    const cab = linhaXml(inicio, colunas.map((c, i) => celula(pasta, i, inicio, c.t, E.cabecalho)), 30);
    return [cab].concat(dados.map((d, k) => linhaXml(inicio + 1 + k, colunas.map((c, i) => celula(pasta, i, inicio + 1 + k, c.v(d), c.s)))));
  }

  /** Aba só com a tabela, a partir de A1. */
  function abaLista(pasta, o) {
    const tem = o.dados.length > 0;
    const linhas = linhasDeTabela(pasta, o.colunas, o.dados, 1);
    const tabelas = [];
    if (tem) tabelas.push(adicionarTabela(pasta, o.tabela, `A1:${letra(o.colunas.length - 1)}${o.dados.length + 1}`, o.colunas.map((c) => c.t)));
    else linhas.push(linhaXml(2, [celula(pasta, 0, 2, VAZIO, E.suave)]));
    adicionarAba(pasta, { nome: o.nome, cor: o.cor, linhas, tabelas, congelar: 1, repetir: 1, larguras: o.colunas.map((c) => c.w) });
  }

  function abaResumo(pasta, fornecedores, info) {
    const total = contar(fornecedores);
    const n = fornecedores.length;
    const mei = (id) => fornecedores.filter((f) => f.grupo === id && f.mei === 'Sim').length;
    const ini = 6;
    const fim = ini + GRUPOS.length - 1;
    const rTotal = fim + 1;
    const aviso = total.conferir ? `${total.conferir} a conferir antes de usar: veja a aba “A conferir”.` : 'Todos os fornecedores estão classificados.';
    const linhas = [
      linhaXml(1, [celula(pasta, 1, 1, 'Relatório de fornecedores', E.titulo)], 28),
      linhaXml(2, [celula(pasta, 1, 2, `${info.arquivo ? `Arquivo: ${info.arquivo}  ·  ` : ''}Gerado em ${info.data}  ·  Um fornecedor por CNPJ`, E.suave)]),
      linhaXml(3, [
        celula(pasta, 1, 3, { f: `IF(C${fim}>0,C${fim}&" a conferir antes de usar: veja a aba “A conferir”.","Todos os fornecedores estão classificados.")`, v: aviso }, E.aviso),
      ]),
      linhaXml(ini - 1, ['Classificação', 'Fornecedores', '% do total', 'Dos quais MEI', 'O que significa'].map((t, i) => celula(pasta, i + 1, ini - 1, t, i >= 1 && i <= 3 ? E.cabecalhoCentro : E.cabecalho)), 24),
    ];
    GRUPOS.forEach((g, i) => {
      const r = ini + i;
      linhas.push(
        linhaXml(
          r,
          [
            celula(pasta, 1, r, g.nome, E.link),
            celula(pasta, 2, r, { f: `COUNTIF(Fornecedores[Classificação],B${r})`, v: total[g.id] }, E.inteiro),
            celula(pasta, 3, r, { f: `IF(C$${rTotal}=0,0,C${r}/C$${rTotal})`, v: n ? total[g.id] / n : 0 }, E.porcento),
            celula(pasta, 4, r, { f: `COUNTIFS(Fornecedores[Classificação],B${r},Fornecedores[MEI],"Sim")`, v: mei(g.id) }, E.inteiro),
            celula(pasta, 5, r, g.significado, E.quebra),
          ],
          36
        )
      );
    });
    linhas.push(
      linhaXml(rTotal, [
        celula(pasta, 1, rTotal, 'Total', E.totalTexto),
        celula(pasta, 2, rTotal, { f: `SUM(C${ini}:C${fim})`, v: n }, E.totalInteiro),
        celula(pasta, 3, rTotal, { f: `SUM(D${ini}:D${fim})`, v: n ? 1 : 0 }, E.totalPorcento),
        celula(pasta, 4, rTotal, { f: `SUM(E${ini}:E${fim})`, v: GRUPOS.reduce((s, g) => s + mei(g.id), 0) }, E.totalInteiro),
        celula(pasta, 5, rTotal, '', E.totalTexto),
      ])
    );

    // Ao lado do gráfico: como usar e os motivos de conferência.
    const direita = [[rTotal + 2, 'Como usar', E.subtitulo]];
    [
      'Fornecedores: lista completa com botões de filtro no topo. Clique em um grupo para ver só ele.',
      'Tabela dinâmica: clique no + para abrir os fornecedores de cada grupo.',
      'Simples puro, Simples com IBS e CBS, Não é Simples e A conferir: uma lista pronta por grupo.',
      'Consulta completa: uma linha por linha da sua planilha, na ordem original.',
      'Se mudar a Classificação na aba Fornecedores, o Resumo se atualiza; na Tabela dinâmica, use Dados > Atualizar Tudo. As listas por grupo são fixas.',
    ].forEach((t, i) => direita.push([rTotal + 3 + i, t, E.quebra]));
    let r = rTotal + 9;
    const motivos = new Map();
    for (const f of fornecedores) if (f.motivo) motivos.set(f.motivo, (motivos.get(f.motivo) || 0) + 1);
    if (motivos.size) {
      direita.push([r++, 'Por que conferir', E.subtitulo]);
      for (const [m, q] of [...motivos].sort((a, b) => b[1] - a[1])) direita.push([r++, `${q}  ·  ${m}`, E.quebra]);
    }
    direita.forEach(([linha, t, s]) => linhas.push(linhaXml(linha, [celula(pasta, 5, linha, t, s)], s === E.quebra && t.length > 95 ? 32 : 18)));

    pasta.arquivos['xl/charts/chart1.xml'] = graficoXml('Resumo', ini, fim, GRUPOS.map((g) => g.nome), GRUPOS.map((g) => total[g.id]));
    pasta.tipos.push(['/xl/charts/chart1.xml', 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml']);
    pasta.arquivos['xl/drawings/drawing1.xml'] = desenhoXml(
      ancora(
        [1, rTotal + 1],
        [4, rTotal + 16, 900000],
        quadro(2, 'Fornecedores por classificação', 'http://schemas.openxmlformats.org/drawingml/2006/chart', `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="${NS_R}" r:id="rId1"/>`),
        'oneCell'
      )
    );
    pasta.arquivos['xl/drawings/_rels/drawing1.xml.rels'] = relsXml([`<Relationship Id="rId1" Type="${REL}chart" Target="../charts/chart1.xml"/>`]);
    pasta.tipos.push(['/xl/drawings/drawing1.xml', 'application/vnd.openxmlformats-officedocument.drawing+xml']);
    adicionarAba(pasta, {
      nome: 'Resumo',
      cor: VERDE,
      semGrade: true,
      linhas,
      desenho: 'drawing1',
      larguras: [2, 34, 15, 13, 16, 100],
      links: GRUPOS.map((g, i) => ({ ref: `B${ini + i}`, destino: `'${g.aba}'!A1`, texto: g.nome })),
    });
  }

  // Campos com botão de filtro; os mesmos na lista e na tabela dinâmica.
  const FILTROS = ['Classificação', 'MEI', 'Situação cadastral'];
  const nomeFiltro = (t, sufixo) => `${t} ${sufixo}`;
  const nomeCache = (i, sufixo) => `Segmentacao_${sufixo}${i + 1}`;
  const slicersXml = (lista) =>
    `${XML}<slicers xmlns="${NS_X14}">${lista
      .map((f) => `<slicer name="${esc(f.nome)}" cache="${f.cache}" caption="${esc(f.titulo)}"${f.colunas > 1 ? ` columnCount="${f.colunas}"` : ''} rowHeight="241300"/>`)
      .join('')}</slicers>`;

  function abaFornecedores(pasta, fornecedores) {
    const inicio = 9;
    const linhas = [
      linhaXml(1, [celula(pasta, 0, 1, 'Fornecedores', E.titulo)], 28),
      linhaXml(2, [celula(pasta, 0, 2, 'Clique nos botões para filtrar. Segure Ctrl para marcar mais de um; o funil com X limpa o filtro.', E.suave)]),
    ].concat(linhasDeTabela(pasta, COLUNAS, fornecedores, inicio));
    const tabela = adicionarTabela(pasta, 'Fornecedores', `A${inicio}:${letra(COLUNAS.length - 1)}${inicio + fornecedores.length}`, COLUNAS.map((c) => c.t));
    const idTabela = pasta.tabelas;
    const pos = [
      { de: [0, 2, 60000, 60000], ate: [1, 7, 2600000, 120000], colunas: 2 },
      { de: [1, 2, 2700000, 60000], ate: [4, 7, 300000, 120000], colunas: 2 },
      { de: [4, 2, 400000, 60000], ate: [6, 7, 1900000, 120000], colunas: 3 },
    ];
    const filtros = FILTROS.map((t, i) => Object.assign({ titulo: t, nome: nomeFiltro(t, 'lista'), cache: nomeCache(i, 'Lista') }, pos[i]));
    filtros.forEach((f) => {
      pasta.caches.push({
        nome: f.cache,
        deTabela: true,
        xml: `${XML}<slicerCacheDefinition xmlns="${NS_X14}" xmlns:x="${NS}" name="${f.cache}" sourceName="${esc(f.titulo)}"><extLst><x:ext uri="{2F2917AC-EB37-4324-AD4E-5DD8C200BD13}" xmlns:x15="${NS_X15}"><x15:tableSlicerCache tableId="${idTabela}" column="${coluna(f.titulo) + 1}"/></x:ext></extLst></slicerCacheDefinition>`,
      });
    });
    pasta.arquivos['xl/slicers/slicer1.xml'] = slicersXml(filtros);
    pasta.arquivos['xl/drawings/drawing2.xml'] = desenhoXml(desenhoDeFiltros(filtros, true));
    pasta.tipos.push(['/xl/slicers/slicer1.xml', 'application/vnd.ms-excel.slicer+xml'], ['/xl/drawings/drawing2.xml', 'application/vnd.openxmlformats-officedocument.drawing+xml']);
    adicionarAba(pasta, {
      nome: 'Fornecedores',
      cor: VERDE,
      semGrade: true,
      linhas,
      tabelas: [tabela],
      desenho: 'drawing2',
      filtros: { arquivo: 'slicer1', deTabela: true },
      congelar: inicio,
      repetir: inicio,
      larguras: COLUNAS.map((c) => ({ w: c.w, oculta: c.oculta })),
    });
  }

  const ID_CACHE = 20270101;

  /** Tabela dinâmica: grupos recolhidos (o + abre os fornecedores). O Excel recalcula ao abrir o arquivo. */
  function abaDinamica(pasta, fornecedores) {
    const total = contar(fornecedores);
    const n = fornecedores.length;
    const presentes = GRUPOS.filter((g) => total[g.id]);
    const inicio = 5;
    const unicos = (t) => {
      const c = COLUNAS[coluna(t)];
      return [...new Set(fornecedores.map(c.v))];
    };
    const itens = {
      Classificação: presentes.map((g) => g.nome),
      MEI: unicos('MEI').sort(),
      'Situação cadastral': unicos('Situação cadastral').sort(),
      'Fornecedor e CNPJ': unicos('Fornecedor e CNPJ').sort((a, b) => a.localeCompare(b, 'pt-BR')),
    };
    const iGrupo = coluna('Classificação');
    const iChave = coluna('Fornecedor e CNPJ');

    pasta.arquivos['xl/pivotCache/pivotCacheDefinition1.xml'] =
      `${XML}<pivotCacheDefinition xmlns="${NS}" xmlns:r="${NS_R}" saveData="0" refreshOnLoad="1" refreshedBy="Relatorio" createdVersion="5" refreshedVersion="5" minRefreshableVersion="3" recordCount="0">` +
      '<cacheSource type="worksheet"><worksheetSource name="Fornecedores"/></cacheSource>' +
      `<cacheFields count="${COLUNAS.length}">${COLUNAS.map((c) => {
        const l = itens[c.t];
        const si = l ? `<sharedItems count="${l.length}">${l.map((v) => `<s v="${esc(v)}"/>`).join('')}</sharedItems>` : '<sharedItems/>';
        return `<cacheField name="${esc(c.t)}" numFmtId="0">${si}</cacheField>`;
      }).join('')}</cacheFields>` +
      `<extLst><ext uri="{725AE2AE-9491-48be-B2B4-4EB974FC3084}" xmlns:x14="${NS_X14}"><x14:pivotCacheDefinition pivotCacheId="${ID_CACHE}"/></ext></extLst></pivotCacheDefinition>`;
    pasta.tipos.push(['/xl/pivotCache/pivotCacheDefinition1.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheDefinition+xml']);

    const campos = COLUNAS.map((c, i) => {
      const l = itens[c.t];
      if (!l) return '<pivotField showAll="0"/>';
      const eixo = i === iGrupo || i === iChave ? ' axis="axisRow"' : '';
      const recolhe = i === iGrupo ? ' sd="0"' : '';
      return `<pivotField${eixo}${i === iChave ? ' dataField="1"' : ''} showAll="0"><items count="${l.length + 1}">${l.map((v, k) => `<item${recolhe} x="${k}"/>`).join('')}<item t="default"/></items></pivotField>`;
    });
    const ultima = inicio + presentes.length + 1;
    pasta.arquivos['xl/pivotTables/pivotTable1.xml'] =
      `${XML}<pivotTableDefinition xmlns="${NS}" name="TabelaDinamica" cacheId="1" applyNumberFormats="0" applyBorderFormats="0" applyFontFormats="0" applyPatternFormats="0" applyAlignmentFormats="0" applyWidthHeightFormats="1" dataCaption="Valores" updatedVersion="5" minRefreshableVersion="3" itemPrintTitles="1" createdVersion="5" indent="0" outline="1" outlineData="1" multipleFieldFilters="0" rowHeaderCaption="Classificação e fornecedor" grandTotalCaption="Total">` +
      `<location ref="A${inicio}:C${ultima}" firstHeaderRow="0" firstDataRow="1" firstDataCol="1"/>` +
      `<pivotFields count="${COLUNAS.length}">${campos.join('')}</pivotFields>` +
      `<rowFields count="2"><field x="${iGrupo}"/><field x="${iChave}"/></rowFields>` +
      `<rowItems count="${presentes.length + 1}">${presentes.map((g, k) => `<i><x${k ? ` v="${k}"` : ''}/></i>`).join('')}<i t="grand"><x/></i></rowItems>` +
      '<colFields count="1"><field x="-2"/></colFields><colItems count="2"><i><x/></i><i i="1"><x v="1"/></i></colItems>' +
      `<dataFields count="2"><dataField name="Quantidade" fld="${iChave}" subtotal="count" baseField="0" baseItem="0" numFmtId="3"/><dataField name="% do total" fld="${iChave}" subtotal="count" showDataAs="percentOfTotal" baseField="0" baseItem="0" numFmtId="164"/></dataFields>` +
      '<pivotTableStyleInfo name="PivotStyleLight16" showRowHeaders="1" showColHeaders="1" showRowStripes="0" showColStripes="0" showLastColumn="1"/>' +
      `<extLst><ext uri="{962EF5D1-5CA2-4c93-8EF4-DBF5C05439D2}" xmlns:x14="${NS_X14}"><x14:pivotTableDefinition hideValuesRow="1"/></ext></extLst></pivotTableDefinition>`;
    pasta.arquivos['xl/pivotTables/_rels/pivotTable1.xml.rels'] = relsXml([`<Relationship Id="rId1" Type="${REL}pivotCacheDefinition" Target="../pivotCache/pivotCacheDefinition1.xml"/>`]);
    pasta.tipos.push(['/xl/pivotTables/pivotTable1.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.pivotTable+xml']);

    const filtros = FILTROS.map((t, i) => ({
      titulo: t,
      nome: nomeFiltro(t, 'dinâmica'),
      cache: nomeCache(i, 'Dinamica'),
      de: [4, [3, 14, 23][i], 0, 0],
      ate: [5, [13, 22, 35][i], 0, 0],
      colunas: 1,
    }));
    const aba = pasta.abas.length + 1;
    filtros.forEach((f) => {
      const l = itens[f.titulo];
      pasta.caches.push({
        nome: f.cache,
        deTabela: false,
        xml: `${XML}<slicerCacheDefinition xmlns="${NS_X14}" name="${f.cache}" sourceName="${esc(f.titulo)}"><pivotTables><pivotTable tabId="${aba}" name="TabelaDinamica"/></pivotTables><data><tabular pivotCacheId="${ID_CACHE}"><items count="${l.length}">${l.map((v, k) => `<i x="${k}" s="1"/>`).join('')}</items></tabular></data></slicerCacheDefinition>`,
      });
    });
    pasta.arquivos['xl/slicers/slicer2.xml'] = slicersXml(filtros);
    pasta.arquivos['xl/drawings/drawing3.xml'] = desenhoXml(desenhoDeFiltros(filtros, false));
    pasta.tipos.push(['/xl/slicers/slicer2.xml', 'application/vnd.ms-excel.slicer+xml'], ['/xl/drawings/drawing3.xml', 'application/vnd.openxmlformats-officedocument.drawing+xml']);

    // Os valores também vão nas células: aparecem mesmo no Modo de Exibição Protegido, antes de o Excel recalcular.
    const linhas = [
      linhaXml(1, [celula(pasta, 0, 1, 'Tabela dinâmica', E.titulo)], 28),
      linhaXml(2, [celula(pasta, 0, 2, 'Clique no + para abrir os fornecedores do grupo. Os botões à direita filtram.', E.suave)]),
      linhaXml(inicio, [celula(pasta, 0, inicio, 'Classificação e fornecedor', E.dinamica), celula(pasta, 1, inicio, 'Quantidade'), celula(pasta, 2, inicio, '% do total')]),
    ];
    presentes.forEach((g, k) => linhas.push(linhaXml(inicio + 1 + k, [celula(pasta, 0, inicio + 1 + k, g.nome), celula(pasta, 1, inicio + 1 + k, total[g.id]), celula(pasta, 2, inicio + 1 + k, total[g.id] / n, E.porcento)])));
    linhas.push(linhaXml(ultima, [celula(pasta, 0, ultima, 'Total'), celula(pasta, 1, ultima, n), celula(pasta, 2, ultima, 1, E.porcento)]));
    adicionarAba(pasta, {
      nome: 'Tabela dinâmica',
      cor: VERDE,
      semGrade: true,
      linhas,
      desenho: 'drawing3',
      dinamica: 'pivotTable1',
      filtros: { arquivo: 'slicer2', deTabela: false },
      larguras: [70, 14, 14, 3, 34],
    });
  }

  /** info: { arquivo, data, colunas (da consulta completa), linhas (idem) }. Devolve os bytes do .xlsx. */
  async function gerar(JSZip, fornecedores, info) {
    if (!JSZip) throw new Error('a biblioteca de compactação (JSZip) não carregou; confira a internet e recarregue a página');
    if (!fornecedores.length) throw new Error('não há fornecedores para o relatório');
    const pasta = novaPasta();
    pasta.caches = [];
    abaResumo(pasta, fornecedores, info);
    abaDinamica(pasta, fornecedores);
    abaFornecedores(pasta, fornecedores);
    for (const g of GRUPOS) {
      const tirar = ['Classificação', 'Fornecedor e CNPJ'].concat(g.id === 'conferir' ? [] : ['Motivo para conferir']).concat(g.id === 'hibrido' ? [] : ['IBS e CBS a partir de']);
      abaLista(pasta, { nome: g.aba, tabela: g.tabela, colunas: COLUNAS.filter((c) => !tirar.includes(c.t)), dados: fornecedores.filter((f) => f.grupo === g.id) });
    }
    abaLista(pasta, {
      nome: 'Consulta completa',
      tabela: 'ConsultaCompleta',
      dados: info.linhas,
      colunas: info.colunas.map((t, i) => ({ t, v: (l) => l[i], w: i === 0 ? 46 : i === 1 ? 20 : i === info.colunas.length - 1 ? 70 : 36, s: i === 1 ? E.texto : 0 })),
    });
    return empacotar(JSZip, pasta);
  }

  /** Fecha a pasta de trabalho (workbook, estilos, tema, textos) e devolve os bytes do .xlsx. */
  async function empacotar(JSZip, pasta) {
    if (!JSZip) throw new Error('a biblioteca de compactação (JSZip) não carregou; confira a internet e recarregue a página');
    const caches = pasta.caches || [];
    const temDinamica = !!pasta.arquivos['xl/pivotCache/pivotCacheDefinition1.xml'];
    const rels = [];
    const relacionar = (tipo, alvo) => {
      rels.push(`<Relationship Id="rId${rels.length + 1}" Type="${tipo}" Target="${alvo}"/>`);
      return `rId${rels.length}`;
    };
    const abas = pasta.abas.map((a) => `<sheet name="${esc(a.nome)}" sheetId="${a.n}" r:id="${relacionar(`${REL}worksheet`, `worksheets/sheet${a.n}.xml`)}"/>`).join('');
    relacionar(`${REL}styles`, 'styles.xml');
    relacionar(`${REL}theme`, 'theme/theme1.xml');
    relacionar(`${REL}sharedStrings`, 'sharedStrings.xml');
    const idDinamica = temDinamica ? relacionar(`${REL}pivotCacheDefinition`, 'pivotCache/pivotCacheDefinition1.xml') : '';
    const filtros = { true: '', false: '' };
    caches.forEach((c, i) => {
      pasta.arquivos[`xl/slicerCaches/slicerCache${i + 1}.xml`] = c.xml;
      pasta.tipos.push([`/xl/slicerCaches/slicerCache${i + 1}.xml`, 'application/vnd.ms-excel.slicerCache+xml']);
      filtros[c.deTabela] += `<x14:slicerCache r:id="${relacionar(`${REL_MS}slicerCache`, `slicerCaches/slicerCache${i + 1}.xml`)}"/>`;
      pasta.nomes.push(`<definedName name="${c.nome}">#N/A</definedName>`);
    });
    const extensoes =
      (filtros.false ? `<ext uri="{BBE1A952-AA13-448e-AADC-164F8A28A991}" xmlns:x14="${NS_X14}"><x14:slicerCaches>${filtros.false}</x14:slicerCaches></ext>` : '') +
      (filtros.true ? `<ext uri="{46BE6895-7355-4a93-B00E-2C351335B9C9}" xmlns:x15="${NS_X15}"><x15:slicerCaches xmlns:x14="${NS_X14}">${filtros.true}</x15:slicerCaches></ext>` : '');
    pasta.arquivos['xl/workbook.xml'] =
      `${XML}<workbook xmlns="${NS}" xmlns:r="${NS_R}"><workbookPr/><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000" tabRatio="850"/></bookViews><sheets>${abas}</sheets>` +
      `${pasta.nomes.length ? `<definedNames>${pasta.nomes.join('')}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/>` +
      `${temDinamica ? `<pivotCaches><pivotCache cacheId="1" r:id="${idDinamica}"/></pivotCaches>` : ''}${extensoes ? `<extLst>${extensoes}</extLst>` : ''}</workbook>`;
    pasta.arquivos['xl/_rels/workbook.xml.rels'] = relsXml(rels);
    pasta.arquivos['xl/styles.xml'] = estilosXml(pasta.estilos || { formatos: FORMATOS, fontes: FONTES, fundos: FUNDOS, bordas: BORDAS, xfs: XFS });
    pasta.arquivos['xl/theme/theme1.xml'] = TEMA;
    pasta.arquivos['xl/sharedStrings.xml'] = pasta.xmlTextos();
    pasta.arquivos['_rels/.rels'] = relsXml([`<Relationship Id="rId1" Type="${REL}officeDocument" Target="xl/workbook.xml"/>`]);
    pasta.tipos.push(
      ['/xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'],
      ['/xl/styles.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml'],
      ['/xl/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml'],
      ['/xl/sharedStrings.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml']
    );

    const zip = new JSZip();
    zip.file(
      '[Content_Types].xml',
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${pasta.tipos
        .map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`)
        .join('')}</Types>`
    );
    for (const [caminho, xml] of Object.entries(pasta.arquivos)) zip.file(caminho, xml, { createFolders: false });
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }

  const nomeArquivo = (d) => `relatorio_fornecedores_${N.hojeISO(d)}.xlsx`;

  // Peças para montar outras planilhas com o mesmo visual (ex.: js/entradas.js).
  const planilha = { E, VERDE, novaPasta, celula, linhaXml, estilo, adicionarAba, adicionarTabela, letra, dataExcel, empacotar };

  return { GRUPOS, MOTIVO, classificar, montarFornecedores, contar, gerar, nomeArquivo, planilha };
});
