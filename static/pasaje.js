/* Pasaje din știri pentru o întrebare scrisă pe /cauta/.

   NU generează text și nu „răspunde". Arată fraze deja publicate, întregi, cu statutul lor
   (confirmat / o singură publicație / relatări diferite), publicațiile, data și cuvintele
   potrivite. Regula: mai bine nimic decât un pasaj care doar seamănă. Un pasaj apare numai
   dacă TOATE cuvintele cu înțeles din întrebare sunt în titlul știrii plus un enunț al
   pasajului, iar vorbele lipite în întrebare („Evaluarea Națională") sunt apropiate și în text. Raționamentul și măsurătorile: specs/intreaba-stirile.md.

   Funcțiile de potrivire sunt pure și se testează în Node (tests/pasaje.test.cjs). */
(function (radacina, fabrica) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = fabrica();
  else radacina.IzzPasaje = fabrica();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MAX_PAGINI = 3;
  // Cât de departe pot sta în text două vorbe lipite în întrebare. Verbul de lângă „când/cine/cât"
  // se plimbă mai mult în frază („extracția gazelor din Marea Neagră va începe").
  var APROAPE = 2, APROAPE_VERB = 6;
  var INAINTE_DE_VERB = /^(?:ce|cine|cand|cum|unde|cat|se|s|a|au|va|vor|ar|nu)$/;
  // „Primăria" și „primarul" au aceeași rădăcină, dar una e instituție și celălalt om.
  var PRIMARIE = /^primari(?:a|ei|e|ile|ilor)$/;
  var TERMEN_MS = 4000;

  var INTEROGATIVE = "ce cine cui care cand unde cum cat cata cati cate oare de exista este".split(" ");
  // Cuvinte fără înțeles propriu într-o întrebare. O siglă scrisă cu majuscule („AI", „UE")
  // trece de listă: „ai" e verb, „AI" e subiect.
  var GOALE = new Set(("a ai al ale alt alta altii am ar as asa asta aceasta acest acesta aceste acestei " +
    "acestui acea acel acela acolo aici are au avea aveau avem avut azi acum ieri astazi atunci " +
    "ca cat cata cate cati cand care caruia carei ce cei cel cele celor cine cu cui cum cumva da daca " +
    "dar de deja deci despre din dintr dintre doar dupa e ei el ele era erau este eu exista face fac facut " +
    "fara fel fi fie fiecare fiind foarte fost i iar ii il in inca insa intr intre isi la le li lor lui " +
    "ma mai mea mei meu mi mult multe multi ne nici niste noi nostru noastra o oare ori orice pe pentru printr " +
    "ba ie ni nu vi peste pot poate prin s sa sai sale sau se si spre spune spus sunt suntem sub ta tale te ti toata " +
    "toate tot toti tu un una unde unei unele unii unor unu unui va vom vor voi vrea zice zis " +
    "intampla intamplat legatura stie stiu stire stiri stirea stirile informatii detalii").split(" "));
  // Terminații de articol și caz. Două cuvinte se potrivesc dacă le rămâne aceeași rădăcină.
  var SUFIXE = ["urilor", "urile", "ilor", "elor", "ului", "lor", "ile", "ele", "uri",
    "ul", "ei", "ii", "le", "ea", "a", "e", "i", "u"];
  // Pluralele care schimbă rădăcina și apar des în știri. Listă, nu regulă: orice regulă pentru
  // cuvintele scurte lega și „Gaza" de „gaze", „taxe" de „taxi", „Roma" de „romi".
  var NEREGULATE = new Map([["legi", "lege"], ["taxe", "taxa"], ["scol", "scoal"], ["copi", "copil"], ["ani", "an"]]);

  function faraSemne(s) {
    return String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }

  function pliaza(s) {
    return faraSemne(s).toLowerCase();
  }

  // „2.000" și „2 000" sunt același număr; „2,5" și „2.5" la fel; „F-16", „A1", „5G" rămân întregi.
  function lipesteMiile(s) {
    return String(s).replace(/(^|[^\d.,])(\d{1,3}(?:[.\u00a0 ]\d{3})+)(?!\d)/g, function (tot, inainte, numar) {
      return inainte + numar.replace(/\D/g, "");
    });
  }

  function bucati(s) {
    var b = lipesteMiile(pliaza(s)).match(/[a-z]{1,2}-?\d+|\d+(?:[.,]\d+)?(?:[a-z](?![a-z]))?|[a-z]+/g) || [];
    return b.map(function (w) { return w.replace("-", "").replace(".", ","); });
  }

  function radacini(w) {
    var rez = [w];
    SUFIXE.forEach(function (s) {
      if (w.length - s.length >= 4 && w.slice(-s.length) === s) rez.push(w.slice(0, -s.length));
    });
    // „strad" ~ „straz", „brad" ~ „braz": singura alternanță care rămâne după scoaterea diacriticelor.
    return rez.map(function (x) { return (NEREGULATE.get(x) || x).replace(/z$/, "d"); });
  }

  function potrivesc(a, b) {
    if (a === b) return true;
    if (/\d/.test(a) || /\d/.test(b)) return false;
    if (/^primar/.test(a) && /^primar/.test(b) && PRIMARIE.test(a) !== PRIMARIE.test(b)) return false;
    var rb = radacini(b);
    return radacini(a).some(function (x) { return rb.indexOf(x) !== -1; });
  }

  /** Cuvintele cu înțeles din întrebare, fără dubluri, în ordinea scrierii. */
  function cuvinte(intrebare) {
    var vazute = new Set(), rez = [];
    var sigle = new Set((String(intrebare).match(/[A-ZĂÂÎȘȚ]{2,}/g) || []).map(pliaza));
    // O întrebare scrisă toată cu majuscule nu e plină de sigle; „AI?" singur este una.
    if (sigle.size > 1 && String(intrebare) === String(intrebare).toUpperCase()) sigle.clear();
    bucati(intrebare).forEach(function (w) {
      if (vazute.has(w) || (!sigle.has(w) && (GOALE.has(w) || (w.length < 2 && !/\d/.test(w))))) return;
      vazute.add(w);
      rez.push(w);
    });
    return rez;
  }

  /** Cuvintele fără de care întrebarea e alta: numerele, siglele, numele proprii. */
  function obligatorii(intrebare) {
    var t = lipesteMiile(faraSemne(intrebare)).match(/[A-Za-z0-9.,-]+/g) || [];
    // Scrisă toată cu majuscule, întrebarea nu mai spune care sunt numele proprii.
    var strigata = t.length > 1 && String(intrebare) === String(intrebare).toUpperCase();
    var rez = [];
    t.forEach(function (w, i) {
      // Primul cuvânt are oricum majusculă: e nume propriu numai dacă urmează alta („Universitatea Cluj").
      var nume = !strigata && (/^[A-Z]{2,}/.test(w) || (/^[A-Z]/.test(w) && (i > 0 || /^[A-Z]/.test(t[1] || ""))));
      if (nume || /\d/.test(w)) rez.push.apply(rez, bucati(w));
    });
    return cuvinte(intrebare).filter(function (w) { return rez.indexOf(w) !== -1; });
  }

  /** Vorbele care stau lipite în întrebare (sau legate prin „de", „un", „o"), cu distanța îngăduită. */
  function perechi(intrebare) {
    var b = bucati(intrebare), cu = cuvinte(intrebare), tari = obligatorii(intrebare);
    var rez = [], prima = -1, ultima = -1;
    b.forEach(function (w, i) {
      if (cu.indexOf(w) === -1) return;
      if (prima === -1) prima = i;
      else if (i - ultima === 1 || (i - ultima === 2 && /^(?:de|un|o)$/.test(b[i - 1]))) {
        rez.push([b[ultima], w, ultima === prima && INAINTE_DE_VERB.test(b[prima - 1] || "") ? APROAPE_VERB : APROAPE + i - ultima - 1,
          // Un nume propriu își păstrează ordinea: „CFR Cluj și Universitatea Craiova" nu e „Universitatea Cluj".
          tari.indexOf(b[ultima]) !== -1 && tari.indexOf(w) !== -1]);
      }
      ultima = i;
    });
    return rez;
  }

  function apropiate(p, text) {
    var b = bucati(text), unde = [[], []];
    b.forEach(function (w, i) {
      if (potrivesc(p[0], w)) unde[0].push(i);
      if (potrivesc(p[1], w)) unde[1].push(i);
    });
    return unde[0].some(function (i) {
      return unde[1].some(function (j) { return i !== j && Math.abs(i - j) <= p[2] && (!p[3] || i < j); });
    });
  }

  function eIntrebare(text) {
    var t = String(text).trim();
    if (/\?\s*$/.test(t)) return true;
    var b = bucati(t);
    // „De luni crește TVA" e o afirmație; „de ce", „de unde", „de când" sunt întrebări.
    if (b[0] === "de" && !/^(?:ce|unde|cand|cine|cat)$/.test(b[1] || "")) return false;
    return b.length > 2 && INTEROGATIVE.indexOf(b[0]) !== -1;
  }

  function gasite(cautate, text) {
    var b = bucati(text), brut = faraSemne(text);
    return cautate.filter(function (c) {
      // „AI" a trecut de lista de cuvinte goale ca siglă, deci tot ca siglă trebuie găsit: „ce ai la școală" nu e despre AI.
      if (GOALE.has(c)) return new RegExp("(^|[^A-Za-z])" + c.toUpperCase() + "(?![A-Za-z])").test(brut);
      return b.some(function (w) { return potrivesc(c, w); }); });
  }

  /** Alege pasajul unei știri sau null.
      Din arhivă: un cuvânt măcar în titlu (altfel știrea e despre altceva), toate cuvintele în
      titlu plus UN enunț din pasaj, vorbele lipite rămân apropiate.
      `ingaduitor` = știrea de la care a plecat cititorul: subiectul e deja dat, deci ajung două
      treimi din cuvinte, dar niciodată fără un număr, o siglă sau un nume propriu cerut. */
  function alege(intrebare, stire, ingaduitor) {
    var cautate = cuvinte(intrebare), tari = obligatorii(intrebare), legate = perechi(intrebare);
    if (!stire || stire.greu || !cautate.length || (!ingaduitor && cautate.length < 2)) return null;
    var inTitlu = gasite(cautate, stire.titlu);
    if (!ingaduitor && !inTitlu.length) return null;
    var bun = null;
    function cuTitlul(aici) {
      return cautate.filter(function (c) { return aici.indexOf(c) !== -1 || inTitlu.indexOf(c) !== -1; });
    }
    stire.pasaje.forEach(function (p) {
      var aici = gasite(cautate, p.text), toate = cuTitlul(aici);
      var trece = ingaduitor
        ? aici.length > 0 && toate.length >= Math.ceil(cautate.length * 2 / 3) &&
          tari.every(function (c) { return toate.indexOf(c) !== -1; }) &&
          legate.every(function (l) { return !l[3] || apropiate(l, stire.titlu) || apropiate(l, p.text); })
        : aici.length >= Math.ceil(cautate.length / 2) &&
          p.text.split(/[.!?;]\s+/).some(function (enunt) {
            return cuTitlul(gasite(cautate, enunt)).length === cautate.length;
          }) &&
          legate.every(function (l) { return apropiate(l, stire.titlu) || apropiate(l, p.text); });
      if (trece && (!bun || aici.length > bun.aici)) {
        bun = { pasaj: p, aici: aici.length, potrivite: toate,
          lipsa: cautate.filter(function (c) { return toate.indexOf(c) === -1; }) };
      }
    });
    return bun;
  }

  /* ---- citirea unei pagini de știre (contract cu templates/article.html) ------------------ */
  function textCurat(nod) {
    var c = nod.cloneNode(true);
    c.querySelectorAll(".dialectic-src").forEach(function (x) { x.remove(); });
    return c.textContent.replace(/\s+/g, " ").trim();
  }

  function atribuire(nod) {
    var s = nod.querySelector(".dialectic-src");
    if (!s) return { dupa: "", rezerva: false };
    s = s.cloneNode(true);
    var em = s.querySelector("em");
    if (em) em.remove();
    return { dupa: s.textContent.replace(/\s+/g, " ").replace(/^\s*—\s*|\s*·?\s*$/g, ""), rezerva: Boolean(em) };
  }

  function citeste(doc, url) {
    var h1 = doc.querySelector("article.article h1");
    if (!h1) return null;
    var timp = doc.querySelector(".meta time");
    var stire = {
      url: url, titlu: h1.textContent.trim(), data: timp ? timp.textContent.trim() : "",
      // Marcaj POZITIV: pagina trebuie să aibă bara, pe care subiectul greu nu o primește. Dacă
      // șablonul se schimbă, pasajele tac; nu ajung să cităm dintr-o știre despre o moarte.
      greu: Boolean(doc.querySelector(".subiect-greu-nota")) || !doc.querySelector(".intrebari-bara"),
      automat: Boolean(doc.querySelector(".ai-mark")), pasaje: []
    };
    function adauga(nod, statut) {
      var a = atribuire(nod);
      stire.pasaje.push({ text: textCurat(nod), statut: statut + (a.rezerva ? ", cu rezervă la sursă" : ""), dupa: a.dupa });
    }
    doc.querySelectorAll(".dialectic-common li").forEach(function (n) { adauga(n, "Apare la mai multe publicații"); });
    doc.querySelectorAll(".dialectic .dialectic-single li").forEach(function (n) { adauga(n, "Doar la o publicație"); });
    // Versiunile care diferă se arată mereu împreună: una singură ar părea un fapt.
    doc.querySelectorAll(".dialectic-diverg").forEach(function (d) {
      var versiuni = Array.prototype.map.call(d.querySelectorAll("li"), function (li) {
        var a = atribuire(li);
        return { text: textCurat(li), dupa: a.dupa, rezerva: a.rezerva };
      });
      var axa = d.querySelector(".dialectic-axis");
      stire.pasaje.push({
        text: (axa ? axa.textContent.trim() + ". " : "") + versiuni.map(function (v) { return v.text; }).join(" "),
        axa: axa ? axa.textContent.trim() : "", versiuni: versiuni, statut: "Relatările diferă", dupa: ""
      });
    });
    var corp = doc.querySelector("p.body[data-pagefind-body]");
    if (corp && !stire.pasaje.length) {
      var surse = Array.prototype.map.call(doc.querySelectorAll(".sources-box > ul a"), function (a) {
        return a.textContent.replace(/→/g, "").trim();
      });
      stire.pasaje.push({
        text: textCurat(corp), dupa: surse.join(", "),
        statut: surse.length > 1 ? "Sinteză din mai multe publicații" : "Doar la o publicație"
      });
    }
    return stire;
  }

  var inZbor = [];
  function opreste() {
    inZbor.forEach(function (c) { c.abort(); });
    inZbor = [];
  }

  function adu(url) {
    var ctl = new AbortController();
    inZbor.push(ctl);
    var t = setTimeout(function () { ctl.abort(); }, TERMEN_MS);
    return fetch(url, { signal: ctl.signal }).then(function (r) { return r.ok ? r.text() : ""; })
      .then(function (html) {
        return html ? citeste(new DOMParser().parseFromString(html, "text/html"), url) : null;
      }).catch(function () { return null; }).finally(function () { clearTimeout(t); });
  }

  /* ---- afișare ------------------------------------------------------------------------- */
  function el(nume, clasa, text) {
    var e = document.createElement(nume);
    if (clasa) e.className = clasa;
    if (text) e.textContent = text;
    return e;
  }

  function deseneaza(stire, ales) {
    var li = el("li", "pasaj"), p = ales.pasaj;
    li.append(el("p", "pasaj-statut", p.statut));
    if (p.versiuni) {
      if (p.axa) li.append(el("p", "pasaj-axa", p.axa));
      p.versiuni.forEach(function (v) {
        var q = el("blockquote", "", v.text);
        var nota = [v.dupa && "după " + v.dupa, v.rezerva && "cu rezervă la sursă"].filter(Boolean).join(", ");
        if (nota) q.append(" ", el("span", "pasaj-dupa", "— " + nota));
        li.append(q);
      });
    } else li.append(el("blockquote", "", p.text));
    var meta = el("p", "pasaj-meta");
    meta.append((stire.automat ? "Rezumat IZZ.ro, generat automat" : "Anunț preluat de IZZ.ro") +
      (p.dupa ? ", după: " + p.dupa : "") + (stire.data ? " · " + stire.data : "") + " · ");
    var a = el("a", "", stire.titlu);
    a.href = stire.url;
    meta.append(a);
    li.append(meta, el("p", "pasaj-potrivire", "Cuvinte găsite: " + ales.potrivite.join(", ") +
      (ales.lipsa.length ? ". Negăsite: " + ales.lipsa.join(", ") : "")));
    return li;
  }

  /** `din` vine din adresa paginii, deci e text străin: acceptăm doar o cale de știre de aici. */
  function caleCurata(din) {
    return /^(?:\/[a-z0-9-]+){2,4}\/$/.test(din || "") ? din : "";
  }

  /** Ce spunem când nu avem pasaj. Afirmăm doar ce s-a verificat chiar acum. */
  function deCeNimic(cautate, stiri, cerute, economie) {
    if (!cautate.length) return "Întrebarea nu are cuvinte după care să căutăm. Adaugă un nume, un loc sau un lucru.";
    if (!cerute) return "Nicio știre din arhivă nu cuprinde toate cuvintele întrebării. Încearcă fără unul dintre ele.";
    var citite = stiri.filter(Boolean);
    if (!citite.length) return "Nu am putut citi știrile acum. Titlurile găsite sunt mai jos.";
    if (citite.every(function (s) { return s.greu; })) {
      return "Nu scoatem pasaje din știrile despre moarte sau violență. Le poți citi întregi, din titlurile de mai jos.";
    }
    return (citite.length === 1 ? "În știrea citită" : "În cele " + citite.length + " știri citite") +
      " nu am găsit un pasaj care să cuprindă întrebarea. Asta nu înseamnă că răspunsul nu există." +
      (economie ? " Economizorul de date e pornit, deci nu am citit și arhiva." : "");
  }

  var cerere = 0;
  function goleste(loc) {
    cerere++;
    opreste();
    loc.hidden = true;
    loc.textContent = "";
  }

  function arata(loc, intrebare, adrese, din) {
    var id = ++cerere, cautate = cuvinte(intrebare);
    opreste();
    din = caleCurata(din);
    var economie = Boolean((navigator.connection || {}).saveData);
    var arhiva = cautate.length > 1 && !economie
      ? Array.from(new Set((adrese || []).map(caleCurata)))
        .filter(function (u) { return u && u !== din; }).slice(0, MAX_PAGINI) : [];
    // Cu economizorul de date pornit nu citim arhiva, deci nici nu spunem că nu are pasaje.
    if (!din && (cautate.length < 2 || economie)) { goleste(loc); return Promise.resolve(0); }
    loc.hidden = false;
    loc.textContent = "";
    loc.append(el("h2", "", "Ce scrie în știri"), el("p", "pasaje-nota", "Se citesc știrile…"));
    return Promise.all([din ? adu(din) : null].concat(arhiva.map(adu))).then(function (stiri) {
      if (id !== cerere) return 0;
      var lista = el("ul", "pasaje-lista"), n = 0, plecare = stiri[0];
      stiri.forEach(function (s, i) {
        var ales = alege(intrebare, s, i === 0);
        if (ales) { lista.append(deseneaza(s, ales)); n++; }
      });
      loc.textContent = "";
      loc.append(el("h2", "", "Ce scrie în știri"));
      loc.append(el("p", "pasaje-nota", n
        ? "Pasaje întregi, așa cum sunt publicate. Nu sunt un răspuns redactat pentru tine: citește și originalul."
        : deCeNimic(cautate, stiri, (din ? 1 : 0) + arhiva.length, economie)));
      if (n) loc.append(lista);
      if (plecare) {
        var inapoi = el("p", "pasaje-inapoi", "Ai plecat de la: ");
        var a = el("a", "", plecare.titlu);
        a.href = plecare.url;
        inapoi.append(a);
        loc.append(inapoi);
      }
      return n;
    });
  }

  return { cuvinte: cuvinte, perechi: perechi, obligatorii: obligatorii, deCeNimic: deCeNimic, eIntrebare: eIntrebare, potrivesc: potrivesc, alege: alege,
    citeste: citeste, caleCurata: caleCurata, arata: arata, goleste: goleste, bucati: bucati };
});
