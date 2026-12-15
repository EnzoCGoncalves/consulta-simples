/*
 * Arquivos guardados no navegador (IndexedDB), separados por empresa.
 * A planilha da Consulta em lote e os relatórios de Entradas e Faturamento continuam lá depois de sair do sistema,
 * de recarregar a página ou de desligar o computador, até alguém da empresa clicar em Limpar.
 * Nada vai para o servidor e nada é lido antes de a aba abrir: o site não fica mais pesado.
 * Cada empresa só vê o que é dela: a chave começa pelo id da empresa logada.
 * Se o navegador não deixar guardar (janela anônima, espaço cheio), o site funciona igual, só não lembra.
 */
(function () {
  'use strict';

  const BANCO = 'consultaSimples';
  const GAVETA = 'arquivos';
  /** Arquivo maior que isto não é guardado (os relatórios do Domínio e as planilhas de fornecedores ficam bem abaixo). */
  const MAXIMO = 25 * 1024 * 1024;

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

  const tamanho = (v) => (v && v.bytes && v.bytes.byteLength) || 0;

  /** O que a empresa guardou: ler, gravar e apagar pelo nome ('consulta', 'mov:entradas'…). Nunca dá erro. */
  function abrir(empresaId) {
    const chave = (nome) => `${empresaId}:${nome}`;
    return {
      /** { ...o que foi gravado, em: quando } ou null. */
      async ler(nome) {
        try {
          return (await mexer('readonly', (g) => g.get(chave(nome)))) || null;
        } catch (e) {
          console.warn(`Guardado (${nome}) não lido:`, e);
          return null;
        }
      },
      /** true se tem algo guardado com esse nome (sem trazer o arquivo). */
      async tem(nome) {
        try {
          return (await mexer('readonly', (g) => g.count(chave(nome)))) > 0;
        } catch (e) {
          return false;
        }
      },
      /** Guarda (no lugar do que havia). Devolve o instante gravado, ou 0 se não deu para guardar. */
      async gravar(nome, valor) {
        if (tamanho(valor) > MAXIMO) return 0;
        const em = Date.now();
        try {
          await mexer('readwrite', (g) => g.put(Object.assign({}, valor, { em }), chave(nome)));
          return em;
        } catch (e) {
          console.warn(`Guardado (${nome}) não gravado:`, e);
          return 0;
        }
      },
      async apagar(...nomes) {
        try {
          await mexer('readwrite', (g) => {
            for (const nome of nomes) g.delete(chave(nome));
          });
        } catch (e) {
          console.warn(`Guardado (${nomes.join(', ')}) não apagado:`, e);
        }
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
