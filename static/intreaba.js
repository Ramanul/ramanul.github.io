/* Bara de întrebări de pe pagina de articol. Pune câmpul în locul linkului spre /cauta/ și
   trimite acolo întrebarea împreună cu știrea de la care a plecat cititorul.

   Întrebarea merge în FRAGMENTUL adresei (#intreb=…), nu în ?q=: fragmentul nu ajunge la
   server, deci propoziția „întrebarea rămâne în browserul tău" e adevărată.
   Căutarea nu rulează aici: Pagefind cere 'wasm-unsafe-eval', permis doar pe /cauta/. */
(function () {
  "use strict";
  var loc = document.querySelector(".intrebari-bara");
  var link = loc && loc.querySelector("a");
  if (!link) return;

  function el(nume, atribute, text) {
    var e = document.createElement(nume);
    for (var k in atribute) e.setAttribute(k, atribute[k]);
    if (text) e.textContent = text;
    return e;
  }

  var form = el("form", { "class": "intrebari-form", role: "search" });
  var eticheta = el("label", { "class": "visually-hidden", "for": "intreb" }, link.textContent);
  var camp = el("input", {
    id: "intreb", type: "search", maxlength: "200", autocomplete: "off", enterkeyhint: "search",
    placeholder: "Nume, loc sau întrebare", "aria-describedby": "intreb-nota"
  });
  var buton = el("button", { type: "submit" }, "Caută");
  var nota = el("p", { id: "intreb-nota", "class": "intrebari-nota" },
    "Găsești pasaje deja publicate, cu sursa lângă ele. Nu generăm răspunsuri, iar întrebarea rămâne în browserul tău.");

  form.append(eticheta, camp, buton);
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var text = camp.value.trim();
    if (!text) { camp.focus(); return; }
    location.href = link.href + "#intreb=" + encodeURIComponent(text) +
      "&din=" + encodeURIComponent(location.pathname);
  });
  loc.replaceWith(form, nota);
})();
