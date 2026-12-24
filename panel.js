(() => {
  "use strict";

  const existing = document.getElementById("limpiador-chats-panel");
  const version = chrome.runtime.getManifest().version;
  if (existing) {
    if (existing.dataset.version !== version) {
      const status = existing.shadowRoot?.getElementById("status");
      if (status) status.textContent = "Este panel es de una versión anterior. Recarga esta pestaña y abre Limpiador " + version + ".";
    } else {
      existing.shadowRoot?.getElementById("scan")?.focus();
    }
    return;
  }

  const profiles = {
    "chatgpt.com": { name: "ChatGPT", path: /^\/c\/[\w-]+\/?$/ },
    "gemini.google.com": { name: "Gemini", path: /^\/(?:u\/\d+\/)?app\/[\w-]+\/?$/i },
    "claude.ai": { name: "Claude", path: /^\/chat\/[\w-]+\/?$/ }
  };
  const profile = profiles[location.hostname];
  if (!profile) return;

  const normalize = (value) => (value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
  const pin = /^(pin(?: chat| conversation)?|fijar(?: chat| conversacion)?|anclar(?: chat| conversacion)?|star(?: chat| conversation)?|add to (?:favorites|starred)(?: chats)?|agregar a favoritos|anadir a favoritos|marcar como favorito)$/;
  const unpin = /^(unpin(?: chat| conversation)?|desfijar(?: chat| conversacion)?|dejar de fijar(?: chat| conversacion)?|quitar chincheta|desanclar(?: chat| conversacion)?|unstar(?: chat| conversation)?|remove from (?:favorites|starred)(?: chats)?|quitar de favoritos|eliminar de favoritos)$/;
  const deletion = /^(delete(?: chat| conversation)?|eliminar(?: chat| conversacion)?|borrar(?: chat| conversacion)?)$/;
  const triggers = "button,[role=button],[aria-haspopup=menu]";
  const menuActions = "[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],button,[role=button]";
  const dialogs = "dialog,[role=dialog],[role=alertdialog],mat-dialog-container,.mat-mdc-dialog-container,.cdk-dialog-container";
  const cancelLabel = /^(cancel|cancelar)$/;
  const menus = '[role="menu"],.mat-mdc-menu-panel,[data-radix-menu-content]';
  const protectedSection = /^(pinned(?: chats)?|starred(?: chats)?|favorites|favourites|fijad[oa]s|chats fijados|favoritos)$/;

  const host = document.createElement("div");
  host.id = "limpiador-chats-panel";
  host.dataset.version = version;
  host.style.cssText = "all:initial;position:fixed;inset:16px 16px auto auto;z-index:2147483647";
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      *{box-sizing:border-box} section{width:min(410px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;background:#fff;color:#172435;border:1px solid #cbd5e1;border-radius:14px;padding:18px;font:14px/1.45 system-ui;box-shadow:0 12px 42px #0004}
      h2{font-size:19px;margin:0} header{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px}
      label, p{display:block;margin:9px 0} select,button,input{font:inherit} button,select{padding:6px 9px;border:1px solid #aab7c5;border-radius:6px;background:#f5f7fa;color:inherit} button{cursor:pointer} button:disabled{opacity:.45;cursor:default}
      button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid #2563eb;outline-offset:2px} .row{display:flex;flex-wrap:wrap;gap:6px} ul{padding:0;list-style:none;max-height:34vh;overflow:auto;margin:8px 0} li{border-bottom:1px solid #e4e9ef;padding:5px 2px;overflow-wrap:anywhere} li label{margin:0} #run{color:white;background:#9d2525;border-color:#9d2525} #status{white-space:pre-line}
    </style>
    <section aria-label="Limpiador de chats">
      <header><h2>Limpiador de chats · ${profile.name}</h2><button id="close" aria-label="Cerrar">Cerrar</button></header>
      <div class="row"><button id="scan">Revisar chats</button><button id="calibrate">Calibrar menú</button><button id="stop" disabled>Cancelar</button></div>
      <p id="status" role="status"></p>
      <output id="progress" style="display:block"></output>
      <ul id="list" aria-label="Vista previa"></ul>
      <div class="row"><button id="select" disabled>Seleccionar no fijados</button><button id="run" disabled>Borrar seleccionados</button></div>
      <form id="confirm-batch" hidden>
        <p id="batch-count"></p>
        <label>Escribe BORRAR para confirmar <input id="batch-word" required pattern="BORRAR" autocomplete="off"></label>
        <button type="submit">Confirmar borrado</button>
      </form>
    </section>`;
  document.body.append(host);

  const $ = (id) => shadow.getElementById(id);

  let calibration;
  let picking = false;
  let busy = false;
  let stopped = false;
  let results = [];
  let historyPosition = [];
  const announce = (message) => { $("status").textContent = message; };
  const visible = (node) => node.getClientRects().length > 0 && !node.closest("[hidden],[inert]") && getComputedStyle(node).visibility === "visible";
  const text = (node) => (node.innerText || node.textContent || "").trim().replace(/\s+/g, " ");
  // Texto sin elementos aria-hidden: ChatGPT añade el atajo de teclado (p. ej. «Desfijar» + «P») como texto oculto.
  const spokenText = (node) => {
    if (!node.querySelector?.("[aria-hidden=true]")) return text(node);
    const copy = node.cloneNode(true);
    for (const hidden of copy.querySelectorAll("[aria-hidden=true]")) hidden.remove();
    return copy.textContent.trim().replace(/\s+/g, " ");
  };
  const hasLabel = (node, pattern) => [node.getAttribute("aria-label"), text(node), spokenText(node), node.getAttribute("title")].some((value) => pattern.test(normalize(value)));
  const elements = (root, query) => Array.from(root.querySelectorAll(query)).filter(visible);
  const check = () => {
    if (stopped) throw new Error("Operación cancelada.");
  };
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // Una ventana tapada o minimizada puede decir que está visible y no dibujarse; entonces los diálogos no responden.
  // Por eso se mira si siguen llegando fotogramas, además de document.hidden.
  let lastFrame = performance.now();
  let frame;
  const beat = () => { lastFrame = performance.now(); frame = requestAnimationFrame(beat); };
  beat();
  const drawing = () => !document.hidden && performance.now() - lastFrame < 1000;
  // Si la pestaña no se dibuja, se espera en vez de abortar.
  async function awake() {
    check();
    if (drawing()) return;
    announce("En pausa: deja esta pestaña a la vista, sin otra ventana encima, para continuar.");
    while (!drawing()) {
      await delay(300);
      check();
    }
    await delay(300);
  }

  function chatId(link) {
    const target = new URL(link.href, location.href);
    if (target.origin !== location.origin || !profile.path.test(target.pathname)) return "";
    return target.pathname.replace(/\/$/, "");
  }

  const chatLinks = (root) => elements(root, "a[href]").filter(chatId);

  function slotAt(link) {
    if (!link.isConnected || !onScreen(link)) return null;
    const { top, bottom, left, right } = link.getBoundingClientRect();
    if (bottom <= top || right <= left) return null;
    return { x: (left + right) / 2, y: (top + bottom) / 2 };
  }

  function occupantAt(scope, slot) {
    if (!slot || !scope.isConnected) return null;
    const hits = chatLinks(scope).filter((link) => {
      const rect = link.getBoundingClientRect();
      return onScreen(link) && rect.top <= slot.y && slot.y < rect.bottom &&
        rect.left <= slot.x && slot.x < rect.right;
    });
    return hits.length === 1 ? hits[0] : null;
  }

  function onScreen(link) {
    const rect = link.getBoundingClientRect();
    let top = 0;
    let bottom = innerHeight;
    for (let node = link.parentElement; node && node !== document.body; node = node.parentElement) {
      if (!/auto|scroll|overlay|hidden|clip/.test(getComputedStyle(node).overflowY)) continue;
      const clip = node.getBoundingClientRect();
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
    }
    return rect.top < bottom && rect.bottom > top;
  }

  function rememberHistoryPosition(links) {
    const positions = new Map();
    for (const link of links) {
      for (let node = link.parentElement; node && node !== document.body; node = node.parentElement) {
        if (positions.has(node)) break;
        if (node.scrollHeight > node.clientHeight && /auto|scroll|overlay/.test(getComputedStyle(node).overflowY)) {
          positions.set(node, node.scrollTop);
        }
      }
    }
    return Array.from(positions);
  }

  async function collectHistory() {
    const first = chatLinks(calibration.scope);
    historyPosition = rememberHistoryPosition(first);
    const found = new Map();
    const collect = () => {
      const links = chatLinks(calibration.scope);
      for (const link of links) {
        if (!onScreen(link)) continue;
        const id = chatId(link);
        if (!found.has(id)) found.set(id, {
          id, title: text(link) || link.getAttribute("aria-label") || id,
          state: "uncertain", position: rememberHistoryPosition([link])
        });
      }
    };
    const scroller = historyPosition[0]?.[0];
    if (!scroller) {
      collect();
      return Array.from(found.values());
    }
    try {
      scroller.scrollTo({ top: 0, behavior: "instant" });
      await delay(120);
      while (scroller.isConnected) {
        await awake();
        collect();
        announce("Cargando historial de " + profile.name + " · " + found.size + " chats encontrados");
        const before = scroller.scrollTop;
        const next = before + Math.max(1, Math.floor(scroller.clientHeight * 0.8));
        scroller.scrollTo({ top: next, behavior: "instant" });
        await delay(90);
        if (scroller.scrollTop > before) continue;
        // Al llegar al final, el sitio muestra un indicador de carga y añade más chats tras ~1-2 s.
        const height = scroller.scrollHeight;
        let grew = false;
        for (let waited = 0; waited < 4000 && !grew; waited += 250) {
          await delay(250);
          check();
          collect();
          grew = scroller.scrollHeight > height + 40;
        }
        if (grew) continue;
        if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) break;
        scroller.scrollTo({ top: scroller.scrollHeight, behavior: "instant" });
        await delay(90);
        if (scroller.scrollTop > before) continue;
        throw new Error(profile.name + " dejó de desplazar el historial. Vuelve a revisar con la barra lateral abierta.");
      }
      if (!scroller.isConnected) throw new Error(profile.name + " reemplazó el historial durante la revisión. Vuelve a abrir el panel.");
      return Array.from(found.values());
    } finally {
      for (const [node, top] of historyPosition) {
        if (node.isConnected) node.scrollTo({ top, behavior: "instant" });
      }
    }
  }

  async function resolveItem(item) {
    const find = () => {
      const copies = chatLinks(calibration.scope).filter((link) => chatId(link) === item.id);
      const matches = controlsFor(item.id);
      // En ChatGPT, una fila fijada puede tener dos enlaces al mismo chat y no dar un botón único.
      if (matches.some(protectedRow) || copies.some((link) => protectedRow({ row: geminiRows(link).at(-1) || link }))) return { reason: "protected" };
      if (copies.length !== 1 || matches.length !== 1) return null;
      return matches[0];
    };
    let match = find();
    if (match) return match;
    for (const [node, top] of item.position || historyPosition) {
      if (node.isConnected) node.scrollTo({ top, behavior: "instant" });
    }
    if (profile.name === "Gemini") {
      const links = chatLinks(calibration.scope).filter((link) => chatId(link) === item.id);
      if (links.length === 1) revealMenu(links[0]);
    }
    match = await waitFor(() => stopped ? null : find(), 400) || await sweep(find);
    check();
    return match || { reason: "unavailable" };
  }

  // Al borrar, la lista se acorta y las posiciones guardadas dejan de valer: se recorre el historial hasta dar con la fila.
  async function sweep(find) {
    const scroller = rememberHistoryPosition(chatLinks(calibration.scope))[0]?.[0];
    if (!scroller) return null;
    scroller.scrollTo({ top: 0, behavior: "instant" });
    while (scroller.isConnected) {
      await awake();
      const match = await waitFor(() => stopped ? null : find(), 120);
      if (match) return match;
      const before = scroller.scrollTop;
      const height = scroller.scrollHeight;
      scroller.scrollTo({ top: before + Math.max(1, Math.floor(scroller.clientHeight * 0.8)), behavior: "instant" });
      await delay(60);
      if (scroller.scrollTop > before) continue;
      if (!await waitFor(() => stopped || scroller.scrollHeight > height + 40, 2500)) return find();
    }
    return null;
  }

  function findRow(link, control) {
    let row = link;
    for (let depth = 0; row && depth < 7; depth++, row = row.parentElement) {
      const links = chatLinks(row);
      if (links.some((item) => item !== link)) break;
      if (row.contains(control) && row !== control) return row;
    }
    return null;
  }

  function geminiRows(link) {
    const rows = [];
    for (let node = link; node && node !== calibration.scope && calibration.scope.contains(node); node = node.parentElement) {
      if (Array.from(node.querySelectorAll("a[href]")).some((a) => chatId(a) && chatId(a) !== chatId(link))) break;
      rows.push(node);
    }
    return rows;
  }

  let hovered = [];
  function revealMenu(link) {
    if (!onScreen(link)) link.scrollIntoView({ block: "center", behavior: "instant" });
    const rows = geminiRows(link);
    for (const old of hovered) {
      if (old.isConnected && !rows.includes(old)) old.dispatchEvent(new MouseEvent("mouseleave"));
    }
    link.focus({ preventScroll: true });
    for (const row of rows.slice().reverse()) {
      row.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
      row.dispatchEvent(new MouseEvent("mouseenter"));
    }
    link.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    hovered = rows;
  }

  function geminiMenuButton(button) {
    if (button.matches("a[href],:disabled,[aria-disabled=true]")) return false;
    if (button.matches(calibration.selector) && calibration.hasSignature) return true;
    if (button.getAttribute("aria-haspopup") === "menu" || button.hasAttribute("matmenutriggerfor")) return true;
    const labels = ["aria-label","title","data-test-id","data-testid","class"].map((name) => normalize(button.getAttribute(name)));
    return labels.some((label) => /(?:more.options|more.actions|mas opciones|otras opciones|opciones de (?:la )?conversacion|conversation.actions|chat.options|conversation.menu)/.test(label)) ||
      Array.from(button.querySelectorAll("mat-icon,i,svg,.material-symbols-outlined,.material-icons,[data-mat-icon-name]")).some((icon) =>
        /^(more_vert|more_horiz|ellipsis|ellipsis-vertical|more-vertical|more-horizontal)$/.test(
          normalize(icon.getAttribute("data-mat-icon-name") || icon.getAttribute("data-lucide") || icon.textContent)));
  }

  function controlsFor(id) {
    const matches = [];
    for (const link of chatLinks(calibration.scope).filter((item) => chatId(item) === id)) {
      if (link === calibration.sampleLink &&
          !calibration.sampleButton.matches("a[href],:disabled,[aria-disabled=true]")) {
        const row = findRow(link, calibration.sampleButton);
        if (row && calibration.scope.contains(row)) {
          matches.push({ link, row, button: calibration.sampleButton });
          continue;
        }
      }
      if (profile.name === "Gemini") {
        const rows = geminiRows(link);
        const controls = Array.from(rows.at(-1)?.querySelectorAll(triggers) || []).filter(geminiMenuButton)
          .filter((button, _, all) => !all.some((outer) => outer !== button && outer.contains(button)));
        const exact = calibration.hasSignature ? controls.filter((button) => button.matches(calibration.selector)) : [];
        const choices = exact.length === 1 ? exact : controls;
        if (choices.length === 1) {
          const button = choices[0];
          matches.push({ link, row: rows.find((row) => row.contains(button)), button });
        }
        continue;
      }
      let row = link;
      for (let depth = 0; row && depth <= calibration.depth; depth++) {
        if (depth < calibration.depth) { row = row.parentElement; continue; }
        if (!calibration.scope.contains(row)) break;
        const controls = Array.from(row.querySelectorAll(triggers)).filter((button) =>
          button.matches(calibration.selector) && !button.matches(":disabled,[aria-disabled=true]"));
        if (controls.length === 1 && findRow(link, controls[0]) === row) matches.push({ link, row, button: controls[0] });
      }
    }
    return matches;
  }

  function protectedRow({ row }) {
    const pinCue = /^(pinned(?: chat| conversation)?|(?:chat )?fijad[oa](?: chat)?|starred|favorito)$/;
    if ([row, ...row.querySelectorAll("[aria-label],[title]")].some((item) => hasLabel(item, pinCue) || hasLabel(item, unpin))) return true;
    for (let section = row.parentElement; section && section !== calibration.scope.parentElement; section = section.parentElement) {
      const label = document.getElementById(section.getAttribute("aria-labelledby") || "");
      if (protectedSection.test(normalize(section.getAttribute("aria-label"))) ||
          (label && protectedSection.test(normalize(text(label))))) return true;
      for (const child of section.children) {
        const heading = child.matches("h1,h2,h3,h4,[role=heading]") ? child :
          child.querySelector(":scope > h1,:scope > h2,:scope > h3,:scope > h4,:scope > [role=heading]");
        if (child.contains(row)) break;
        if (heading && protectedSection.test(normalize(text(heading)))) return true;
      }
    }
    return false;
  }

  function render() {
    $("list").replaceChildren();
    for (const item of results) {
      const li = document.createElement("li");
      const label = document.createElement("label");
      if (["ready", "manual"].includes(item.state)) {
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = item.selected;
        box.disabled = busy;
        box.addEventListener("change", () => { item.selected = box.checked; dismissConfirmation(); refresh(); });
        label.append(box, " ");
      }
      label.append(item.title + ({
        ready: "", manual: " (verifica si es favorito)", protected: " (protegido)",
        uncertain: " (omitido: estado o menú sin verificar)", deleted: " (borrado)",
        unconfirmed: " (enviado sin confirmar; recarga la página para comprobarlo)",
        failed: " (omitido: falló el borrado; vuelve a revisar)",
        unavailable: " (omitido: fila no disponible; vuelve a revisar)"
      })[item.state]);
      li.append(label);
      $("list").append(li);
    }
    refresh();
  }

  function refresh() {
    const unavailable = busy || picking;
    $("calibrate").disabled = unavailable;
    $("scan").disabled = unavailable;
    $("select").disabled = unavailable || !results.some((item) => item.state === "ready");
    $("run").disabled = unavailable || !results.some((item) => item.selected);
    $("stop").disabled = stopped && busy || !(busy || picking || results.some((item) => item.selected));
    $("close").disabled = busy;
  }

  function dismissConfirmation() {
    $("confirm-batch").hidden = true;
    $("batch-word").value = "";
  }

  function resetPicking() {
    picking = false;
    window.removeEventListener("click", capture, true);
    window.removeEventListener("pointerdown", holdCalibrationClick, true);
    refresh();
  }

  function holdCalibrationClick(event) {
    if (!event.composedPath().includes(host) && event.target.closest(triggers)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  function capture(event) {
    if (event.composedPath().includes(host)) return;
    const button = event.target.closest(triggers);
    if (!button) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const problem = calibrateFrom(button);
    if (problem) {
      announce(problem);
      return;
    }
    resetPicking();
    announce("Menú calibrado. Pulsa «Revisar chats» para generar la vista previa.");
  }

  // Devuelve un mensaje si el botón no sirve; si sirve, guarda la calibración.
  function calibrateFrom(button) {
    const scope = button.closest("nav,aside,[role=navigation],main,[role=main]");
    if (!scope) {
      return "Usa el botón ⋯ junto a un chat en el historial.";
    }
    const candidates = chatLinks(scope).map((link) => ({ link, row: findRow(link, button) })).filter(({ row }) => row && scope.contains(row));
    if (candidates.length !== 1) {
      return "No pude asociar ese botón con un chat. Prueba con otro botón ⋯ del historial.";
    }
    const { link, row } = candidates[0];
    if (button.matches("a[href],:disabled,[aria-disabled=true]") || [deletion, pin, unpin].some((pattern) => hasLabel(button, pattern))) {
      return "Has pulsado el enlace o una acción del chat. Pulsa los tres puntos ⋯ de esa misma fila.";
    }
    let depth = 0;
    for (let node = link; node !== row; node = node.parentElement) depth++;
    const peers = Array.from(row.querySelectorAll(triggers)).filter((node) => node !== button && node.localName === button.localName);
    // Un atributo solo sirve de firma si otras filas lo comparten. Gemini y Claude ponen el título
    // del chat en aria-label («Más opciones para …»), así que ese valor solo encaja con esta fila.
    const otherRows = chatLinks(scope).filter((item) => chatId(item) !== chatId(link)).slice(0, 6).map((item) => {
      let node = item;
      for (let level = 0; node && level < depth; level++) node = node.parentElement;
      return node;
    }).filter(Boolean);
    const shared = (name, value) => !otherRows.length ||
      otherRows.some((other) => Array.from(other.querySelectorAll(triggers)).some((peer) => peer.getAttribute(name) === value));
    const signature = ["data-testid","data-test-id","aria-label","title","aria-haspopup"].find((name) => {
      const value = button.getAttribute(name);
      if (!value || !shared(name, value)) return false;
      return peers.every((peer) => peer.getAttribute(name) !== value);
    });
    const selector = button.localName + (signature ? "[" + signature + '="' + CSS.escape(button.getAttribute(signature)) + '"]' : "");
    calibration = { scope, depth, selector, hasSignature: Boolean(signature), sampleButton: button, sampleLink: link };
    return "";
  }

  // Busca por su cuenta el botón ⋯ de una fila de la barra lateral.
  function autoCalibrate() {
    for (const link of chatLinks(document)) {
      if (!link.closest("nav,aside,[role=navigation]")) continue;
      for (let row = link.parentElement, depth = 0; row && depth < 7; row = row.parentElement, depth++) {
        if (chatLinks(row).some((other) => other !== link)) break;
        const buttons = row.querySelectorAll("button[aria-haspopup=menu],[role=button][aria-haspopup=menu]");
        if (buttons.length === 1 && !calibrateFrom(buttons[0])) return true;
        if (buttons.length) break;
      }
    }
    return false;
  }

  // La web puede reconstruir la barra lateral, por ejemplo al borrar el chat que estaba abierto.
  async function ensureScope() {
    await awake();
    if (calibration?.scope.isConnected && chatLinks(calibration.scope).length) return;
    if (!await waitFor(() => stopped || calibration?.scope.isConnected && chatLinks(calibration.scope).length || autoCalibrate(), 8000)) {
      throw new Error("No veo chats de " + profile.name + ". Si tienes chats, abre la barra lateral y vuelve a revisar; si no, ya está todo limpio.");
    }
    check();
  }

  $("calibrate").onclick = () => {
    picking = true;
    calibration = undefined;
    results = [];
    render();
    announce("Haz clic en el botón ⋯ junto al título de un chat. El clic se usa para reconocer el botón.");
    window.addEventListener("pointerdown", holdCalibrationClick, true);
    window.addEventListener("click", capture, true);
  };
  $("stop").onclick = () => {
    stopped = true;
    dismissConfirmation();
    if (picking) {
      resetPicking();
      announce("Calibración cancelada.");
    } else if (busy) {
      announce("Cancelando la operación…");
      refresh();
    } else {
      clearSelection();
      render();
      announce("Selección descartada.");
    }
  };

  function clearSelection() {
    for (const item of results) item.selected = false;
  }

  function keyboard(event) {
    if (!event.isTrusted) return;
    if (event.key === "Escape" && (busy || picking || event.composedPath().includes(host))) $("stop").click();
    if (busy && !event.composedPath().includes(host)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }
  function blockPointer(event) {
    if (!busy || !event.isTrusted || event.composedPath().includes(host)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  window.addEventListener("keydown", keyboard, true);
  for (const event of ["pointerdown","mousedown","pointerup","mouseup","click"]) window.addEventListener(event, blockPointer, true);
  $("close").onclick = () => {
    resetPicking();
    cancelAnimationFrame(frame);
    window.removeEventListener("keydown", keyboard, true);
    for (const event of ["pointerdown","mousedown","pointerup","mouseup","click"]) window.removeEventListener(event, blockPointer, true);
    host.remove();
  };

  async function waitFor(read, timeout = 1800) {
    let deadline = performance.now() + timeout;
    do {
      const value = read();
      if (value) return value;
      const paused = !drawing() && performance.now();
      await delay(50);
      if (paused) deadline += performance.now() - paused;
    } while (performance.now() < deadline);
    return null;
  }

  function clickControl(control) {
    if (control.matches("a[href],:disabled,[aria-disabled=true]")) {
      throw new Error("El control no es un botón disponible.");
    }
    const preventNavigation = (event) => event.preventDefault();
    const withinLink = control.closest("a[href]");
    if (withinLink) control.addEventListener("click", preventNavigation, true);
    try {
      control.click();
    } finally {
      if (withinLink) control.removeEventListener("click", preventNavigation, true);
    }
  }

  function dialogButtons(root, pattern) {
    const controls = elements(root, "button,[role=button]").filter((item) => hasLabel(item, pattern));
    return controls.filter((item) => !controls.some((other) => item !== other && other.contains(item)));
  }

  const openDialogs = () => elements(document, dialogs).filter((node, _, all) =>
    !all.some((other) => node !== other && other.contains(node)));

  // Se reconoce por sus dos botones y no por el título, que cambia según el idioma y la versión de la web.
  function deleteDialog(ignored) {
    const found = openDialogs().filter((node) => !ignored.has(node) &&
      dialogButtons(node, deletion).length === 1 && dialogButtons(node, cancelLabel).length === 1);
    return found.length === 1 ? found[0] : null;
  }

  // Deja la página limpia tras un fallo para poder seguir con el chat siguiente.
  async function recover(opened, ignored) {
    const dialog = deleteDialog(ignored);
    if (dialog) {
      clickControl(dialogButtons(dialog, cancelLabel)[0]);
      await waitFor(() => !visible(dialog), 1500);
    }
    if (opened?.menu.isConnected) await closeMenu(opened);
  }

  async function openMenu(match, id) {
    const { button } = match;
    if ([deletion, pin, unpin].some((pattern) => hasLabel(button, pattern))) {
      throw new Error("El botón asociado es una acción directa. Calibra el botón ⋯ de esa fila.");
    }
    const isPopup = (node) => {
      if (!visible(node) || !onScreen(node) || node.closest('[aria-hidden="true"]') ||
          node.contains(match.link) || chatLinks(node).length) return false;
      return node.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false;
    };
    const popups = (query) => Array.from(document.querySelectorAll(query)).filter(isPopup);
    const existingMenus = new Set(popups(menus));
    // Si el botón declara qué menú controla (aria-controls, p. ej. Gemini), solo se mira ese menú.
    // Así un menú anterior que tardó en cerrarse no se confunde con el de esta fila.
    const ownMenu = (menu) => {
      // aria-controls aparece cuando el menú ya está abierto, así que se lee en cada búsqueda.
      const owner = [button, button.closest("[aria-controls]"), button.querySelector("[aria-controls]")]
        .find((node) => node?.getAttribute("aria-controls"));
      const target = owner && document.getElementById(owner.getAttribute("aria-controls"));
      return !target || target === menu || target.contains(menu) || menu.contains(target);
    };
    const find = () => {
      const controls = new Set(popups(menus).filter((menu) => !existingMenus.has(menu) && ownMenu(menu))
        .flatMap((menu) => elements(menu, menuActions)));
      const items = Array.from(controls);
      const deletes = items.filter((item) => hasLabel(item, deletion)).filter((item, _, matching) =>
        !matching.some((other) => other !== item && other.contains(item)));
      if (deletes.length > 1) throw new Error("Aparecieron varios botones de borrado.");
      if (deletes.length !== 1) return null;
      const remove = deletes[0];
      const menu = remove.closest(menus);
      return { remove, menu, button, actions: items.filter((item) => menu.contains(item)) };
    };
    if (!onScreen(match.link)) {
      match.link.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      await delay(40);
    }
    check();
    const current = controlsFor(id);
    if (current.length !== 1 || current[0].button !== button || current[0].link !== match.link ||
        chatLinks(calibration.scope).filter((link) => chatId(link) === id).length !== 1) return null;
    if (button.hasAttribute("data-state") && button.getAttribute("aria-haspopup") === "menu") {
      button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
      if (!await waitFor(find, 250) && !stopped) clickControl(button);
    } else {
      clickControl(button);
    }
    const result = await waitFor(find, 900);
    if (!result) {
      // El menú puede abrirse tarde. Si aparece, se cierra para que no quede abierto junto al de la fila siguiente.
      const late = await waitFor(find, 700);
      if (late) {
        await closeMenu(late);
        return null;
      }
      if (popups(menus).some((menu) => !existingMenus.has(menu))) throw new Error("El menú se abrió, pero no encontré la acción «Eliminar». Ciérralo y vuelve a revisar.");
    }
    return result;
  }

  async function closeMenu({ menu, button }) {
    // Durante la animación el menú puede parecer oculto aunque siga abierto; aria-expanded del botón es fiable.
    const expanded = () => [button, button.closest("[aria-haspopup=menu]"), button.querySelector("[aria-haspopup=menu]")]
      .some((node) => node?.getAttribute("aria-expanded") === "true");
    const closed = () => (!visible(menu) || !!menu.closest('[aria-hidden="true"]') ||
      menu.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) && !expanded();
    if (closed()) return;
    const backdrop = elements(document, ".cdk-overlay-backdrop");
    if (profile.name === "Gemini" && backdrop.length === 1) {
      clickControl(backdrop[0]);
      if (await waitFor(closed, 250)) return;
    }
    const focused = menu.contains(document.activeElement) ? document.activeElement : menu;
    focused.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true, cancelable: true
    }));
    if (await waitFor(closed, 400)) return;
    if (button.isConnected && button.getAttribute("aria-expanded") === "true") clickControl(button);
    if (!await waitFor(closed, 500)) throw new Error("El menú sigue abierto tras intentar cerrarlo. Recarga la página.");
  }

  function classify(actions) {
    if (actions.some((item) => hasLabel(item, unpin))) return "protected";
    if (actions.some((item) => hasLabel(item, pin))) return "ready";
    return profile.name === "Claude" ? "manual" : "uncertain";
  }

  async function task(work) {
    dismissConfirmation();
    busy = true;
    stopped = false;
    render();
    try { await work(); }
    catch (error) {
      announce(error.message + (results.length ? " Revisa la lista para ver el progreso." : ""));
    }
    finally {
      if (stopped) clearSelection();
      busy = false;
      render();
    }
  }

  $("scan").onclick = () => task(async () => {
    results = [];
    await ensureScope();
    results = await collectHistory();
    if (!results.length) {
      announce("No encontré chats en la parte visible del historial. Abre la barra lateral y vuelve a revisar.");
      return;
    }
    const identities = Array.from(results);
    let consecutiveFailures = 0;
    for (const [index, item] of identities.entries()) {
      await awake();
      await ensureScope();
      announce("Revisando " + (index + 1) + " de " + identities.length + "…");
      const match = await resolveItem(item);
      if (match.reason) { item.state = match.reason; continue; }
      const opened = await openMenu(match, item.id);
      if (!opened) {
        check();
        if (++consecutiveFailures === 3) throw new Error("Tres menús seguidos no se pudieron abrir. Recarga la página y vuelve a calibrar.");
        continue;
      }
      consecutiveFailures = 0;
      item.state = classify(opened.actions);
      await closeMenu(opened);
      check();
    }
    const counts = (state) => results.filter((item) => item.state === state).length;
    announce("Revisión terminada. " + counts("ready") + " no fijados, " + counts("protected") + " protegidos, " + (counts("uncertain") + counts("unavailable")) + " omitidos y " + counts("manual") + " por verificar manualmente.");
  });

  $("select").onclick = () => {
    dismissConfirmation();
    for (const item of results) if (item.state === "ready") item.selected = true;
    render();
  };

  function selectedBatch() {
    return results.filter((item) => item.selected && ["ready", "manual"].includes(item.state));
  }

  $("run").onclick = () => {
    const batch = selectedBatch();
    const manual = batch.filter((item) => item.state === "manual").length;
    $("batch-count").textContent = "Se borrarán hasta " + batch.length + " chats de " + profile.name +
      ". Esta acción es irreversible." + (manual ? " Incluye " + manual + " chats verificados manualmente." : "");
    $("confirm-batch").hidden = false;
    $("batch-word").focus();
  };

  $("confirm-batch").onsubmit = (event) => {
    event.preventDefault();
    if (busy || $("batch-word").value !== "BORRAR") return;
    const batch = selectedBatch();
    if (!batch.length) return;
    return task(async () => {
      let deleted = 0;
      let skipped = 0;
      let failures = 0;
      let unconfirmed = 0;
      const pending = new Map(batch.map((item) => [item.id, item]));
      const count = () => { $("progress").textContent = "Borrados: " + deleted + " · Omitidos: " + skipped + (unconfirmed ? " · Sin confirmar: " + unconfirmed : ""); };
      const skip = (item, state) => {
        item.selected = false;
        item.state = state;
        skipped++;
        count();
        render();
      };
      count();
      for (const [index, item] of batch.entries()) {
        pending.delete(item.id);
        await awake();
        await ensureScope();
        const progress = (step) => announce("Chat " + (index + 1) + " de " + batch.length + " · " + step);
        const ignored = new Set(openDialogs());
        let opened;
        try {
          progress("Localizando fila");
          const match = await resolveItem(item);
          if (match.reason) { skip(item, match.reason); continue; }
          progress("Abriendo menú");
          opened = await openMenu(match, item.id);
          if (!opened) throw new Error("El menú no se abrió.");
          const currentState = classify(opened.actions);
          if (currentState !== item.state || protectedRow(match)) {
            await closeMenu(opened);
            skip(item, currentState === "protected" || protectedRow(match) ? "protected" : "uncertain");
            continue;
          }
          check();
          if (!match.link.isConnected || chatId(match.link) !== item.id ||
              !opened.menu.contains(opened.remove) || !opened.remove.isConnected) {
            throw new Error("La fila o su menú cambió antes de pulsar Eliminar.");
          }
          const slot = slotAt(match.link);
          const confirmed = await removeChat(item, match, opened, ignored, progress);
          item.selected = false;
          item.state = confirmed ? "deleted" : "unconfirmed";
          if (confirmed) deleted++; else unconfirmed++;
          failures = 0;
          const replacement = occupantAt(calibration.scope, slot);
          const nextItem = replacement && pending.get(chatId(replacement));
          if (nextItem) nextItem.position = rememberHistoryPosition([replacement]);
          count();
          render();
        } catch (error) {
          await recover(opened, ignored);
          check();
          skip(item, "failed");
          if (++failures === 3) throw new Error("Tres chats seguidos fallaron. Último motivo: " + error.message + " Recarga la página y vuelve a revisar.");
        }
      }
      announce("Terminado. Borrados: " + deleted + ". Omitidos: " + skipped + "." + (unconfirmed ? " Sin confirmar: " + unconfirmed + "." : "") +
        " Para comprobarlo, recarga la página y pulsa «Revisar chats».");
    });
  };

  async function removeChat(item, match, opened, ignored, progress) {
    progress("Esperando respuesta de " + profile.name);
    clickControl(opened.remove);
    const rowGone = () => (calibration.scope.isConnected || autoCalibrate()) &&
      !Array.from(calibration.scope.querySelectorAll("a[href]")).some((link) => chatId(link) === item.id);
    let missingSince;
    const outcome = await waitFor(() => {
      const dialog = deleteDialog(ignored);
      if (dialog) return { dialog };
      // Gemini puede borrar sin preguntar.
      if (profile.name === "Gemini" && rowGone() && !visible(opened.menu) && !match.row.isConnected) {
        missingSince ??= performance.now();
        if (performance.now() - missingSince >= 250) return {};
      } else {
        missingSince = undefined;
      }
      return null;
    }, 4000);
    if (!outcome) throw new Error("No apareció la confirmación de borrado.");
    const { dialog } = outcome;
    if (!dialog) return true;
    check();
    progress("Confirmando en el diálogo");
    // Recién abierto, el diálogo puede ignorar el clic (pasa en Claude): se espera un poco y, si sigue abierto, se repite.
    await delay(250);
    await awake();
    const answered = serverAnswer();
    for (let attempt = 0; attempt < 4 && visible(dialog); attempt++) {
      check();
      const confirm = dialogButtons(dialog, deletion)[0];
      if (confirm && !confirm.matches(":disabled,[aria-disabled=true]")) clickControl(confirm);
      if (await waitFor(() => !visible(dialog), 2000)) break;
    }
    progress("Verificando que el chat desapareció");
    if (!await waitFor(() => !visible(dialog), 15000)) throw new Error("El diálogo de borrado no se cerró.");
    // Gemini quita la fila antes de que el servidor responda, y otras veces la deja aunque el chat ya no exista.
    await answered;
    return Boolean(await waitFor(rowGone, profile.name === "Gemini" ? 4000 : 15000));
  }

  // En Gemini, espera a que termine la petición enviada tras confirmar, para no encadenar borrados que se pierden.
  function serverAnswer() {
    if (profile.name !== "Gemini") return Promise.resolve();
    return new Promise((resolve) => {
      const start = performance.now();
      const finish = () => { observer.disconnect(); resolve(); };
      const observer = new PerformanceObserver((list) => {
        if (list.getEntries().some((entry) => entry.startTime >= start && entry.name.includes("batchexecute"))) finish();
      });
      observer.observe({ type: "resource" });
      setTimeout(finish, 3000);
    });
  }

  announce(autoCalibrate()
    ? "Listo. Pulsa «Revisar chats» para generar la vista previa."
    : "No veo chats en la barra lateral. Si tienes, ábrela y pulsa «Revisar chats»; si no los reconoce, usa «Calibrar menú».");
  refresh();
  $("scan").focus();
})();
