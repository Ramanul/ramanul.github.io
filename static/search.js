/* Căutare instantanee pe /cauta/ — index Pagefind construit la fiecare build.
   Fără dependențe externe, fără server, fără trackere.

   CUM FUNCȚIONEAZĂ. `generator/pagefind_index.py` rulează Pagefind peste output/ și lasă în
   `/_pagefind/` un index BM25 cu stemmer de română și pliere de diacritice. La prima tastă
   apăsată încărcăm modulul Pagefind. El găsește și ierarhizează paginile, dar `search()`
   întoarce doar id-ul intern al paginii; titlul, categoria și data vin din `search-map/`, din
   care citim numai feliile titlurilor pe care le arătăm. Fragmentele Pagefind sunt șterse la
   build — unul per pagină ar duce output-ul peste plafonul de 20.000 de fișiere al Workers
   Free. `search-index.json`, cu toate titlurile, se descarcă doar pentru căutarea simplificată.
   Vezi specs/cautare-pagefind.md.

   filtru de calitate. Afișăm exact ce a potrivit indexul: fără rezultate aproximative, fără
   „poate te interesează”, fără umplutură când căutarea nu dă nimic. Când indexul lipsește
   (build fără Pagefind) cădem pe o căutare simplificată, doar în titluri, și SPUNEM asta în
   pagină — un mod degradat care nu se anunță e mai rău decât o eroare.

   Diacriticele nu contează în niciun sens: plierea de mai jos e folosită doar pentru marcare
   și pentru modul simplificat; Pagefind își pliază singur termenii. */
(function () {
  "use strict";

  var app = document.getElementById("search-app");
  var q = document.getElementById("q");
  var category = document.getElementById("search-category");
  var out = document.getElementById("search-results");
  var status = document.getElementById("search-status");
  var quickButtons = document.querySelectorAll("[data-quick-filter]");
  var sortButtons = document.querySelectorAll("[data-sort]");
  var form = document.getElementById("search-form");
  if (!app || !q || !out || !status) return;

  var resultLimit = Number(status.getAttribute("data-result-limit")) || 50;
  var RADACINA = app.getAttribute("data-pagefind") || "/_pagefind/";
  var MAPA_URL = app.getAttribute("data-index") || "/search-index.json";
  var FELII_URL = app.getAttribute("data-felii") || "/search-map/";
  var FELII = 512;         // render.CAUTARE_FELII
  var DEBOUNCE_MS = 200;

  var quickLabels = {
    concursuri: "concursuri",
    hotarari: "hotărâri",
    achizitii: "achiziții",
    oficiale: "anunțuri oficiale"
  };

  // Stare. `pagefind` ramane null cand indexul nu a putut fi incarcat — atunci cautarea
  // cade pe `cautaInTitluri`, nu pe o eroare.
  var pagefind = null;
  var intrari = null;      // [[u, t, c, d, f, id], ...] in ordinea publicarii (cele mai noi primele)
  var mapa = null;         // promisiunea care umple `intrari`; se cere o singura data
  var felii = {};          // numarul feliei -> promisiunea {id Pagefind: intrare}
  var etichete = {};       // slug categorie -> eticheta romana (din <select>, ca sa nu le duplicam)
  var incarcat = false;
  var seIncarca = null;
  var quickFilter = "";
  var sortare = "";
  var timer = null;
  var cerere = 0;

  if (form) form.addEventListener("submit", function (e) {
    e.preventDefault();
    cerutPasaje = true;
    ruleaza(0);
  });

  /* ---- întrebări (static/pasaje.js) --------------------------------------------- */
  // Întrebarea vine din pagina unei știri prin fragment (#intreb=…&din=…) sau e scrisă aici.
  // Pasajele se cer numai la trimitere, nu la fiecare tastă: fiecare cerere citește știri.
  var P = window.IzzPasaje || null;
  var locPasaje = document.getElementById("pasaje");
  var cerutPasaje = false;
  var dinStirea = "";
  var dinIntrebare = false;   // întrebare sosită prin fragment, chiar fără „?"

  function eIntrebare(text) {
    return Boolean(P && locPasaje && text && (dinIntrebare || P.eIntrebare(text)));
  }

  function arataPasaje(text, hits) {
    if (!P || !locPasaje) return;
    if (!cerutPasaje || !eIntrebare(text)) { P.goleste(locPasaje); return; }
    cerutPasaje = false;
    P.arata(locPasaje, text, hits.slice(0, 4).map(function (e) { return e[0]; }), dinStirea);
    // Pe telefon formularul și filtrele umplu ecranul: fără asta, cititorul care tocmai a
    // întrebat nu vede că a primit ceva. Marginea de sub antetul lipit e în CSS.
    if (!locPasaje.hidden && locPasaje.getBoundingClientRect().top > window.innerHeight / 2) {
      locPasaje.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }

  // Indexul cere TOATE cuvintele deodată, deci o întrebare lungă iese des goală. Nu relaxăm
  // pe ascuns: spunem ce am căutat și lăsăm cititorul să aleagă la ce cuvânt renunță.
  function oferaRenuntare(lista) {
    if (lista.length < 2) return;
    var p = document.createElement("p");
    p.id = "search-renunta";
    p.className = "search-quick-filters";
    p.append("Caută fără: ");
    lista.forEach(function (w) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "search-quick-filter";
      b.textContent = w;
      b.addEventListener("click", function () {
        q.value = lista.filter(function (x) { return x !== w; }).join(" ");
        cerutPasaje = true;
        dinIntrebare = true;
        scrieInAdresa();
        ruleaza(0);
        q.focus();
      });
      p.append(b);
    });
    status.insertAdjacentElement("afterend", p);
  }

  /* ---- diacritice ------------------------------------------------------------- */
  // Pliere caracter cu caracter, ca indicii din sirul pliat sa ramana valabili si pe sirul
  // original: marcarea taie din titlul NEPLIAT la pozitiile gasite in cel pliat. Un caracter
  // a carui forma mica are alta lungime (rar, dar exista in Unicode) devine un marcaj care nu
  // se potriveste cu nimic, in loc sa decaleze tot sirul.
  // PliereNow prin descompunere NFD: orice literă cu diacritice (ă, ș, č, é…)
  // cade la litera de bază, nu doar cele românești hardcodate — „Baric" îl
  // găsește pe „Barič" și în modul simplificat, nu doar prin Pagefind.
  function pliaza(s) {
    var rez = "";
    for (var i = 0; i < s.length; i++) {
      var mic = s.charAt(i).toLowerCase();
      rez += (mic.length === 1 ? mic.normalize("NFD").charAt(0) : "\u0000");
    }
    return rez;
  }

  function etichetaCategorie(slug) {
    return etichete[slug] || slug;
  }
  if (category) {
    for (var i = 0; i < category.options.length; i++) {
      if (category.options[i].value) {
        etichete[category.options[i].value] = category.options[i].textContent;
      }
    }
  }

  function descrieFiltre(cat) {
    var parti = [];
    if (quickFilter) parti.push(quickLabels[quickFilter] || quickFilter);
    if (cat) parti.push("categoria „" + etichetaCategorie(cat) + "”");
    return parti.length ? " pentru " + parti.join(" · ") : "";
  }

  /* ---- incarcare -------------------------------------------------------------- */
  // O singura descarcare, oricate taste vin cat timp e in drum; dupa un esec, urmatoarea
  // cautare incearca din nou.
  function incarcaMapa() {
    if (!mapa) {
      mapa = fetch(MAPA_URL).then(function (r) {
        if (!r.ok) throw new Error("mapa de rezultate indisponibila (HTTP " + r.status + ")");
        return r.json();
      }).then(function (d) {
        intrari = (d && d.a) || [];
      }).catch(function (e) { mapa = null; throw e; });
    }
    return mapa;
  }

  // Aceeasi socoteala ca render._felie_cautare.
  function numarFelie(id) {
    var h = 0;
    for (var i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % FELII;
    return h;
  }

  function felia(id) {
    var numar = numarFelie(id);
    if (!felii[numar]) {
      felii[numar] = fetch(FELII_URL + numar + ".json").then(function (r) {
        if (!r.ok) throw new Error("felie indisponibila (HTTP " + r.status + ")");
        return r.json();
      }).catch(function (e) { delete felii[numar]; throw e; });
    }
    return felii[numar];
  }

  // Un id care lipseste din felia lui nu devine rezultat: mai bine un rezultat mai putin decat
  // o intrare fara titlu si fara link. La fel cand o felie nu se poate descarca: le aratam pe
  // celelalte, iar starea spune cate lipsesc. Eroare e cand nu s-a putut descarca niciuna sau,
  // la „Încă" (`tot`), oricare: lista de pe ecran ramane, iar butonul se poate apasa din nou.
  function intrariPentru(rezultate, tot) {
    var esec = null;
    return Promise.all(rezultate.map(function (r) {
      return felia(r.id).then(function (f) { return f[r.id]; }, function (e) { esec = e; });
    })).then(function (lista) {
      lista = lista.filter(Boolean);
      if (esec && (tot || !lista.length)) throw esec;
      return lista;
    });
  }

  function incarcaPagefind() {
    // import() dinamic: modulul Pagefind e ESM, iar noi ramanem un script clasic. Un import
    // static ar cere type="module" pe pagina si ar taia tot scriptul pe browsere fara module.
    var mod;
    try {
      mod = import(RADACINA + "pagefind.js");
    } catch (e) {
      return Promise.resolve(null);
    }
    return mod.then(function (m) {
      // Forma modulului e verificata, nu presupusa. Un fisier servit gresit (un 404 care
      // intoarce pagina de eroare, un proxy care rescrie raspunsul, o versiune de Pagefind
      // cu alt API) ar lasa pagina blocata pe „Se caută…” fara nicio cale de iesire; asa
      // cade pe cautarea simplificata, care se anunta singura.
      return (m && typeof m.search === "function") ? m : null;
    }).catch(function () { return null; });
  }

  function pregateste(cb) {
    if (incarcat) { cb(); return; }
    if (seIncarca) { seIncarca.then(cb); return; }
    status.textContent = "Se încarcă indexul…";
    seIncarca = incarcaPagefind().then(function (modul) {
      pagefind = modul;
      incarcat = true;
      status.textContent = "";
    });
    seIncarca.then(cb);
  }

  // Fara mapa nu putem afisa nici macar titluri: asta e singura eroare fata-in-fata.
  function faraDate() {
    out.setAttribute("aria-busy", "false");
    status.textContent = "Datele pentru căutare nu au putut fi încărcate. Reîncarcă pagina.";
  }

  /* ---- marcare ---------------------------------------------------------------- */
  // Marcheaza termenii cautati in titlu. Cautam in sirul pliat (fara diacritice), dar taiem
  // din cel original, ca <mark> sa contina textul exact asa cum e scris.
  function marcheaza(tinta, text, termeni) {
    var intervale = [];
    var pliat = pliaza(text);
    for (var i = 0; i < termeni.length; i++) {
      var deLa = 0;
      var gasit;
      while ((gasit = pliat.indexOf(termeni[i], deLa)) !== -1) {
        intervale.push([gasit, gasit + termeni[i].length]);
        deLa = gasit + termeni[i].length;
      }
    }
    if (!intervale.length) { tinta.textContent = text; return; }
    intervale.sort(function (a, b) { return a[0] - b[0]; });
    var cursor = 0;
    for (var j = 0; j < intervale.length; j++) {
      if (intervale[j][0] < cursor) continue;   // suprapunere cu o potrivire deja marcata
      if (intervale[j][0] > cursor) {
        tinta.appendChild(document.createTextNode(text.slice(cursor, intervale[j][0])));
      }
      var mark = document.createElement("mark");
      mark.textContent = text.slice(intervale[j][0], intervale[j][1]);
      tinta.appendChild(mark);
      cursor = intervale[j][1];
    }
    if (cursor < text.length) {
      tinta.appendChild(document.createTextNode(text.slice(cursor)));
    }
  }

  /* ---- rezultate -------------------------------------------------------------- */
  // `hits` = intrarile de afisat acum; `maiMulte`, cand exista, le cere pe urmatoarele.
  // `lipsa` = cate dintre ele n-au putut fi descarcate.
  function deseneaza(hits, total, termeni, cat, maiMulte, lipsa) {
    out.textContent = "";
    ["search-more", "search-renunta"].forEach(function (id) {
      var vechi = document.getElementById(id);
      if (vechi) vechi.remove();
    });
    var vizibile = hits;
    var sufix = descrieFiltre(cat);
    var mod = pagefind ? "" :
      " Căutare simplificată: indexul complet nu e disponibil, am căutat doar în titluri.";
    if (!total) {
      var intreaba = eIntrebare(q.value.trim());
      // Deasupra poate fi un pasaj din știrea de plecare: „Niciun rezultat" l-ar contrazice.
      status.textContent = intreaba ? "Nicio știre din arhivă nu are toate cuvintele întrebării" + sufix + "." + mod
        : "Niciun rezultat" + (termeni.length ? " pentru „" + q.value.trim() + "”" : "") + sufix +
        ". Încearcă un termen mai general sau o altă categorie." + mod;
      if (intreaba) oferaRenuntare(P.cuvinte(q.value));
      return;
    }
    if (vizibile.length < total) {
      status.textContent = (maiMulte ? "Primele " : "") + vizibile.length + " din " + total + " rezultate" +
        sufix + "." + (!maiMulte ? " Celelalte nu au putut fi încărcate."
          : lipsa ? (lipsa === 1 ? " Încă unul nu a putut fi încărcat acum." : " Alte " + lipsa + " nu au putut fi încărcate acum.") : "") + mod;
    } else if (termeni.length) {
      status.textContent = total + (total === 1 ? " rezultat" : " rezultate") +
        " pentru „" + q.value.trim() + "”" + sufix + "." + mod;
    } else {
      status.textContent = total + (total === 1 ? " știre" : " știri") + sufix + " — cele mai noi." + mod;
    }
    for (var i = 0; i < vizibile.length; i++) {
      var e = vizibile[i];
      var li = document.createElement("li");
      var link = document.createElement("a");
      link.href = e[0];
      marcheaza(link, e[1], termeni);
      var meta = document.createElement("span");
      meta.className = "search-meta";
      meta.textContent = " — " + etichetaCategorie(e[2]) + ", " + e[3] + (e[4] ? " · anunț oficial" : "");
      li.appendChild(link);
      li.appendChild(meta);
      out.appendChild(li);
    }
    if (maiMulte) {
      var btn = document.createElement("button");
      btn.id = "search-more";
      btn.type = "button";
      btn.className = "search-more";
      btn.textContent = "Încă " + Math.min(resultLimit, total - vizibile.length);
      btn.addEventListener("click", function () {
        btn.disabled = true;     // al doilea click cat timp vin titlurile ar cere acelasi lucru
        maiMulte().then(function (desenat) {
          var nou = document.getElementById("search-more");
          if (desenat && nou) nou.focus();
        }, function () {
          btn.disabled = false;
          status.textContent = "Restul rezultatelor nu a putut fi încărcat. Mai încearcă o dată.";
        });
      });
      out.insertAdjacentElement("afterend", btn);
    }
  }

  /* ---- modul simplificat (index Pagefind indisponibil) ------------------------- */
  // Mapa e scrisa in ordinea publicarii (cele mai noi primele), deci rezultatul e deja
  // sortat cronologic — singura ordonare onesta fara un index de relevanta.
  function cuTitluri(idCerere, scris, termeni, cat) {
    if (!intrari) status.textContent = "Se încarcă titlurile…";
    return incarcaMapa().then(function () {
      if (idCerere !== cerere) return;
      var gasite = cautaInTitluri(termeni);
      out.setAttribute("aria-busy", "false");
      arataPasaje(scris, gasite.hits);
      (function arata(limita) {
        deseneaza(gasite.hits.slice(0, limita), gasite.total, termeni, cat, gasite.total > limita
          ? function () { arata(limita + resultLimit); return Promise.resolve(true); } : null);
      })(resultLimit);
    }, function () {
      if (idCerere === cerere) faraDate();
    });
  }

  function cautaInTitluri(termeni) {
    var toate = [];
    for (var i = 0; i < intrari.length; i++) {
      var e = intrari[i];
      if (!treceFiltre(e)) continue;
      var pliat = pliaza(e[1]);
      var ok = true;
      for (var j = 0; j < termeni.length; j++) {
        if (pliat.indexOf(termeni[j]) === -1) { ok = false; break; }
      }
      if (ok) toate.push(e);
    }
    return { hits: toate, total: toate.length };
  }

  /* ---- filtre ----------------------------------------------------------------- */
  function filtrePagefind(cat) {
    var f = {};
    if (cat) f.categorie = cat;
    if (quickFilter === "oficiale") f.oficial = "da";
    else if (quickFilter) f.tip = quickFilter;
    return f;
  }

  function treceFiltre(e) {
    var cat = category ? category.value : "";
    if (cat && e[2] !== cat) return false;
    if (quickFilter === "oficiale") return Boolean(e[4]);
    if (quickFilter) return e[4] === quickFilter;
    return true;
  }

  /* ---- cautare ---------------------------------------------------------------- */
  function ruleaza(intarziere) {
    if (timer) { clearTimeout(timer); timer = null; }
    if (intarziere > 0) {
      timer = setTimeout(function () { timer = null; ruleaza(0); }, intarziere);
      return;
    }
    pregateste(function () {
      var scris = q.value.trim();
      // La o întrebare căutăm cuvintele cu înțeles, nu „cine", „când", „este".
      var termen = eIntrebare(scris) ? P.cuvinte(scris).join(" ") : scris;
      // Cuvintele sub doua litere nu au ce sa potriveasca: indexul e pe cuvinte intregi
      // (cu potrivire pe prefix), nu pe litere izolate.
      var termeni = pliaza(termen).split(/\s+/).filter(function (w) { return w.length > 1; });
      var cat = category ? category.value : "";
      var areFiltre = Boolean(cat || quickFilter);
      out.textContent = "";

      if (!termeni.length && !areFiltre) {
        // Campul si filtrele au fost golite: nu mai e nimic de cautat. Dar o cerere poate fi
        // INCA IN DRUM (debounce + indexul care raspunde dupa ~10 ms). Fara invalidarea ei
        // aici, raspunsul acela si-ar gasi contorul neschimbat si ar redesena lista pe care
        // tocmai am golit-o — rezultate care reapar dupa ce ai sters textul, adica zgomot.
        cerere++;
        arataPasaje(scris, []);
        // Si `aria-busy`, din acelasi motiv: raspunsul invalidat de mai sus iese prin
        // `idCerere !== cerere` FARA sa curete atributul (il curata abia dupa garda), deci
        // fara linia asta lista ramane anuntata ca „in lucru" pana la urmatoarea cautare.
        out.setAttribute("aria-busy", "false");
        status.textContent = "";
        return;
      }
      var idCerere = ++cerere;
      if (!pagefind) {
        cuTitluri(idCerere, scris, termeni, cat);
        return;
      }

      status.textContent = "Se caută…";
      out.setAttribute("aria-busy", "true");
      var optiuni = { filters: filtrePagefind(cat) };
      if (termeni.length && sortare) {
        optiuni.sort = {};
        optiuni.sort[sortare] = "desc";
      } else {
        // Fara termen (numai filtre) relevanta nu inseamna nimic, deci ordonam cronologic.
        optiuni.sort = { data: "desc" };
      }

      var cautare;
      try {
        cautare = pagefind.search(termeni.length ? termen : null, optiuni);
      } catch (e) {
        // Un apel care ARUNCA sincron (in loc sa intoarca o promisiune respinsa) nu e prins
        // de .catch-ul de mai jos; fara try/catch aici pagina ramane blocata pe „Se caută…”.
        cautare = Promise.reject(e);
      }
      // Cat timp raspunsul vine, o tasta noua il face vechi: `cerere` se verifica dupa fiecare pas.
      cautare.then(function (rez) {
        function arata(limita, tot) {
          return intrariPentru(rez.results.slice(0, limita), tot).then(function (hits) {
            if (idCerere !== cerere) return false;    // o cautare noua a luat locul: nu-i muta focusul
            // Indexul si mapa s-au despartit (build partial, cache vechi): am gasit pagini, dar
            // nu le putem numi. Nu afisam „Primele 0 din N" — cadem pe titluri si spunem.
            if (rez.results.length && !hits.length) throw new Error("mapa nu cunoaste rezultatele");
            out.setAttribute("aria-busy", "false");
            if (limita === resultLimit) arataPasaje(scris, hits);
            deseneaza(hits, rez.results.length, termeni, cat, rez.results.length > limita ? function () {
              // Esecul unei cereri vechi nu mai e al nimanui: lista de pe ecran e a celei noi.
              return arata(limita + resultLimit, true).catch(function (e) { if (idCerere === cerere) throw e; });
            } : null, Math.min(limita, rez.results.length) - hits.length);
            return true;
          });
        }
        return idCerere === cerere ? arata(resultLimit, false) : null;
      }).catch(function () {
        if (idCerere !== cerere) return null;
        // Motorul s-a incarcat, dar nu poate cauta (ex. WASM blocat) sau feliile lipsesc. Il
        // scoatem din uz, ca pagina sa SPUNA ca e in modul simplificat: altfel „Niciun rezultat"
        // ar fi neadevarat. Lista tuturor titlurilor se descarca abia acum.
        pagefind = null;
        return cuTitluri(idCerere, scris, termeni, cat);
      });
    });
  }

  /* ---- legatura partajabila --------------------------------------------------- */
  function scrieInAdresa() {
    if (!window.history || !history.replaceState) return;
    var termen = q.value.trim();
    // O întrebare rămâne în fragment și în adresă: la reîncărcare tot nu ajunge la server.
    var coada = !termen ? "" : eIntrebare(termen)
      ? "#intreb=" + encodeURIComponent(termen) + (dinStirea ? "&din=" + encodeURIComponent(dinStirea) : "")
      : "?q=" + encodeURIComponent(termen);
    history.replaceState(null, "", location.pathname + coada);
  }

  function marcheazaApasat(butoane, atribut, valoare) {
    for (var i = 0; i < butoane.length; i++) {
      butoane[i].setAttribute("aria-pressed",
        butoane[i].getAttribute(atribut) === valoare ? "true" : "false");
    }
  }

  q.addEventListener("input", function () {
    if (!q.value.trim()) { dinIntrebare = false; dinStirea = ""; }
    cerutPasaje = false;
    scrieInAdresa();
    ruleaza(DEBOUNCE_MS);
  });
  q.addEventListener("search", function () { ruleaza(0); });
  if (category) category.addEventListener("change", function () { ruleaza(0); });
  for (var b = 0; b < quickButtons.length; b++) {
    quickButtons[b].addEventListener("click", function () {
      quickFilter = this.getAttribute("data-quick-filter") || "";
      marcheazaApasat(quickButtons, "data-quick-filter", quickFilter);
      ruleaza(0);
    });
  }
  for (var s = 0; s < sortButtons.length; s++) {
    sortButtons[s].addEventListener("click", function () {
      sortare = this.getAttribute("data-sort") || "";
      marcheazaApasat(sortButtons, "data-sort", sortare);
      ruleaza(0);
    });
  }

  // ?q= — un rezultat de cautare se poate trimite mai departe ca legatura.
  var dinAdresa = new URLSearchParams(location.search).get("q");
  function dinFragment() {
    var h = new URLSearchParams(location.hash.slice(1));
    var intrebare = (h.get("intreb") || "").slice(0, 200).trim();
    if (!intrebare || !P) return false;
    q.value = intrebare;
    dinStirea = P.caleCurata(h.get("din"));
    dinIntrebare = cerutPasaje = true;
    ruleaza(0);
    return true;
  }
  window.addEventListener("hashchange", dinFragment);
  if (!dinFragment() && dinAdresa) {
    q.value = dinAdresa;
    cerutPasaje = true;
    ruleaza(0);
  }
})();
