'use strict';

(() => {
  // ---------- Constantes ----------
  const ESTADOS = [
    ['sin_contactar', 'Sin contactar'],
    ['no_contesta', 'No contesta'],
    ['bad_lead', 'Bad lead'],
    ['buen_lead', 'Buen lead'],
    ['buzon_directo', 'Buzón directo'],
  ];
  const NOMBRE_ESTADO = Object.fromEntries(ESTADOS);
  const RESULTADOS = ESTADOS.slice(1).map(([id]) => id);
  const POR_PAGINA = 50;
  const AVISO_RESPALDO_CADA = 10; // contactos nuevos sin respaldar
  const LS = {
    clave: 'crm.clave',
    datos: 'crm.datosCifrados',
    contactos: 'crm.contactos',
    respaldo: 'crm.ultimoRespaldo',
  };
  const TIPO_RESPALDO = 'respaldo-crm-leads';
  const TODAS = '__todas__';
  const SIN_PROVINCIA = '__sin__';

  const $ = (id) => document.getElementById(id);
  const fmtNum = (n) => n.toLocaleString('es-AR');
  const fmtFecha = new Intl.DateTimeFormat('es-AR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const fmtFechaCorta = new Intl.DateTimeFormat('es-AR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });

  // ---------- Estado de la app ----------
  let clave = null;
  let leads = [];              // { tel, nombre, ciudad, provincia, tc, busq }
  const porTel = new Map();
  let contactos = {};          // tel -> [{ resultado, detalle, fecha }] (orden cronológico)
  const filtro = { texto: '', estado: null, tc: false, provincia: TODAS };
  let filtrados = [];
  let mostrados = 0;
  let leadAbierto = null;
  let resultadoElegido = null;
  const pilaPaneles = [];

  // ---------- Utilidades ----------
  function leerLS(k) { try { return localStorage.getItem(k); } catch { return null; } }
  function escribirLS(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function normalizar(s) {
    return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  function b64urlABytes(s) {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  }
  function bytesAB64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  let timerToast;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(timerToast);
    timerToast = setTimeout(() => { t.hidden = true; }, 2600);
  }

  function estadoDe(tel) {
    const h = contactos[tel];
    return h && h.length ? h[h.length - 1].resultado : 'sin_contactar';
  }

  // ---------- Datos: descifrado ----------
  function claveDelLink() {
    const m = location.hash.match(/(?:^#|&)k=([A-Za-z0-9_-]{43})(?:&|$)/);
    return m ? m[1] : null;
  }

  async function descifrar(buf, claveB64) {
    const key = await crypto.subtle.importKey('raw', b64urlABytes(claveB64), 'AES-GCM', false, ['decrypt']);
    const plano = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12));
    const flujo = new Blob([plano]).stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(flujo).text());
  }

  async function obtenerDatosCifrados() {
    try {
      const r = await fetch('data/leads.json.enc', { cache: 'no-cache' });
      if (!r.ok) throw new Error(String(r.status));
      return new Uint8Array(await r.arrayBuffer());
    } catch (err) {
      // Sin señal: usamos la última copia guardada en el celular.
      const copia = leerLS(LS.datos);
      if (copia) return Uint8Array.from(atob(copia), (c) => c.charCodeAt(0));
      throw err;
    }
  }

  function cargarContactos() {
    try {
      const obj = JSON.parse(leerLS(LS.contactos) || '{}');
      return obj && typeof obj === 'object' ? obj : {};
    } catch { return {}; }
  }

  function guardarContactos() {
    return escribirLS(LS.contactos, JSON.stringify(contactos));
  }

  function mostrarBloqueo(msg) {
    $('cargando').hidden = true;
    $('principal').hidden = true;
    $('bloqueado').hidden = false;
    if (msg) $('bloqueado-msg').innerHTML = msg;
  }

  async function iniciar() {
    if (history.state && history.state.panel) history.replaceState(null, '');
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    contactos = cargarContactos();

    if (!window.crypto || !crypto.subtle || typeof DecompressionStream === 'undefined') {
      mostrarBloqueo('Este navegador es muy viejo. Actualizá Chrome o Safari y volvé a abrir el link.');
      return;
    }

    const candidatas = [...new Set([claveDelLink(), leerLS(LS.clave)].filter(Boolean))];
    if (!candidatas.length) { mostrarBloqueo(); return; }

    let buf;
    try {
      buf = await obtenerDatosCifrados();
    } catch {
      mostrarBloqueo('No hay conexión a internet. Conectate y volvé a abrir la app.');
      return;
    }

    let datos = null;
    for (const c of candidatas) {
      try { datos = await descifrar(buf, c); clave = c; break; } catch { /* probamos la siguiente */ }
    }
    if (!datos) {
      mostrarBloqueo('El link no es válido. Abrí la app con el link completo que te pasaron (el que termina en <b>#k=…</b>).');
      return;
    }

    escribirLS(LS.clave, clave);
    escribirLS(LS.datos, bytesAB64(buf));
    prepararLeads(datos.leads);
    $('cargando').hidden = true;
    $('principal').hidden = false;
    renderChips();
    renderProvincias();
    renderContadores();
    aplicarFiltros();
    actualizarAvisoRespaldo();
  }

  function prepararLeads(filas) {
    leads = filas.map(([tel, nombre, ciudad, provincia, tc]) => ({
      tel: String(tel),
      nombre: nombre || '',
      ciudad: ciudad || '',
      provincia: provincia || '',
      tc: !!tc,
      busq: normalizar(`${nombre} ${ciudad} ${tel}`),
    }));
    porTel.clear();
    for (const l of leads) porTel.set(l.tel, l);
  }

  // ---------- Contadores ----------
  function contar() {
    const c = { total: leads.length };
    for (const [id] of ESTADOS) c[id] = 0;
    for (const l of leads) c[estadoDe(l.tel)]++;
    return c;
  }

  function renderContadores() {
    const c = contar();
    const items = [['total', 'Total', c.total], ...ESTADOS.map(([id, nombre]) => [id, nombre, c[id]])];
    $('contadores').innerHTML = items.map(([id, nombre, n]) => {
      const activo = id === 'total' ? !filtro.estado && !filtro.tc : filtro.estado === id;
      return `<button type="button" class="contador${activo ? ' activo' : ''}" data-estado="${id}" aria-pressed="${activo}">
        <b>${fmtNum(n)}</b><span>${esc(nombre)}</span></button>`;
    }).join('');
  }

  // ---------- Filtros ----------
  function renderChips() {
    const chips = [[null, 'Todos'], ...ESTADOS];
    $('chips').innerHTML = chips.map(([id, nombre]) =>
      `<button type="button" class="chip" data-estado="${id || ''}" aria-pressed="${filtro.estado === id}">${esc(nombre)}</button>`,
    ).join('') + `<button type="button" class="chip chip-tc" data-tc="1" aria-pressed="${filtro.tc}">TC</button>`;
  }

  function renderProvincias() {
    const cuenta = new Map();
    for (const l of leads) cuenta.set(l.provincia, (cuenta.get(l.provincia) || 0) + 1);
    const provincias = [...cuenta.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b, 'es'));
    let html = `<option value="${TODAS}">Todas las provincias (${fmtNum(leads.length)})</option>`;
    html += provincias.map((p) => `<option value="${esc(p)}">${esc(p)} (${fmtNum(cuenta.get(p))})</option>`).join('');
    if (cuenta.get('')) html += `<option value="${SIN_PROVINCIA}">Sin provincia (${fmtNum(cuenta.get(''))})</option>`;
    const sel = $('provincia');
    sel.innerHTML = html;
    sel.value = filtro.provincia;
  }

  function palabrasBusqueda(texto) {
    // Si todo lo escrito parece un teléfono ("+54 9 362 412-3456"), lo buscamos como un solo número.
    if (/^[\d\s+().-]+$/.test(texto) && /\d/.test(texto)) {
      const dig = texto.replace(/\D/g, '');
      return [dig.length > 10 ? dig.slice(-10) : dig];
    }
    return normalizar(texto).split(/\s+/).filter(Boolean).map((p) => {
      // Teléfonos escritos con guiones, puntos o con +549 adelante.
      if (/^[\d+().-]+$/.test(p)) {
        const dig = p.replace(/\D/g, '');
        return dig.length > 10 ? dig.slice(-10) : dig;
      }
      return p;
    }).filter(Boolean);
  }

  function aplicarFiltros() {
    const palabras = palabrasBusqueda(filtro.texto);
    filtrados = leads.filter((l) => {
      if (filtro.estado && estadoDe(l.tel) !== filtro.estado) return false;
      if (filtro.tc && !l.tc) return false;
      if (filtro.provincia === SIN_PROVINCIA ? l.provincia !== '' : filtro.provincia !== TODAS && l.provincia !== filtro.provincia) return false;
      return palabras.every((p) => l.busq.includes(p));
    });
    $('provincia').classList.toggle('activo', filtro.provincia !== TODAS);
    $('lista').innerHTML = '';
    mostrados = 0;
    mostrarMas();
  }

  function setEstado(estado) {
    filtro.estado = estado;
    renderChips();
    renderContadores();
    aplicarFiltros();
  }

  // ---------- Lista ----------
  function htmlLead(l) {
    const estado = estadoDe(l.tel);
    const h = contactos[l.tel];
    const lugar = [l.ciudad, l.provincia].filter(Boolean).join(' · ');
    let pie = '';
    if (estado !== 'sin_contactar') {
      const ultimo = h[h.length - 1];
      pie = `<div class="lead-pie"><span class="tag tag-${estado}">${esc(NOMBRE_ESTADO[estado])}</span>
        <span class="lead-fecha">${esc(fmtFechaCorta.format(new Date(ultimo.fecha)))}${h.length > 1 ? ` · ${h.length} contactos` : ''}</span></div>`;
    }
    return `<div class="lead-fila1"><span class="lead-nombre">${esc(l.nombre || '(Sin nombre)')}</span>${l.tc ? '<span class="tag tag-tc">TC</span>' : ''}</div>
      <div class="lead-tel">${esc(l.tel)}</div>
      ${lugar ? `<div class="lead-lugar">${esc(lugar)}</div>` : ''}${pie}`;
  }

  function mostrarMas() {
    const lista = $('lista');
    const frag = document.createDocumentFragment();
    const hasta = Math.min(mostrados + POR_PAGINA, filtrados.length);
    for (let i = mostrados; i < hasta; i++) {
      const l = filtrados[i];
      const li = document.createElement('li');
      li.innerHTML = `<button type="button" class="lead" data-tel="${esc(l.tel)}">${htmlLead(l)}</button>`;
      frag.appendChild(li);
    }
    lista.appendChild(frag);
    mostrados = hasta;

    const total = filtrados.length;
    if (!total) {
      lista.innerHTML = '<li class="vacio">No hay leads que coincidan con la búsqueda o los filtros.</li>';
    }
    $('resultado-busqueda').textContent = total
      ? (total === leads.length ? `${fmtNum(total)} leads` : `${fmtNum(total)} de ${fmtNum(leads.length)} leads`) +
        (mostrados < total ? ` · mostrando ${fmtNum(mostrados)}` : '')
      : '';
    const btn = $('ver-mas');
    const quedan = total - mostrados;
    btn.hidden = quedan <= 0;
    btn.textContent = `Ver más (${fmtNum(Math.min(POR_PAGINA, quedan))} de ${fmtNum(quedan)} restantes)`;
  }

  function actualizarFila(tel) {
    const btn = $('lista').querySelector(`.lead[data-tel="${CSS.escape(tel)}"]`);
    const l = porTel.get(tel);
    if (btn && l) btn.innerHTML = htmlLead(l);
  }

  // ---------- Paneles (con soporte para el botón "atrás" del celular) ----------
  function abrirPanel(el) {
    el.hidden = false;
    el.scrollTop = 0;
    pilaPaneles.push(el);
    document.body.classList.add('sin-scroll');
    history.pushState({ panel: el.id }, '');
  }

  function cerrarPanelSuperior() {
    const el = pilaPaneles.pop();
    if (el) el.hidden = true;
    if (el && el.id === 'ficha') leadAbierto = null;
    if (!pilaPaneles.length) document.body.classList.remove('sin-scroll');
  }

  window.addEventListener('popstate', () => {
    if (pilaPaneles.length) cerrarPanelSuperior();
  });

  // ---------- Ficha ----------
  function abrirFicha(tel) {
    const l = porTel.get(tel);
    if (!l) return;
    leadAbierto = l;
    resultadoElegido = null;
    $('detalle').value = '';
    renderFicha();
    abrirPanel($('ficha'));
  }

  function renderFicha() {
    const l = leadAbierto;
    if (!l) return;
    const estado = estadoDe(l.tel);
    $('ficha-nombre').textContent = l.nombre || '(Sin nombre)';
    $('ficha-etiquetas').innerHTML =
      (l.tc ? '<span class="tag tag-tc">TC</span>' : '') +
      `<span class="tag tag-${estado}">${esc(NOMBRE_ESTADO[estado])}</span>`;
    $('ficha-tel').textContent = l.tel;
    $('ficha-lugar').textContent = [l.ciudad, l.provincia].filter(Boolean).join(' · ');
    $('btn-llamar').href = `tel:+549${l.tel}`;
    $('btn-whatsapp').href = `https://wa.me/549${l.tel}`;

    $('resultados').innerHTML = RESULTADOS.map((id) =>
      `<button type="button" class="resultado" role="radio" data-r="${id}" aria-checked="${resultadoElegido === id}">${esc(NOMBRE_ESTADO[id])}</button>`,
    ).join('');

    const guardar = $('guardar');
    guardar.disabled = !resultadoElegido;
    guardar.textContent = resultadoElegido ? 'Guardar' : 'Elegí un resultado para guardar';

    const h = contactos[l.tel] || [];
    $('historial').innerHTML = h.length
      ? h.slice().reverse().map((e) => `<li>
          <div class="h-fila"><span class="tag tag-${e.resultado}">${esc(NOMBRE_ESTADO[e.resultado])}</span>
          <time datetime="${esc(e.fecha)}">${esc(fmtFecha.format(new Date(e.fecha)))}</time></div>
          ${e.detalle ? `<p>${esc(e.detalle)}</p>` : ''}</li>`).join('')
      : '<li class="vacio">Todavía no hay contactos registrados.</li>';
  }

  let persistenciaPedida = false;
  function guardarContacto() {
    const l = leadAbierto;
    if (!l || !resultadoElegido) return;
    const entrada = { resultado: resultadoElegido, detalle: $('detalle').value.trim(), fecha: new Date().toISOString() };
    (contactos[l.tel] = contactos[l.tel] || []).push(entrada);
    if (!guardarContactos()) {
      contactos[l.tel].pop();
      if (!contactos[l.tel].length) delete contactos[l.tel];
      toast('No se pudo guardar en este navegador. ¿Estás en modo incógnito?');
      return;
    }
    if (!persistenciaPedida && navigator.storage && navigator.storage.persist) {
      persistenciaPedida = true;
      navigator.storage.persist().catch(() => {});
    }
    resultadoElegido = null;
    $('detalle').value = '';
    renderFicha();
    actualizarFila(l.tel);
    renderContadores();
    actualizarAvisoRespaldo();
    toast(`Guardado: ${NOMBRE_ESTADO[entrada.resultado]}`);
  }

  // ---------- Respaldo ----------
  function totalContactos() {
    let n = 0;
    for (const h of Object.values(contactos)) n += h.length;
    return n;
  }

  function contactosSinRespaldar() {
    const ultimo = leerLS(LS.respaldo);
    let n = 0;
    for (const h of Object.values(contactos)) for (const e of h) if (!ultimo || e.fecha > ultimo) n++;
    return n;
  }

  function actualizarAvisoRespaldo() {
    $('aviso-respaldo').hidden = contactosSinRespaldar() < AVISO_RESPALDO_CADA;
  }

  function renderInfoRespaldo() {
    const n = totalContactos();
    const leadsMarcados = Object.keys(contactos).filter((t) => contactos[t].length).length;
    const ultimo = leerLS(LS.respaldo);
    const sin = contactosSinRespaldar();
    $('respaldo-info').innerHTML =
      `En este celular hay <b>${fmtNum(n)}</b> contacto${n === 1 ? '' : 's'} guardado${n === 1 ? '' : 's'} en <b>${fmtNum(leadsMarcados)}</b> lead${leadsMarcados === 1 ? '' : 's'}.<br>` +
      (ultimo
        ? `Último respaldo: ${esc(fmtFecha.format(new Date(ultimo)))}${sin ? ` (${fmtNum(sin)} contacto${sin === 1 ? '' : 's'} nuevo${sin === 1 ? '' : 's'} desde entonces)` : ''}.`
        : 'Todavía no hiciste ningún respaldo.');
  }

  function exportarRespaldo() {
    const ahora = new Date();
    const datos = {
      tipo: TIPO_RESPALDO,
      version: 1,
      exportado: ahora.toISOString(),
      clave,
      contactos,
    };
    const blob = new Blob([JSON.stringify(datos, null, 1)], { type: 'application/json' });
    const p = (n) => String(n).padStart(2, '0');
    const nombre = `respaldo-leads-${ahora.getFullYear()}-${p(ahora.getMonth() + 1)}-${p(ahora.getDate())}-${p(ahora.getHours())}${p(ahora.getMinutes())}.json`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 20000);
    escribirLS(LS.respaldo, ahora.toISOString());
    actualizarAvisoRespaldo();
    renderInfoRespaldo();
    toast('Respaldo descargado');
  }

  const claveEntrada = (e) => `${e.fecha}|${e.resultado}|${e.detalle}`;

  async function importarRespaldo(archivo) {
    let datos;
    try {
      datos = JSON.parse(await archivo.text());
    } catch {
      toast('Ese archivo no es un respaldo válido');
      return;
    }
    if (!datos || datos.tipo !== TIPO_RESPALDO || !datos.contactos || typeof datos.contactos !== 'object') {
      toast('Ese archivo no es un respaldo de esta app');
      return;
    }

    const previo = JSON.stringify(contactos);
    let nuevos = 0;
    for (const [tel, lista] of Object.entries(datos.contactos)) {
      if (!/^\d{6,15}$/.test(tel) || !Array.isArray(lista)) continue;
      const actuales = contactos[tel] ? contactos[tel].slice() : [];
      const vistas = new Set(actuales.map(claveEntrada));
      for (const e of lista) {
        if (!e || !RESULTADOS.includes(e.resultado) || Number.isNaN(Date.parse(e.fecha))) continue;
        const limpia = {
          resultado: e.resultado,
          detalle: String(e.detalle == null ? '' : e.detalle).slice(0, 500),
          fecha: new Date(e.fecha).toISOString(),
        };
        const k = claveEntrada(limpia);
        if (vistas.has(k)) continue;
        vistas.add(k);
        actuales.push(limpia);
        nuevos++;
      }
      if (actuales.length) {
        actuales.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
        contactos[tel] = actuales;
      }
    }

    if (!guardarContactos()) {
      contactos = JSON.parse(previo);
      toast('No se pudo guardar en este navegador');
      return;
    }

    // Si la app estaba bloqueada (sin link), el respaldo trae la clave para abrir los leads.
    if (!leads.length) {
      if (typeof datos.clave === 'string') escribirLS(LS.clave, datos.clave);
      location.reload();
      return;
    }

    renderContadores();
    aplicarFiltros();
    renderInfoRespaldo();
    actualizarAvisoRespaldo();
    toast(nuevos ? `Respaldo importado: ${fmtNum(nuevos)} contacto${nuevos === 1 ? '' : 's'} recuperado${nuevos === 1 ? '' : 's'}` : 'Respaldo importado: ya tenías todo');
  }

  // ---------- Eventos ----------
  $('contadores').addEventListener('click', (ev) => {
    const b = ev.target.closest('.contador');
    if (!b) return;
    const id = b.dataset.estado;
    if (id === 'total') { filtro.tc = false; setEstado(null); }
    else setEstado(filtro.estado === id ? null : id);
  });

  $('chips').addEventListener('click', (ev) => {
    const b = ev.target.closest('.chip');
    if (!b) return;
    if (b.dataset.tc) {
      filtro.tc = !filtro.tc;
      renderChips();
      renderContadores();
      aplicarFiltros();
    } else {
      setEstado(b.dataset.estado || null);
    }
  });

  $('provincia').addEventListener('change', (ev) => {
    filtro.provincia = ev.target.value;
    aplicarFiltros();
  });

  let timerBusqueda;
  $('buscar').addEventListener('input', (ev) => {
    clearTimeout(timerBusqueda);
    timerBusqueda = setTimeout(() => {
      filtro.texto = ev.target.value;
      aplicarFiltros();
    }, 150);
  });
  $('buscar').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') ev.target.blur();
  });

  $('lista').addEventListener('click', (ev) => {
    const b = ev.target.closest('.lead');
    if (b) abrirFicha(b.dataset.tel);
  });

  $('ver-mas').addEventListener('click', mostrarMas);

  $('resultados').addEventListener('click', (ev) => {
    const b = ev.target.closest('.resultado');
    if (!b) return;
    resultadoElegido = resultadoElegido === b.dataset.r ? null : b.dataset.r;
    renderFicha();
  });

  $('guardar').addEventListener('click', guardarContacto);

  $('btn-respaldo').addEventListener('click', () => {
    renderInfoRespaldo();
    abrirPanel($('panel-respaldo'));
  });

  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-accion]');
    if (!b) return;
    const accion = b.dataset.accion;
    if (accion === 'cerrar') history.back();
    else if (accion === 'exportar') exportarRespaldo();
    else if (accion === 'importar') $('archivo-respaldo').click();
  });

  $('archivo-respaldo').addEventListener('change', (ev) => {
    const archivo = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (archivo) importarRespaldo(archivo);
  });

  iniciar();
})();
