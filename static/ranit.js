// Formularul „M-a rănit" (/legal/ranit/). Trimite JSON la /ranit/trimite; nu salvează nimic în
// browser (nici localStorage, nici cookie) și nu măsoară nimic: vezi tests/test_fara_profilare.py.
(function () {
  var formular = document.getElementById('ranit-form');
  if (!formular) return;
  var stare = document.getElementById('ranit-stare');
  var buton = formular.querySelector('button[type="submit"]');
  var campUrl = formular.elements['url'];
  var campCe = formular.elements['ce'];
  var campContact = formular.elements['contact'];
  var inCurs = false;

  // Prefill din articol: linkurile „M-a rănit" de pe articole trimit
  // /legal/ranit/?url=<adresa articolului>, ca cititorul să nu o mai copieze
  // manual. Doar adrese valide izz.ro (aceeași regulă ca la trimitere).
  var prefill = null;
  try { prefill = new URLSearchParams(window.location.search).get("url"); } catch (e) { /* fără prefill */ }
  if (prefill && urlValid(prefill.trim())) campUrl.value = prefill.trim();

  function spune(text, eroare) {
    stare.textContent = eroare ? 'Eroare: ' + text : text;
    stare.className = eroare ? 'ranit-eroare' : 'ranit-ok';
  }

  function urlValid(text) {
    if (!text || text.length > 300) return false;
    try {
      var u = new URL(text);
      return u.protocol === 'https:' && u.hostname === 'izz.ro' && !u.username && !u.password && !u.port;
    } catch {
      return false;
    }
  }

  function resetWidget() {
    if (window.turnstile && typeof window.turnstile.reset === 'function') {
      try { window.turnstile.reset(); } catch { /* widget neinitializat */ }
    }
  }

  [campUrl, campCe, campContact].forEach(function (el) {
    if (!el) return;
    el.addEventListener('input', function () {
      el.removeAttribute('aria-invalid');
    });
  });

  formular.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (inCurs) return;

    var urlVal = (campUrl.value || '').trim();
    campUrl.value = urlVal;
    var ceVal = (campCe.value || '').trim();
    var contactVal = (campContact.value || '').trim();

    if (!urlValid(urlVal)) {
      campUrl.setAttribute('aria-invalid', 'true');
      spune('adresa trebuie să fie o pagină validă de pe https://izz.ro/.', true);
      campUrl.focus();
      return;
    }
    if (ceVal.length < 10 || ceVal.length > 2000) {
      campCe.setAttribute('aria-invalid', 'true');
      spune('descrierea trebuie să aibă între 10 și 2000 de caractere.', true);
      campCe.focus();
      return;
    }
    if (contactVal.length > 200) {
      campContact.setAttribute('aria-invalid', 'true');
      spune('contactul poate avea cel mult 200 de caractere.', true);
      campContact.focus();
      return;
    }

    var camp = formular.querySelector('[name="cf-turnstile-response"]');
    var token = camp ? camp.value : '';
    if (!token) {
      spune('verificarea anti-roboți nu s-a încărcat încă sau a expirat. Așteaptă o clipă, reîncarcă pagina sau scrie la contact@izz.ro.', true);
      return;
    }

    var corp = { token: token, url: urlVal, ce: ceVal, contact: contactVal };
    inCurs = true;
    buton.disabled = true;
    buton.setAttribute('aria-busy', 'true');
    spune('Se trimite…', false);

    fetch('/ranit/trimite', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(corp)
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (date) {
        return { status: r.status, date: date };
      });
    }).then(function (r) {
      if (r.status === 201) {
        formular.reset();
        [campUrl, campCe, campContact].forEach(function (el) {
          if (el) el.removeAttribute('aria-invalid');
        });
        spune('Am primit sesizarea. O citește un om; nimic nu se retrage sau se publică automat.', false);
      } else {
        spune((r.date && r.date.eroare) || 'nu s-a putut trimite. Scrie la contact@izz.ro.', true);
      }
      resetWidget();
    }).catch(function () {
      spune('nu s-a putut trimite. Scrie la contact@izz.ro.', true);
      resetWidget();
    }).then(function () {
      inCurs = false;
      buton.disabled = false;
      buton.removeAttribute('aria-busy');
    });
  });
}());
