/* Copiază adresa articolului. Folosit în ramura de subiect greu, unde
   articolele nu au butoane de distribuire socială (D5 Fable, 14.12.2026). */
(() => {
  document.querySelectorAll('[data-copiaza-adresa]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const url = btn.getAttribute('data-copiaza-adresa') || location.href;
      let ok = false;
      try {
        await navigator.clipboard.writeText(url);
        ok = true;
      } catch {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.append(ta);
        ta.select();
        try { ok = document.execCommand('copy'); } catch { ok = false; }
        ta.remove();
      }
      const status = document.getElementById('copiaza-confirmare');
      if (status) {
        status.hidden = false;
        if (!ok) status.textContent = 'Nu am putut copia automat; folosește adresa din bara de adrese.';
      }
    });
  });
})();
