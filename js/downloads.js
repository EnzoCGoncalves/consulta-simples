/* Aba Downloads: mostra a versão do Meu Auto Clicker ao lado do botão. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);

  /** O link já baixa o último release do GitHub; aqui só mostra qual versão é. */
  async function versaoAutoClicker() {
    const link = $('baixarAutoClicker');
    const m = /github\.com\/([^/]+\/[^/]+)\/releases\/latest\/download\/([^/?#]+)/.exec(link.href);
    if (!m) return;
    const r = await fetch(`https://api.github.com/repos/${m[1]}/releases/latest`);
    if (!r.ok) return;
    const release = await r.json();
    const exe = (release.assets || []).find((a) => a.name === decodeURIComponent(m[2]));
    if (!exe) {
      link.href = release.html_url; // o arquivo mudou de nome: leva para a página do release em vez de um erro 404
      return;
    }
    const mb = (exe.size / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
    $('versaoAutoClicker').textContent = `Versão ${String(release.tag_name).replace(/^v/i, '')} · ${mb} MB`;
  }

  versaoAutoClicker().catch(() => {}); // sem a versão, o botão baixa do mesmo jeito
})();
