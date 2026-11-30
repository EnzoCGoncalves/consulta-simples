/* Liga a página do site à extensão. Só é colocada na aba quando você clica no ícone. */
(() => {
  if (!document.querySelector('meta[name="consulta-simples"]')) return false;
  const destino = location.origin === 'null' || location.protocol === 'file:' ? '*' : location.origin;
  const enviar = (dados) => window.postMessage(Object.assign({ canal: 'consulta-simples-extensao' }, dados), destino);
  const pedir = (m) => chrome.runtime.sendMessage(m);
  const mandarSituacao = async () => enviar({ tipo: 'situacao', situacao: await pedir({ tipo: 'situacao' }) });
  const mandarTudo = async () => {
    enviar({ tipo: 'resultados', resultados: await pedir({ tipo: 'resultados' }) });
    await mandarSituacao();
  };
  if (window.__consultaSimplesPonte) {
    mandarTudo();
    return true;
  }
  window.__consultaSimplesPonte = true;

  window.addEventListener('message', async (ev) => {
    const m = ev.data;
    if (ev.source !== window || !m || m.canal !== 'consulta-simples-site') return;
    if (m.tipo === 'iniciar') {
      const r = await pedir({ tipo: 'iniciar', fila: m.fila });
      if (r && r.erro) enviar({ tipo: 'erro', erro: r.erro });
    } else if (m.tipo === 'limpar') {
      await pedir({ tipo: 'limpar' });
    } else if (m.tipo === 'tudo') {
      await mandarTudo();
      return;
    } else return;
    mandarSituacao();
  });

  chrome.storage.onChanged.addListener((mudou) => {
    const novos = Object.keys(mudou).filter((k) => k.startsWith('r:') && mudou[k].newValue).map((k) => mudou[k].newValue);
    if (novos.length) enviar({ tipo: 'resultados', resultados: novos });
    if (mudou.indice || mudou.rodando || mudou.fila) mandarSituacao();
  });

  mandarTudo();
  return true;
})();
