/*
 * Arquivos enviados, guardados na conta da empresa: no servidor (Supabase Storage, balde "arquivos", pasta com o id da
 * empresa) e numa cópia neste navegador (IndexedDB).
 * A planilha da Consulta em lote e os relatórios de Entradas e Faturamento voltam em qualquer computador, mesmo depois
 * de sair do sistema, até alguém da empresa clicar em Limpar.
 * A cópia do navegador poupa a internet: ao abrir a aba, o site só pergunta ao servidor qual é a versão de agora e
 * baixa o arquivo só se ela mudou (outro computador enviou outro).
 * Cada empresa só vê o que é dela (regras em supabase/9-arquivos-na-conta.sql; o administrador vê todas).
 * Sem o servidor (sem internet, ou o SQL ainda não rodou), funciona como antes: guarda só neste navegador, e o que
 * ficou só aqui sobe para a conta na próxima vez que o servidor responder.
 * Se nem o navegador deixar guardar (janela anônima, espaço cheio), o site funciona igual, só não lembra.
 */
(function () {
  'use strict';

  const BANCO = 'consultaSimples';
  const GAVETA = 'arquivos';
  const BALDE = 'arquivos';
  /** Arquivo maior que isto não é guardado (os relatórios do Domínio e as planilhas de fornecedores ficam bem abaixo). */
  const MAXIMO = 25 * 1024 * 1024;

  // ------------------------------------------------------------ neste navegador (IndexedDB)

  let aberto = null;
  function banco() {
    if (!aberto) {
      aberto = new Promise((ok, falha) => {
        if (!window.indexedDB) return falha(new Error('este navegador não guarda arquivos'));
        const pedido = window.indexedDB.open(BANCO, 1);
        pedido.onupgradeneeded = () => pedido.result.createObjectStore(GAVETA);
        pedido.onsuccess = () => {
          const db = pedido.result;
          db.onversionchange = () => {
            db.close();
            aberto = null;
          };
          ok(db);
        };
        pedido.onerror = () => falha(pedido.error);
        pedido.onblocked = () => falha(new Error('o banco do navegador está ocupado'));
      });
      aberto.catch(() => (aberto = null)); // tenta abrir de novo na próxima vez
    }
    return aberto;
  }

  /** Uma transação na gaveta; devolve o resultado do pedido que fazer() fez, depois de gravado. */
  async function mexer(modo, fazer) {
    const db = await banco();
    return new Promise((ok, falha) => {
      const t = db.transaction(GAVETA, modo);
      const pedido = fazer(t.objectStore(GAVETA));
      t.oncomplete = () => ok(pedido ? pedido.result : undefined);
      t.onerror = () => falha(t.error);
      t.onabort = () => falha(t.error || new Error('gravação cancelada'));
    });
  }

  /**
   * A cópia deste navegador. Cada registro: o que foi guardado + em (quando), assinatura (para não enviar de novo o que
   * não mudou), versao (o nome do arquivo no servidor) e nuvem (true = esta versão está na conta).
   * Um registro { apagado: true, em } quer dizer: limpo aqui, falta apagar no servidor.
   */
  const copia = {
    async ler(chave) {
      try {
        return (await mexer('readonly', (g) => g.get(chave))) || null;
      } catch (e) {
        console.warn(`Guardado (${chave}) não lido neste navegador:`, e);
        return null;
      }
    },
    async gravar(chave, registro) {
      try {
        await mexer('readwrite', (g) => g.put(registro, chave));
        return true;
      } catch (e) {
        console.warn(`Guardado (${chave}) não gravado neste navegador:`, e);
        return false;
      }
    },
    async apagar(chave) {
      try {
        await mexer('readwrite', (g) => g.delete(chave));
      } catch (e) {
        console.warn(`Guardado (${chave}) não apagado neste navegador:`, e);
      }
    },
  };

  // ------------------------------------------------------------ na conta (Supabase Storage)

  /** O balde de arquivos do Supabase, ou null se o login não está configurado nesta página. */
  function balde() {
    const S = window.Sessao;
    if (!S || typeof S.obterCliente !== 'function' || S.problemaConfig()) return null;
    try {
      return S.obterCliente().storage.from(BALDE);
    } catch (e) {
      return null;
    }
  }

  /** Pasta de cada nome: <empresa>/mov_entradas. Cada versão é um arquivo dentro dela (<instante>-<sorteio>.bin). */
  const pastaDe = (empresaId, nome) => `${empresaId}/${String(nome).replace(/[^\w.-]/g, '_')}`;
  const VERSAO = /^\d+-[a-z0-9]+\.bin$/;

  /** As versões que estão no servidor, da mais nova para a mais velha (pelo relógio do servidor). Erro se ele não respondeu. */
  async function versoes(b, pasta) {
    const { data, error } = await b.list(pasta, { limit: 100 });
    if (error) throw error;
    return (data || [])
      .filter((o) => VERSAO.test(o.name))
      .map((o) => ({ nome: o.name, criado: Date.parse(o.created_at || o.updated_at || '') || 0 }))
      .sort((a, z) => z.criado - a.criado || (z.nome > a.nome ? 1 : z.nome < a.nome ? -1 : 0));
  }

  async function remover(b, pasta, lista) {
    if (!lista.length) return;
    const { error } = await b.remove(lista.map((v) => `${pasta}/${v.nome}`));
    if (error) throw error;
  }

  /*
   * Um arquivo no servidor = 4 bytes com o tamanho do cabeçalho, o cabeçalho (JSON com tudo menos os bytes) e os
   * bytes do arquivo enviado, do jeito que vieram.
   */
  function empacotar(registro) {
    const { bytes, nuvem, versao, apagado, ...resto } = registro;
    const cabecalho = new TextEncoder().encode(JSON.stringify(Object.assign(resto, { pacote: 1, temBytes: !!bytes })));
    const tamanho = new Uint8Array(4);
    new DataView(tamanho.buffer).setUint32(0, cabecalho.byteLength);
    return new Blob(bytes ? [tamanho, cabecalho, bytes] : [tamanho, cabecalho], { type: 'application/octet-stream' });
  }

  async function desempacotar(blob) {
    const tudo = await blob.arrayBuffer();
    const n = new DataView(tudo).getUint32(0);
    const { pacote, temBytes, ...valor } = JSON.parse(new TextDecoder().decode(new Uint8Array(tudo, 4, n)));
    if (pacote !== 1) throw new Error('arquivo guardado num formato desconhecido');
    if (temBytes) valor.bytes = tudo.slice(4 + n);
    return valor;
  }

  /** Sobe uma versão e apaga as mais velhas que ela (uma mais nova, de outro computador, fica). Devolve o nome dela. */
  async function enviar(b, pasta, registro) {
    const nome = `${registro.em}-${Math.random().toString(36).slice(2, 8) || '0'}.bin`;
    const { error } = await b.upload(`${pasta}/${nome}`, empacotar(registro), { contentType: 'application/octet-stream', upsert: false });
    if (error) throw error;
    try {
      const lista = await versoes(b, pasta);
      const eu = lista.find((v) => v.nome === nome);
      if (eu) await remover(b, pasta, lista.filter((v) => v.criado < eu.criado || (v.criado === eu.criado && v.nome < nome)));
    } catch (e) {
      console.warn('Versões antigas não apagadas (saem da próxima vez):', e);
    }
    return nome;
  }

  // ------------------------------------------------------------ o que as páginas usam

  const tamanho = (v) => (v && v.bytes && v.bytes.byteLength) || 0;

  /** Marca do conteúdo, para não enviar de novo o mesmo arquivo. Quem gera os bytes na hora (Excel) passa a sua. */
  function assinar(valor) {
    if (valor.assinatura) return String(valor.assinatura);
    const { bytes, em, nuvem, versao, assinatura, ...resto } = valor;
    let a = 0x811c9dc5;
    let b = 0x9e3779b1;
    const passar = (arr) => {
      for (let i = 0; i < arr.length; i++) {
        a = Math.imul(a ^ arr[i], 0x01000193);
        b = Math.imul(b ^ arr[i], 0x85ebca6b) ^ (b >>> 13);
      }
    };
    passar(new TextEncoder().encode(JSON.stringify(resto)));
    if (bytes) passar(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}-${tamanho(valor)}`;
  }

  /** Uma coisa de cada vez para cada nome (nesta página): ler no meio de um envio poderia enviar duas vezes. */
  const filas = new Map();
  function naFila(chave, tarefa) {
    const agora = (filas.get(chave) || Promise.resolve()).catch(() => {}).then(tarefa);
    filas.set(chave, agora);
    const soltar = () => filas.get(chave) === agora && filas.delete(chave);
    agora.then(soltar, soltar);
    return agora;
  }

  /** O que a empresa guardou: ler, gravar e apagar pelo nome ('consulta', 'mov:entradas'…). Nunca dá erro. */
  function abrir(empresaId) {
    const chaveDe = (nome) => `${empresaId}:${nome}`;
    const devolver = (registro, nuvem = !!(registro && registro.nuvem)) => (registro && !registro.apagado ? Object.assign({}, registro, { nuvem }) : null);

    return {
      /**
       * { ...o que foi gravado, em: quando, nuvem: true se está na conta } ou null.
       * Traz a versão de agora do servidor (de qualquer computador); sem resposta dele, a deste navegador.
       */
      ler(nome) {
        const chave = chaveDe(nome);
        return naFila(chave, async () => {
          let daqui = await copia.ler(chave);
          const b = balde();
          if (!b) return devolver(daqui);
          const pasta = pastaDe(empresaId, nome);
          let lista;
          try {
            lista = await versoes(b, pasta);
          } catch (e) {
            console.warn(`Guardado (${nome}): o servidor não respondeu; vale o deste navegador.`, e);
            return devolver(daqui);
          }
          const atual = lista[0] || null;

          // Limpo aqui quando o servidor não respondeu: termina de limpar (se ninguém guardou outro depois).
          if (daqui && daqui.apagado) {
            if (!atual || atual.criado <= daqui.em) {
              try {
                await remover(b, pasta, lista);
                await copia.apagar(chave);
              } catch (e) {
                console.warn(`Guardado (${nome}) ainda não apagado no servidor:`, e);
              }
              return null;
            }
            daqui = null;
          }

          // Guardado só aqui (antes de o site guardar na conta, ou o servidor não aceitou): sobe agora.
          if (daqui && !daqui.nuvem && (!atual || daqui.em > atual.criado)) {
            try {
              const registro = Object.assign({}, daqui, { assinatura: daqui.assinatura || assinar(daqui) });
              registro.versao = await enviar(b, pasta, registro);
              registro.nuvem = true;
              await copia.gravar(chave, registro);
              return devolver(registro, true);
            } catch (e) {
              console.warn(`Guardado (${nome}) continua só neste navegador:`, e);
              return devolver(daqui, false);
            }
          }

          if (!atual) {
            if (daqui) await copia.apagar(chave); // alguém clicou em Limpar em outro computador
            return null;
          }
          if (daqui && daqui.versao === atual.nome) return devolver(daqui, true);

          // Outra versão (de outro computador, ou primeira vez neste): baixa e guarda a cópia.
          try {
            const { data, error } = await b.download(`${pasta}/${atual.nome}`);
            if (error) throw error;
            const valor = await desempacotar(data);
            const registro = Object.assign(valor, { assinatura: valor.assinatura || assinar(valor), versao: atual.nome, nuvem: true });
            if (typeof registro.em !== 'number') registro.em = atual.criado || Date.now();
            await copia.gravar(chave, registro);
            return devolver(registro, true);
          } catch (e) {
            console.warn(`Guardado (${nome}) não baixado do servidor:`, e);
            return devolver(daqui, false);
          }
        });
      },

      /** true se tem algo guardado com esse nome (sem trazer o arquivo). */
      async tem(nome) {
        const daqui = await copia.ler(chaveDe(nome));
        const aqui = !!daqui && !daqui.apagado;
        const b = balde();
        if (!b) return aqui;
        try {
          const lista = await versoes(b, pastaDe(empresaId, nome));
          if (lista.length) return !(daqui && daqui.apagado && lista[0].criado <= daqui.em);
          return aqui && !daqui.nuvem; // só aqui, ainda não subiu
        } catch (e) {
          return aqui;
        }
      },

      /**
       * Guarda (no lugar do que havia), na conta e neste navegador.
       * Devolve { em: quando, nuvem: true se foi para a conta }, ou null se não deu para guardar em lugar nenhum.
       */
      gravar(nome, valor) {
        if (tamanho(valor) > MAXIMO) return Promise.resolve(null);
        const chave = chaveDe(nome);
        const assinatura = assinar(valor);
        return naFila(chave, async () => {
          const daqui = await copia.ler(chave);
          // Igual ao que já está na conta: não envia de novo.
          if (daqui && !daqui.apagado && daqui.nuvem && daqui.assinatura === assinatura) return { em: daqui.em, nuvem: true };
          const registro = Object.assign({}, valor, { assinatura, em: Date.now(), nuvem: false });
          delete registro.versao;
          delete registro.apagado;
          const aqui = await copia.gravar(chave, registro);
          const b = balde();
          if (b) {
            try {
              registro.versao = await enviar(b, pastaDe(empresaId, nome), registro);
              registro.nuvem = true;
              if (aqui) await copia.gravar(chave, registro);
            } catch (e) {
              console.warn(`Guardado (${nome}) só neste navegador: o servidor não guardou.`, e);
            }
          }
          return aqui || registro.nuvem ? { em: registro.em, nuvem: registro.nuvem } : null;
        });
      },

      /** Apaga na conta e neste navegador (Limpar). */
      async apagar(...nomes) {
        await Promise.all(
          nomes.map((nome) => {
            const chave = chaveDe(nome);
            return naFila(chave, async () => {
              const b = balde();
              let limpo = !b;
              if (b) {
                try {
                  const pasta = pastaDe(empresaId, nome);
                  await remover(b, pasta, await versoes(b, pasta));
                  limpo = true;
                } catch (e) {
                  console.warn(`Guardado (${nome}) não apagado no servidor (termina na próxima vez):`, e);
                }
              }
              if (limpo) await copia.apagar(chave);
              else await copia.gravar(chave, { apagado: true, em: Date.now() });
            });
          })
        );
      },
    };
  }

  /** "15/12/2026 às 10:32" */
  function quando(ms) {
    const d = new Date(ms);
    return `${d.toLocaleDateString('pt-BR')} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  }

  window.Guardados = { abrir, quando };
})();
