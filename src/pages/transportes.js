export async function renderTransportes(el, { supabase, currentUser, isObserver }) {
  const canEdit = ['jefe','logistica'].includes(currentUser.rol)

  el.innerHTML = `
    <div class="page-header">
      <div class="page-title-group"><span class="page-title">Transportes externos</span><span class="page-subtitle" id="transp-count"></span></div>
      ${canEdit ? '<button class="btn-add" id="btn-new-transp"><i class="ti ti-plus"></i> Nuevo transporte</button>' : ''}
    </div>
    ${isObserver ? '<div class="observer-badge"><i class="ti ti-eye"></i> Modo observador — solo lectura</div>' : ''}
    <div class="search-bar">
      <input class="search-input" id="transp-search" placeholder="Buscar transporte...">
      <select class="filter-select" id="transp-filter">
        <option value="">Todos</option>
        <option value="reparto">Con reparto</option>
        <option value="retira">Retira en depósito</option>
        <option value="sin">Sin dirección</option>
      </select>
    </div>
    <div id="transp-list"><div class="loading">Cargando...</div></div>

    <!-- Modal detalle transporte -->
    <div class="modal-overlay" id="modal-detalle-transp">
      <div class="modal" style="max-width:640px;width:95%">
        <div class="modal-top-bar"></div>
        <div class="modal-header">
          <span class="modal-title" id="detalle-transp-title">Detalle transporte</span>
          <button class="modal-close" id="close-detalle-transp"><i class="ti ti-x"></i></button>
        </div>
        <div class="modal-body" style="padding:0">
          <div style="display:flex;border-bottom:1px solid #1e1e1e;padding:0 20px">
            <button class="tab-btn active" id="tab-btn-clientes" style="padding:12px 16px;background:none;border:none;border-bottom:2px solid #d4a830;color:#d4a830;font-size:12px;cursor:pointer;margin-bottom:-1px">
              <i class="ti ti-users" style="font-size:12px"></i> Clientes
            </button>
            <button class="tab-btn" id="tab-btn-movimientos" style="padding:12px 16px;background:none;border:none;border-bottom:2px solid transparent;color:#555;font-size:12px;cursor:pointer;margin-bottom:-1px">
              <i class="ti ti-history" style="font-size:12px"></i> Historial de movimientos
            </button>
          </div>
          <div id="detalle-tab-clientes" style="padding:16px 20px;max-height:440px;overflow-y:auto">
            <div class="loading">Cargando...</div>
          </div>
          <div id="detalle-tab-movimientos" style="display:none">
            <div style="padding:12px 20px;border-bottom:1px solid #1a1a1a;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <select id="mov-filtro-rapido" style="background:#111;border:1px solid #222;color:#888;padding:5px 8px;border-radius:2px;font-size:11px;cursor:pointer">
                <option value="30">Último mes</option>
                <option value="90">Últimos 3 meses</option>
                <option value="180">Últimos 6 meses</option>
                <option value="365">Último año</option>
                <option value="0">Todo</option>
                <option value="custom">Período personalizado</option>
              </select>
              <div id="mov-custom-rango" style="display:none;gap:6px;align-items:center">
                <input type="date" id="mov-fecha-desde" style="background:#111;border:1px solid #222;color:#888;padding:4px 8px;border-radius:2px;font-size:11px">
                <span style="color:#444;font-size:11px">a</span>
                <input type="date" id="mov-fecha-hasta" style="background:#111;border:1px solid #222;color:#888;padding:4px 8px;border-radius:2px;font-size:11px">
                <button id="mov-btn-aplicar" style="background:#1a1a1a;border:1px solid #d4a830;color:#d4a830;padding:4px 10px;border-radius:2px;font-size:11px;cursor:pointer">Aplicar</button>
              </div>
            </div>
            <div id="detalle-movimientos-contenido" style="padding:12px 20px;max-height:380px;overflow-y:auto">
              <div class="loading">Cargando...</div>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-cancel" id="close-detalle-transp2">Cerrar</button>
        </div>
      </div>
    </div>

    <div class="modal-overlay" id="modal-transp">
      <div class="modal"><div class="modal-top-bar"></div>
        <div class="modal-header">
          <span class="modal-title" id="modal-transp-title">Nuevo transporte</span>
          <button class="modal-close" id="close-transp"><i class="ti ti-x"></i></button>
        </div>
        <div class="modal-body">
          <div class="form-row"><label class="form-label">Nombre <span class="req">*</span></label><input class="form-input" id="t-nombre" placeholder="Ej: Transporte Rápido SA"></div>
          <div class="form-row">
            <label class="form-label">Dirección</label>
            <input class="form-input" id="t-direccion" placeholder="Dirección del depósito del transporte">
            <div class="form-hint">Requerida para incluir en recorridos de reparto</div>
          </div>
          <div class="form-row-2">
            <div><label class="form-label">Teléfono</label><input class="form-input" id="t-telefono" placeholder="351-xxx-xxxx"></div>
            <div><label class="form-label">Contacto</label><input class="form-input" id="t-contacto" placeholder="Nombre de contacto"></div>
          </div>
          <div class="form-row"><label class="form-label">Web</label><input class="form-input" id="t-web" placeholder="andreani.com (sin https://)"></div>
          <div class="form-row"><label class="form-label">Observaciones</label><textarea class="form-textarea" id="t-obs" placeholder="Horarios, aclaraciones..." style="min-height:60px;resize:none"></textarea></div>
          <div class="form-row">
            <label style="display:flex;align-items:center;gap:10px;cursor:pointer;font-size:13px;color:#aaa;">
              <input type="checkbox" id="t-retira" style="accent-color:#d4a830;width:16px;height:16px;">
              <span>Retira en depósito — <span style="color:#555;font-size:12px">no entra en recorridos, viene a buscar al depósito P&B</span></span>
            </label>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-cancel" id="cancel-transp">Cancelar</button>
          <button class="btn-confirm" id="save-transp">Guardar</button>
        </div>
      </div>
    </div>`

  let allTransportes = []
  let editingId = null

  const modal = el.querySelector('#modal-transp')
  el.querySelector('#close-transp').onclick = () => modal.classList.remove('open')
  el.querySelector('#cancel-transp').onclick = () => modal.classList.remove('open')
  modal.onclick = (e) => { if (e.target === modal) modal.classList.remove('open') }

  async function load() {
    const { data } = await supabase.from('transportes').select('*').order('nombre')
    allTransportes = data || []
    renderList(allTransportes)
  }

  function renderList(lista) {
    el.querySelector('#transp-count').textContent = lista.length + ' registros'
    const div = el.querySelector('#transp-list')
    if (lista.length === 0) { div.innerHTML = '<div class="empty-state">Sin transportes registrados</div>'; return }

    // Separar por tipo
    const retiran = lista.filter(t => t.retira_deposito)
    const reparten = lista.filter(t => !t.retira_deposito)

    let html = ''

    if (retiran.length > 0) {
      html += `<div class="section-label">Retiran en depósito</div>`
      html += retiran.map(t => renderCard(t)).join('')
    }

    if (reparten.length > 0) {
      html += `<div class="section-label" style="margin-top:${retiran.length > 0 ? '24px' : '0'}">Reparto externo</div>`
      html += reparten.map(t => renderCard(t)).join('')
    }

    div.innerHTML = html
    div.querySelectorAll('[data-edit]').forEach(btn => {
      btn.onclick = () => openEdit(parseInt(btn.dataset.edit))
    })
    div.querySelectorAll('[data-detalle]').forEach(btn => {
      btn.onclick = () => openDetalle(parseInt(btn.dataset.detalle))
    })
  }

  function renderCard(t) {
    const esRetira = t.retira_deposito
    const habilitado = esRetira ? true : !!t.direccion
    const badge = esRetira
      ? '<span class="badge badge-retira" style="font-size:9px">Retira en depósito</span>'
      : t.direccion
        ? '<span class="badge badge-ok" style="font-size:9px">Hab. reparto</span>'
        : '<span class="badge badge-warn" style="font-size:9px">Sin dirección</span>'

    return `<div style="background:#111;border:1px solid ${esRetira ? '#1a3636' : t.direccion ? '#1e1e1e' : '#2a1a00'};padding:16px 18px;margin-bottom:10px;border-radius:2px;display:flex;align-items:flex-start;gap:14px;">
      <div style="width:36px;height:36px;background:#1a1a1a;border:1px solid #222;border-radius:2px;display:flex;align-items:center;justify-content:center;flex-shrink:0;margin-top:2px">
        <i class="ti ti-truck" style="font-size:18px;color:${esRetira ? '#4dd4d4' : '#444'}"></i>
      </div>
      <div style="flex:1">
        <div style="font-size:14px;color:#ccc;font-weight:600;margin-bottom:4px">${t.nombre}</div>
        ${t.direccion ? `<div style="font-size:12px;color:#444;margin-bottom:2px"><i class="ti ti-map-pin" style="font-size:11px"></i> ${t.direccion}</div>` : ''}
        ${t.telefono ? `<div style="font-size:12px;color:#333"><i class="ti ti-phone" style="font-size:11px"></i> ${t.telefono}${t.contacto ? ' · ' + t.contacto : ''}</div>` : ''}
        ${t.web ? `<div style="font-size:12px;color:#333"><i class="ti ti-world" style="font-size:11px"></i> <a href="https://${t.web}" target="_blank" style="color:#4d9eed;text-decoration:none">${t.web}</a></div>` : ''}
        ${t.observaciones ? `<div style="font-size:11px;color:#2a2a2a;margin-top:6px;border-top:1px solid #1a1a1a;padding-top:6px">${t.observaciones}</div>` : ''}
      </div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:8px;flex-shrink:0">
        ${badge}
        <button class="btn-sm" data-detalle="${t.id}" style="border-color:#2a2a2a;color:#666"><i class="ti ti-chart-bar"></i> Detalle</button>
        ${canEdit ? `<button class="btn-sm primary" data-edit="${t.id}"><i class="ti ti-pencil"></i> Editar</button>` : ''}
      </div>
    </div>`
  }

  function openEdit(id) {
    const t = allTransportes.find(x => x.id === id)
    if (!t) return
    editingId = id
    el.querySelector('#modal-transp-title').textContent = 'Editar — ' + t.nombre
    el.querySelector('#t-nombre').value = t.nombre || ''
    el.querySelector('#t-direccion').value = t.direccion || ''
    el.querySelector('#t-telefono').value = t.telefono || ''
    el.querySelector('#t-contacto').value = t.contacto || ''
    el.querySelector('#t-web').value = t.web || ''
    el.querySelector('#t-obs').value = t.observaciones || ''
    el.querySelector('#t-retira').checked = t.retira_deposito || false
    modal.classList.add('open')
  }

  if (canEdit) {
    el.querySelector('#btn-new-transp').onclick = () => {
      editingId = null
      el.querySelector('#modal-transp-title').textContent = 'Nuevo transporte'
      ;['t-nombre','t-direccion','t-telefono','t-contacto','t-web','t-obs'].forEach(id => { el.querySelector('#' + id).value = '' })
      el.querySelector('#t-retira').checked = false
      modal.classList.add('open')
    }
  }

  el.querySelector('#save-transp').onclick = async () => {
    const nombre = el.querySelector('#t-nombre').value.trim()
    if (!nombre) { alert('El nombre es obligatorio'); return }
    const retira = el.querySelector('#t-retira').checked
    const payload = {
      nombre,
      direccion: el.querySelector('#t-direccion').value.trim() || null,
      telefono: el.querySelector('#t-telefono').value.trim() || null,
      contacto: el.querySelector('#t-contacto').value.trim() || null,
      web: el.querySelector('#t-web').value.trim().replace(/^https?:\/\//,'') || null,
      observaciones: el.querySelector('#t-obs').value.trim() || null,
      retira_deposito: retira,
      activo: true
    }
    if (editingId) {
      await supabase.from('transportes').update(payload).eq('id', editingId)
    } else {
      await supabase.from('transportes').insert(payload)
    }
    editingId = null
    modal.classList.remove('open')
    await load()
  }

  // --- Exportar clientes PDF ---
  function exportClientesPDF(transporte, clientes) {
    const fecha = new Date().toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' })
    const filas = clientes.map((c, i) => `
      <tr>
        <td style="padding:7px 10px;border-bottom:1px solid #eee;color:#666;font-size:11px;width:30px">${i + 1}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #eee;font-size:12px">${c.nombre}</td>
      </tr>`).join('')

    const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <style>
    @page { size: A4 portrait; margin: 20mm 15mm; }
    body { font-family: Arial, sans-serif; color: #222; margin: 0; padding: 0; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 24px; border-bottom: 2px solid #d4a830; padding-bottom: 12px; }
    .title { font-size: 18px; font-weight: 700; color: #111; }
    .sub { font-size: 12px; color: #666; margin-top: 4px; }
    .meta { font-size: 11px; color: #999; text-align: right; }
    table { width: 100%; border-collapse: collapse; }
    th { background: #f5f5f5; padding: 8px 10px; text-align: left; font-size: 11px; color: #666; border-bottom: 2px solid #ddd; }
    tr:last-child td { border-bottom: none; }
    .footer { margin-top: 24px; font-size: 10px; color: #bbb; text-align: center; border-top: 1px solid #eee; padding-top: 10px; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div class="title">P&amp;B Logística</div>
      <div class="sub">Clientes asignados — ${transporte.nombre}</div>
      ${transporte.direccion ? `<div class="sub" style="color:#999">${transporte.direccion}</div>` : ''}
    </div>
    <div class="meta">
      Generado: ${fecha}<br>
      ${clientes.length} cliente${clientes.length !== 1 ? 's' : ''}
    </div>
  </div>
  <table>
    <thead><tr><th>#</th><th>Cliente</th></tr></thead>
    <tbody>${filas}</tbody>
  </table>
  <div class="footer">P&amp;B Logística · ${fecha}</div>
</body>
</html>`

    const iframe = document.createElement('iframe')
    iframe.style.cssText = 'position:fixed;top:-9999px;left:-9999px;width:0;height:0;border:none'
    document.body.appendChild(iframe)
    iframe.contentDocument.open()
    iframe.contentDocument.write(html)
    iframe.contentDocument.close()
    iframe.contentWindow.focus()
    setTimeout(() => {
      iframe.contentWindow.print()
      setTimeout(() => document.body.removeChild(iframe), 2000)
    }, 400)
  }

  // --- Modal detalle transporte ---
  const modalDetalle = el.querySelector('#modal-detalle-transp')
  el.querySelector('#close-detalle-transp').onclick = () => modalDetalle.classList.remove('open')
  el.querySelector('#close-detalle-transp2').onclick = () => modalDetalle.classList.remove('open')
  modalDetalle.onclick = (e) => { if (e.target === modalDetalle) modalDetalle.classList.remove('open') }

  const tabBtnClientes = el.querySelector('#tab-btn-clientes')
  const tabBtnMovimientos = el.querySelector('#tab-btn-movimientos')
  const tabClientes = el.querySelector('#detalle-tab-clientes')
  const tabMovimientos = el.querySelector('#detalle-tab-movimientos')

  function switchTab(tab) {
    if (tab === 'clientes') {
      tabBtnClientes.style.borderBottomColor = '#d4a830'; tabBtnClientes.style.color = '#d4a830'
      tabBtnMovimientos.style.borderBottomColor = 'transparent'; tabBtnMovimientos.style.color = '#555'
      tabClientes.style.display = ''; tabMovimientos.style.display = 'none'
    } else {
      tabBtnMovimientos.style.borderBottomColor = '#d4a830'; tabBtnMovimientos.style.color = '#d4a830'
      tabBtnClientes.style.borderBottomColor = 'transparent'; tabBtnClientes.style.color = '#555'
      tabMovimientos.style.display = ''; tabClientes.style.display = 'none'
    }
  }
  tabBtnClientes.onclick = () => switchTab('clientes')
  tabBtnMovimientos.onclick = () => switchTab('movimientos')

  let _detalleTransporte = null

  function renderMovimientos(movs) {
    const contenido = el.querySelector('#detalle-movimientos-contenido')
    if (!movs || movs.length === 0) {
      contenido.innerHTML = '<div style="padding:32px 0;text-align:center;color:#444;font-size:12px">Sin movimientos en el período seleccionado</div>'
      return
    }
    const entregados = movs.filter(m => m.estado === 'entregado')
    const otros = movs.filter(m => m.estado !== 'entregado')
    const resumen = `<div style="display:flex;gap:12px;margin-bottom:12px;padding:10px;background:#0d0d0d;border-radius:2px;border:1px solid #1a1a1a">
      <div style="text-align:center;flex:1"><div style="font-size:18px;color:#d4a830;font-weight:700">${movs.length}</div><div style="font-size:10px;color:#444;margin-top:2px">Total</div></div>
      <div style="text-align:center;flex:1"><div style="font-size:18px;color:#4dd4a8;font-weight:700">${entregados.length}</div><div style="font-size:10px;color:#444;margin-top:2px">Entregados</div></div>
      <div style="text-align:center;flex:1"><div style="font-size:18px;color:#888;font-weight:700">${otros.length}</div><div style="font-size:10px;color:#444;margin-top:2px">Otros</div></div>
    </div>`
    contenido.innerHTML = resumen + movs.map(m => {
      const fecha = m.recorridos?.fecha ? new Date(m.recorridos.fecha + 'T12:00:00').toLocaleDateString('es-AR', { day:'2-digit', month:'2-digit', year:'2-digit' }) : '—'
      const estadoColor = m.estado === 'entregado' ? '#4dd4a8' : m.estado === 'pendiente' ? '#888' : '#d4a830'
      const estadoLabel = m.estado === 'entregado' ? 'Entregado' : m.estado === 'pendiente' ? 'Pendiente' : m.estado || '—'
      return `<div style="display:flex;align-items:center;gap:10px;padding:8px 10px;border-bottom:1px solid #111;font-size:12px">
        <div style="flex-shrink:0;width:48px;color:#555;font-size:10px">${fecha}</div>
        <div style="flex:1;min-width:0">
          <div style="color:#bbb;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${m.cliente_nombre || '—'}</div>
          <div style="color:#444;font-size:11px">NP ${m.nota_pedido || '—'}</div>
        </div>
        ${m.hora_entrega ? `<div style="color:#555;font-size:11px;flex-shrink:0">${m.hora_entrega.substring(0,5)}</div>` : ''}
        <div style="flex-shrink:0"><span style="font-size:10px;color:${estadoColor};background:${estadoColor}22;padding:2px 6px;border-radius:2px">${estadoLabel}</span></div>
      </div>`
    }).join('')
  }

  async function cargarMovimientos(transporteNombre, fechaDesde, fechaHasta) {
    const contenido = el.querySelector('#detalle-movimientos-contenido')
    contenido.innerHTML = '<div class="loading">Cargando...</div>'
    let query = supabase
      .from('recorrido_pedidos')
      .select('id, nota_pedido, cliente_nombre, estado, hora_entrega, codigo_interno, recorrido_id, recorridos!inner(fecha)')
      .ilike('transporte_nombre', transporteNombre)
      .order('recorrido_id', { ascending: false })
      .limit(500)
    if (fechaDesde) query = query.gte('recorridos.fecha', fechaDesde)
    if (fechaHasta) query = query.lte('recorridos.fecha', fechaHasta)
    const { data: movs, error } = await query
    renderMovimientos(movs)
  }

  // Filtros de fecha
  const filtroRapido = el.querySelector('#mov-filtro-rapido')
  const customRango = el.querySelector('#mov-custom-rango')
  const fechaDesdeInput = el.querySelector('#mov-fecha-desde')
  const fechaHastaInput = el.querySelector('#mov-fecha-hasta')

  filtroRapido.onchange = async () => {
    const val = filtroRapido.value
    if (val === 'custom') {
      customRango.style.display = 'flex'
      return
    }
    customRango.style.display = 'none'
    if (!_detalleTransporte) return
    const hasta = new Date().toISOString().slice(0, 10)
    let desde = null
    if (val !== '0') {
      const d = new Date(); d.setDate(d.getDate() - parseInt(val))
      desde = d.toISOString().slice(0, 10)
    }
    await cargarMovimientos(_detalleTransporte.nombre, desde, hasta)
  }

  el.querySelector('#mov-btn-aplicar').onclick = async () => {
    if (!_detalleTransporte) return
    const desde = fechaDesdeInput.value || null
    const hasta = fechaHastaInput.value || null
    await cargarMovimientos(_detalleTransporte.nombre, desde, hasta)
  }

  async function openDetalle(id) {
    const t = allTransportes.find(x => x.id === id)
    if (!t) return
    _detalleTransporte = t
    el.querySelector('#detalle-transp-title').textContent = t.nombre
    switchTab('clientes')
    tabClientes.innerHTML = '<div class="loading">Cargando...</div>'
    el.querySelector('#detalle-movimientos-contenido').innerHTML = '<div class="loading">Cargando...</div>'
    // Resetear filtro al abrir
    filtroRapido.value = '30'
    customRango.style.display = 'none'
    modalDetalle.classList.add('open')

    // Cargar clientes asignados a este transporte
    const { data: clientes } = await supabase
      .from('clientes')
      .select('id, nombre, transporte_tipo')
      .eq('transporte_id', id)
      .order('nombre')

    if (!clientes || clientes.length === 0) {
      tabClientes.innerHTML = '<div style="padding:32px 0;text-align:center;color:#444;font-size:12px">Sin clientes asignados a este transporte</div>'
    } else {
      tabClientes.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
          <span style="font-size:11px;color:#444">${clientes.length} cliente${clientes.length !== 1 ? 's' : ''} asignado${clientes.length !== 1 ? 's' : ''}</span>
          <button id="btn-export-clientes-pdf" style="background:#1a1a1a;border:1px solid #2a2a2a;color:#888;padding:5px 10px;border-radius:2px;font-size:11px;cursor:pointer;display:flex;align-items:center;gap:5px">
            <i class="ti ti-file-type-pdf" style="font-size:12px;color:#d4a830"></i> Exportar PDF
          </button>
        </div>
        <div id="clientes-list-items">
          ${clientes.map((c, i) => `
            <div style="display:flex;align-items:center;gap:10px;padding:8px 10px;border-bottom:1px solid #111;font-size:13px">
              <span style="color:#333;font-size:10px;width:20px;text-align:right;flex-shrink:0">${i + 1}</span>
              <i class="ti ti-building-store" style="color:#333;font-size:14px;flex-shrink:0"></i>
              <span style="color:#bbb;flex:1">${c.nombre}</span>
            </div>`).join('')}
        </div>
      `
      el.querySelector('#btn-export-clientes-pdf').onclick = () => exportClientesPDF(t, clientes)
    }

    // Cargar movimientos últimos 30 días por defecto
    const hasta = new Date().toISOString().slice(0, 10)
    const desde = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
    await cargarMovimientos(t.nombre, desde, hasta)
  }

  el.querySelector('#transp-search').oninput = filter
  el.querySelector('#transp-filter').onchange = filter

  function filter() {
    const q = el.querySelector('#transp-search').value.toLowerCase()
    const f = el.querySelector('#transp-filter').value
    renderList(allTransportes.filter(t => {
      const matchQ = t.nombre.toLowerCase().includes(q) || (t.direccion || '').toLowerCase().includes(q)
      const matchF = f === '' ? true :
        f === 'retira' ? t.retira_deposito :
        f === 'reparto' ? (!t.retira_deposito && !!t.direccion) :
        (!t.direccion && !t.retira_deposito)
      return matchQ && matchF
    }))
  }

  await load()
}