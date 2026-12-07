const ORS_KEY = 'eyJvcmciOiI1YjNjZTM1OTc4NTExMTAwMDFjZjYyNDgiLCJpZCI6IjIwOTM5ZWM0NzVhYzRmZjA5ZjQ1NWVlODk3OWIyMTk0IiwiaCI6Im11cm11cjY0In0='
const DEPOSITO = { lat: -31.4493549, lng: -64.1171403, nombre: 'Depósito P&B' }
const SUPABASE_URL = 'https://edkwmethipkowetivbbu.supabase.co'
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVka3dtZXRoaXBrb3dldGl2YmJ1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDcxNDA0MTMsImV4cCI6MjA2MjcxNjQxM30.oVLBlEjPQDMGoJkBuq6VCB6sMvHzEk1j3C2LJ_9b9I8'

async function geocodeAddress(address) {
  try {
    const url = `https://api.openrouteservice.org/geocode/search?api_key=${ORS_KEY}&text=${encodeURIComponent(address + ', Córdoba, Argentina')}&size=1`
    const res = await fetch(url)
    const data = await res.json()
    if (data.features && data.features.length > 0) {
      const [lng, lat] = data.features[0].geometry.coordinates
      return { lat, lng }
    }
  } catch (e) { console.error('Geocode error:', e) }
  return null
}

async function optimizeRoute(pedidos) {
  try {
    const jobs = pedidos.map((p, i) => ({ id: i + 1, location: [p.coords.lng, p.coords.lat], description: p.cliente }))
    const body = { jobs, vehicles: [{ id: 1, start: [DEPOSITO.lng, DEPOSITO.lat], end: [DEPOSITO.lng, DEPOSITO.lat] }] }
    const res = await fetch('https://api.openrouteservice.org/optimization', {
      method: 'POST',
      headers: { 'Authorization': ORS_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    const data = await res.json()
    if (data.routes && data.routes[0]) {
      const steps = data.routes[0].steps.filter(s => s.type === 'job')
      return steps.map(s => pedidos[s.job - 1])
    }
  } catch (e) { console.error('ORS optimize error:', e) }
  return pedidos
}

function generarLinkMaps(pedidos) {
  const origen = `${DEPOSITO.lat},${DEPOSITO.lng}`
  const paradas = pedidos.map(p => encodeURIComponent(p.dir)).join('/')
  return `https://www.google.com/maps/dir/${origen}/${paradas}`
}

let leafletLoaded = false
let mapInstance = null
let mapMarkers = []
let mapInterval = null
let recListInterval = null

async function loadLeaflet() {
  if (leafletLoaded) return
  await new Promise((resolve, reject) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'
    document.head.appendChild(link)
    const script = document.createElement('script')
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js'
    script.onload = () => { leafletLoaded = true; resolve() }
    script.onerror = reject
    document.head.appendChild(script)
  })
}

async function subirFotoRemito(supabase, file, codigoOref) {
  const ext = file.name.split('.').pop() || 'jpg'
  const nombreArchivo = `${codigoOref}_${Date.now()}.${ext}`
  const { error } = await supabase.storage.from('Remitos').upload(nombreArchivo, file)
  if (error) return null
  const { data } = supabase.storage.from('Remitos').getPublicUrl(nombreArchivo)
  return data?.publicUrl || null
}

export async function renderRecorridos(el, { supabase, currentUser, isObserver }) {
  const canEdit = ['jefe','logistica'].includes(currentUser.rol)
  const isJefe = currentUser.rol === 'jefe'
  const isOperario = currentUser.rol === 'operario'

  if (mapInterval) { clearInterval(mapInterval); mapInterval = null }
  if (recListInterval) { clearInterval(recListInterval); recListInterval = null }

  el.innerHTML = `
    <div class="page-header">
      <div class="page-title-group"><span class="page-title">Recorridos</span><span class="page-subtitle" id="rec-sub"></span></div>
      ${canEdit ? '<button class="btn-add" id="btn-new-rec"><i class="ti ti-plus"></i> Nuevo recorrido</button>' : ''}
    </div>
    <div class="tabs">
      <button class="tab-btn active" data-tab="lista">Recorridos del día</button>
      <button class="tab-btn" data-tab="historial">Historial</button>
      <button class="tab-btn" data-tab="mapa">GPS en tiempo real</button>
    </div>
    <div class="tab-content active" id="tab-lista">
      <div id="rec-list"><div class="loading">Cargando...</div></div>
    </div>
    <div class="tab-content" id="tab-historial">
      <div style="display:flex;gap:10px;margin-bottom:16px;flex-wrap:wrap;align-items:center">
        <input type="date" class="date-picker-input" id="hist-desde">
        <input type="date" class="date-picker-input" id="hist-hasta">
        <select class="filter-select" id="hist-operario"><option value="">Todos los operarios</option></select>
        <button class="btn-sm primary" id="hist-filtrar"><i class="ti ti-search"></i> Filtrar</button>
        <button class="btn-sm" id="hist-limpiar"><i class="ti ti-x"></i> Limpiar</button>
      </div>
      <div id="hist-list"><div class="loading">Cargando...</div></div>
    </div>
    <div class="tab-content" id="tab-mapa">
      <div id="map-container" style="height:420px;border-radius:2px;overflow:hidden;border:1px solid #1e1e1e;"></div>
      <div id="map-legend" style="margin-top:12px;display:flex;flex-direction:column;gap:8px;"></div>
      <div style="font-size:11px;color:#444;margin-top:8px;text-align:center">GPS se actualiza cada 30s · El operario debe tener la app abierta</div>
    </div>

    <div class="modal-overlay" id="modal-new-rec">
      <div class="modal"><div class="modal-top-bar" style="background:#5aadee"></div>
        <div class="modal-header"><span class="modal-title">Nuevo recorrido</span><button class="modal-close" id="close-new-rec"><i class="ti ti-x"></i></button></div>
        <div class="modal-body">
          <div style="background:#0d1a0d;border:1px solid #1a3a1a;padding:12px 16px;border-radius:2px;font-size:12px;color:#3a6a3a;margin-bottom:16px;display:flex;gap:10px;">
            <i class="ti ti-info-circle" style="color:#52c452;flex-shrink:0"></i>
            <span>Solo pedidos <strong>habilitados</strong> con dirección cargada. La ruta se optimiza automáticamente.</span>
          </div>
          <div class="form-row"><label class="form-label">Seleccionar pedidos</label>
            <div id="pedidos-disponibles" style="max-height:240px;overflow-y:auto;display:flex;flex-direction:column;gap:6px;"></div>
          </div>
          <div class="form-row"><label class="form-label">Asignar operario <span class="req">*</span></label>
            <select class="form-select" id="rec-operario"></select>
          </div>
          <div id="ruta-preview" style="display:none;margin-top:16px;">
            <div style="font-size:10px;letter-spacing:3px;color:#5aadee;text-transform:uppercase;margin-bottom:10px;"><i class="ti ti-route"></i> Ruta optimizada</div>
            <div id="ruta-steps"></div>
            <div id="maps-link-wrap" style="margin-top:12px;display:none;">
              <a id="maps-link" href="#" target="_blank" style="display:flex;align-items:center;gap:8px;padding:10px 14px;background:#0d1f0d;border:1px solid #1a3a1a;border-radius:2px;color:#52c452;font-size:12px;text-decoration:none;">
                <i class="ti ti-map-2" style="font-size:16px"></i>
                <span>Abrir recorrido en Google Maps</span>
                <i class="ti ti-external-link" style="font-size:12px;margin-left:auto;color:#2a5a2a"></i>
              </a>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-cancel" id="cancel-new-rec">Cancelar</button>
          <button class="btn-confirm" id="optimizar-btn"><i class="ti ti-route"></i> Optimizar y crear</button>
        </div>
      </div>
    </div>

    <div class="modal-overlay" id="modal-salida-rec">
      <div class="modal"><div class="modal-top-bar orange"></div>
        <div class="modal-header">
          <span class="modal-title" id="salida-rec-title">Confirmar salida</span>
          <button class="modal-close" id="close-salida-rec"><i class="ti ti-x"></i></button>
        </div>
        <div class="modal-body">
          <div style="background:#0d1a0d;border:1px solid #1a3a1a;padding:12px 16px;border-radius:2px;font-size:12px;color:#3a6a3a;margin-bottom:20px;display:flex;gap:10px;">
            <i class="ti ti-info-circle" style="color:#52c452;flex-shrink:0"></i>
            <span>Al confirmar la salida los pedidos pasan a <strong>En reparto</strong>.</span>
          </div>
          <div class="form-row">
            <label class="form-label">Vehículo <span class="req">*</span></label>
            <select class="form-select" id="salida-rec-vehiculo">
              <option value="">— seleccionar —</option>
              <option>Berlingo blanca</option>
              <option>Kangoo blanca</option>
              <option>Sprinter verde</option>
              <option>Saveiro</option>
              <option value="vehiculo-personal">🚗 Vehículo personal</option>
            </select>
          </div>
          <div class="form-row" id="salida-rec-km-wrap">
            <label class="form-label">Km de salida <span class="req">*</span></label>
            <input class="form-input" id="salida-rec-km" type="number" placeholder="Ej: 45820">
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-cancel" id="cancel-salida-rec">Cancelar</button>
          <button class="btn-confirm" id="save-salida-rec"><i class="ti ti-truck-delivery"></i> Confirmar salida</button>
        </div>
      </div>
    </div>

    <div class="modal-overlay" id="modal-regreso-rec">
      <div class="modal"><div class="modal-top-bar green"></div>
        <div class="modal-header">
          <span class="modal-title">Confirmar regreso</span>
          <button class="modal-close" id="close-regreso-rec"><i class="ti ti-x"></i></button>
        </div>
        <div class="modal-body">
          <div id="regreso-rec-resumen" style="background:#111;border:1px solid #1e1e1e;padding:14px 16px;border-radius:2px;margin-bottom:20px;font-size:13px;color:#666;line-height:1.8;"></div>
          <div id="regreso-rec-faltan-fotos" style="display:none;background:#1f0d0d;border:1px solid #3a1a1a;padding:12px 16px;border-radius:2px;font-size:12px;color:#e05555;margin-bottom:16px;"></div>
          <div class="form-row" id="regreso-rec-km-wrap">
            <label class="form-label">Km de regreso <span class="req">*</span></label>
            <input class="form-input" id="regreso-rec-km" type="number" placeholder="Ej: 45951">
          </div>
          <div id="regreso-rec-km-diff" style="font-size:12px;margin-top:8px;"></div>
        </div>
        <div class="modal-footer">
          <button class="btn-cancel" id="cancel-regreso-rec">Cancelar</button>
          <button class="btn-confirm" id="save-regreso-rec"><i class="ti ti-home"></i> Confirmar regreso</button>
        </div>
      </div>
    </div>

    <div class="modal-overlay" id="modal-no-entregado-rec">
      <div class="modal"><div class="modal-top-bar" style="background:#e05555"></div>
        <div class="modal-header">
          <span class="modal-title">No se pudo entregar</span>
          <button class="modal-close" id="close-no-entregado-rec"><i class="ti ti-x"></i></button>
        </div>
        <div class="modal-body">
          <div style="background:#1f0d0d;border:1px solid #3a1a1a;padding:12px 16px;border-radius:2px;font-size:12px;color:#8a3a3a;margin-bottom:20px;">
            El pedido volverá a estado <strong>habilitado</strong> y quedará disponible para un nuevo recorrido.
          </div>
          <div class="form-row">
            <label class="form-label">Motivo <span class="req">*</span></label>
            <select class="form-select" id="no-entregado-rec-motivo">
              <option value="">— seleccionar —</option>
              <option value="Cliente ausente">Cliente ausente</option>
              <option value="Local cerrado">Local cerrado</option>
              <option value="Rechazó el pedido">Rechazó el pedido</option>
              <option value="Dirección incorrecta">Dirección incorrecta</option>
              <option value="Otro">Otro</option>
            </select>
          </div>
          <div class="form-row">
            <label class="form-label">Observaciones</label>
            <textarea class="form-textarea" id="no-entregado-rec-obs" placeholder="Detalle adicional..." style="min-height:60px;resize:none"></textarea>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-cancel" id="cancel-no-entregado-rec">Cancelar</button>
          <button class="btn-confirm" style="background:#e05555" id="save-no-entregado-rec"><i class="ti ti-arrow-back"></i> Registrar y devolver</button>
        </div>
      </div>
    </div>

    <div class="modal-overlay" id="modal-ficha-cliente">
      <div class="modal"><div class="modal-top-bar" style="background:#a78bfa"></div>
        <div class="modal-header">
          <span class="modal-title" id="ficha-cliente-title">Ficha del cliente</span>
          <button class="modal-close" id="close-ficha-cliente"><i class="ti ti-x"></i></button>
        </div>
        <div class="modal-body" id="ficha-cliente-body"></div>
        <div class="modal-footer">
          <button class="btn-cancel" id="cancel-ficha-cliente">Cerrar</button>
        </div>
      </div>
    </div>

    <div class="modal-overlay" id="modal-fotos-remito">
      <div class="modal"><div class="modal-top-bar" style="background:#5aadee"></div>
        <div class="modal-header">
          <span class="modal-title" id="fotos-remito-title">Fotos del remito</span>
          <button class="modal-close" id="close-fotos-remito"><i class="ti ti-x"></i></button>
        </div>
        <div class="modal-body">
          <input type="file" accept="image/*" capture="environment" id="fotos-remito-input" style="display:none">
          <button class="btn-confirm" style="width:100%;margin-bottom:14px" id="fotos-remito-tomar"><i class="ti ti-camera"></i> Tomar / subir foto</button>
          <div id="fotos-remito-lista" style="display:flex;flex-direction:column;gap:8px;"></div>
        </div>
        <div class="modal-footer">
          <button class="btn-confirm" id="cerrar-fotos-remito">Listo</button>
        </div>
      </div>
    </div>

    <div class="modal-overlay" id="modal-cerrar-huerfano">
      <div class="modal"><div class="modal-top-bar" style="background:#e05555"></div>
        <div class="modal-header">
          <span class="modal-title" id="cerrar-huerfano-title">Cerrar recorrido</span>
          <button class="modal-close" id="close-cerrar-huerfano"><i class="ti ti-x"></i></button>
        </div>
        <div class="modal-body">
          <div style="background:#1f0d0d;border:1px solid #3a1a1a;padding:12px 16px;border-radius:2px;font-size:12px;color:#8a3a3a;margin-bottom:20px;">
            Este recorrido nunca confirmó la salida. Completá los datos para cerrarlo correctamente.
          </div>
          <div class="form-row">
            <label class="form-label">Vehículo <span class="req">*</span></label>
            <select class="form-select" id="huerfano-vehiculo">
              <option value="">— seleccionar —</option>
              <option>Berlingo blanca</option>
              <option>Kangoo blanca</option>
              <option>Sprinter verde</option>
              <option>Saveiro</option>
              <option value="vehiculo-personal">🚗 Vehículo personal</option>
            </select>
          </div>
          <div class="form-row" id="huerfano-km-sal-wrap">
            <label class="form-label">Km de salida</label>
            <input class="form-input" id="huerfano-km-sal" type="number" placeholder="Ej: 45820">
          </div>
          <div class="form-row">
            <label class="form-label">Hora de entrega <span class="req">*</span></label>
            <input class="form-input" id="huerfano-hora-entrega" type="time">
          </div>
          <div class="form-row" id="huerfano-km-reg-wrap">
            <label class="form-label">Km de regreso</label>
            <input class="form-input" id="huerfano-km-reg" type="number" placeholder="Ej: 45951">
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-cancel" id="cancel-cerrar-huerfano">Cancelar</button>
          <button class="btn-confirm" style="background:#e05555" id="save-cerrar-huerfano"><i class="ti ti-check"></i> Cerrar recorrido</button>
        </div>
      </div>
    </div>

    <div class="modal-overlay" id="modal-editar-rec">
      <div class="modal"><div class="modal-top-bar" style="background:#d4a830"></div>
        <div class="modal-header">
          <span class="modal-title" id="editar-rec-title">Editar recorrido</span>
          <button class="modal-close" id="close-editar-rec"><i class="ti ti-x"></i></button>
        </div>
        <div class="modal-body">
          <div class="form-row">
            <label class="form-label">Operario <span class="req">*</span></label>
            <select class="form-select" id="editar-rec-operario"></select>
          </div>
          <div class="form-row">
            <label class="form-label">Fecha <span class="req">*</span></label>
            <input class="form-input" id="editar-rec-fecha" type="date">
          </div>
          <div class="form-row">
            <label class="form-label">Vehículo</label>
            <select class="form-select" id="editar-rec-vehiculo">
              <option value="">— sin cambiar —</option>
              <option>Berlingo blanca</option>
              <option>Kangoo blanca</option>
              <option>Sprinter verde</option>
              <option>Saveiro</option>
              <option value="Vehículo personal">🚗 Vehículo personal</option>
            </select>
          </div>
          <div class="form-row" id="editar-rec-km-sal-wrap">
            <label class="form-label">Km de salida</label>
            <input class="form-input" id="editar-rec-km-sal" type="number" placeholder="Ej: 45820">
          </div>
          <div class="form-row" id="editar-rec-km-reg-wrap">
            <label class="form-label">Km de regreso</label>
            <input class="form-input" id="editar-rec-km-reg" type="number" placeholder="Ej: 45951">
          </div>
          <div class="form-row">
            <label class="form-label">Hora de salida</label>
            <input class="form-input" id="editar-rec-hora-sal" type="time">
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-cancel" id="cancel-editar-rec">Cancelar</button>
          <button class="btn-confirm" id="save-editar-rec"><i class="ti ti-check"></i> Guardar cambios</button>
        </div>
      </div>
    </div>

    <div class="modal-overlay" id="modal-hist-detalle">
      <div class="modal"><div class="modal-top-bar" style="background:#5aadee"></div>
        <div class="modal-header">
          <span class="modal-title" id="hist-detalle-title">Detalle recorrido</span>
          <button class="modal-close" id="close-hist-detalle"><i class="ti ti-x"></i></button>
        </div>
        <div class="modal-body" id="hist-detalle-body"></div>
        <div class="modal-footer">
          <button class="btn-cancel" id="cancel-hist-detalle">Cerrar</button>
        </div>
      </div>
    </div>

    <div class="modal-overlay" id="modal-cerrar-vencido">
      <div class="modal" style="max-width:600px"><div class="modal-top-bar" style="background:#e05555"></div>
        <div class="modal-header">
          <span class="modal-title" id="cerrar-vencido-title">Cerrar recorrido vencido</span>
          <button class="modal-close" id="close-cerrar-vencido"><i class="ti ti-x"></i></button>
        </div>
        <div class="modal-body">
          <div style="background:#1f0d0d;border:1px solid #3a1a1a;padding:12px 16px;border-radius:2px;font-size:12px;color:#8a3a3a;margin-bottom:20px;">
            Recorrido de un día anterior. Completá los datos y marcá el estado de cada pedido.
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:4px">
            <div class="form-row" style="margin-bottom:0">
              <label class="form-label">Vehículo <span class="req">*</span></label>
              <select class="form-select" id="cv-vehiculo">
                <option value="">— seleccionar —</option>
                <option>Berlingo blanca</option>
                <option>Kangoo blanca</option>
                <option>Sprinter verde</option>
                <option>Saveiro</option>
                <option value="vehiculo-personal">🚗 Vehículo personal</option>
              </select>
            </div>
            <div class="form-row" style="margin-bottom:0">
              <label class="form-label">Operario <span class="req">*</span></label>
              <select class="form-select" id="cv-operario"></select>
            </div>
            <div class="form-row" id="cv-km-sal-wrap" style="margin-bottom:0">
              <label class="form-label">Km salida</label>
              <input class="form-input" id="cv-km-sal" type="number" placeholder="Ej: 45820">
            </div>
            <div class="form-row" id="cv-km-reg-wrap" style="margin-bottom:0">
              <label class="form-label">Km regreso</label>
              <input class="form-input" id="cv-km-reg" type="number" placeholder="Ej: 45951">
            </div>
            <div class="form-row" style="margin-bottom:0">
              <label class="form-label">Hora salida</label>
              <input class="form-input" id="cv-hora-sal" type="time">
            </div>
            <div class="form-row" style="margin-bottom:0">
              <label class="form-label">Hora regreso</label>
              <input class="form-input" id="cv-hora-reg" type="time">
            </div>
          </div>
          <div style="font-size:10px;letter-spacing:2px;color:#555;text-transform:uppercase;margin:16px 0 10px;padding-top:12px;border-top:1px solid #1e1e1e">Estado de pedidos</div>
          <div id="cv-pedidos-list" style="display:flex;flex-direction:column;gap:6px;max-height:280px;overflow-y:auto;"></div>
        </div>
        <div class="modal-footer">
          <button class="btn-cancel" id="cancel-cerrar-vencido">Cancelar</button>
          <button class="btn-confirm" style="background:#e05555" id="save-cerrar-vencido"><i class="ti ti-check"></i> Cerrar recorrido</button>
        </div>
      </div>
    </div>

    <div class="modal-overlay" id="modal-editar-vencido">
      <div class="modal" style="max-width:640px"><div class="modal-top-bar" style="background:#d4a830"></div>
        <div class="modal-header">
          <span class="modal-title" id="editar-vencido-title">Editar recorrido vencido</span>
          <button class="modal-close" id="close-editar-vencido"><i class="ti ti-x"></i></button>
        </div>
        <div class="modal-body">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:4px">
            <div class="form-row" style="margin-bottom:0">
              <label class="form-label">Operario <span class="req">*</span></label>
              <select class="form-select" id="ev-operario"></select>
            </div>
            <div class="form-row" style="margin-bottom:0">
              <label class="form-label">Fecha <span class="req">*</span></label>
              <input class="form-input" id="ev-fecha" type="date">
            </div>
            <div class="form-row" style="margin-bottom:0">
              <label class="form-label">Vehículo</label>
              <select class="form-select" id="ev-vehiculo">
                <option value="">— sin cambiar —</option>
                <option>Berlingo blanca</option>
                <option>Kangoo blanca</option>
                <option>Sprinter verde</option>
                <option>Saveiro</option>
                <option value="Vehículo personal">🚗 Vehículo personal</option>
              </select>
            </div>
            <div class="form-row" style="margin-bottom:0">
              <label class="form-label">Estado</label>
              <select class="form-select" id="ev-estado">
                <option value="pendiente">Pendiente</option>
                <option value="en-ruta">En ruta</option>
                <option value="completado">Completado</option>
              </select>
            </div>
            <div class="form-row" id="ev-km-sal-wrap" style="margin-bottom:0">
              <label class="form-label">Km salida</label>
              <input class="form-input" id="ev-km-sal" type="number" placeholder="Ej: 45820">
            </div>
            <div class="form-row" id="ev-km-reg-wrap" style="margin-bottom:0">
              <label class="form-label">Km regreso</label>
              <input class="form-input" id="ev-km-reg" type="number" placeholder="Ej: 45951">
            </div>
            <div class="form-row" style="margin-bottom:0">
              <label class="form-label">Hora salida</label>
              <input class="form-input" id="ev-hora-sal" type="time">
            </div>
            <div class="form-row" style="margin-bottom:0">
              <label class="form-label">Hora regreso</label>
              <input class="form-input" id="ev-hora-reg" type="time">
            </div>
          </div>
          <div style="font-size:10px;letter-spacing:2px;color:#555;text-transform:uppercase;margin:16px 0 10px;padding-top:12px;border-top:1px solid #1e1e1e;display:flex;align-items:center;justify-content:space-between">
            <span>Pedidos del recorrido</span>
            <button class="btn-sm primary" id="ev-agregar-pedido-btn" style="font-size:10px"><i class="ti ti-plus"></i> Agregar pedido</button>
          </div>
          <div id="ev-pedidos-list" style="display:flex;flex-direction:column;gap:6px;max-height:220px;overflow-y:auto;margin-bottom:12px;"></div>
          <div id="ev-agregar-pedido-panel" style="display:none;background:#0d0d1a;border:1px solid #2a2a4a;border-radius:2px;padding:12px;">
            <div style="font-size:11px;color:#a78bfa;margin-bottom:8px"><i class="ti ti-search"></i> Buscar pedido habilitado</div>
            <input class="form-input" id="ev-buscar-pedido" type="text" placeholder="Código interno o nombre cliente..." style="margin-bottom:8px">
            <div id="ev-resultados-pedido" style="max-height:160px;overflow-y:auto;display:flex;flex-direction:column;gap:4px;"></div>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-cancel" id="cancel-editar-vencido">Cancelar</button>
          <button class="btn-confirm" id="save-editar-vencido"><i class="ti ti-check"></i> Guardar cambios</button>
        </div>
      </div>
    </div>`

  function hayModalAbierto() {
    return el.querySelectorAll('.modal-overlay.open').length > 0
  }

  // Modal historial detalle
  const modalHistDetalle = el.querySelector('#modal-hist-detalle')
  el.querySelector('#close-hist-detalle').onclick = () => modalHistDetalle.classList.remove('open')
  el.querySelector('#cancel-hist-detalle').onclick = () => modalHistDetalle.classList.remove('open')
  modalHistDetalle.onclick = (e) => { if (e.target === modalHistDetalle) modalHistDetalle.classList.remove('open') }

  // Modal cerrar huérfano
  const modalCerrarHuerfano = el.querySelector('#modal-cerrar-huerfano')
  let huerfanoActivoId = null
  el.querySelector('#close-cerrar-huerfano').onclick = () => modalCerrarHuerfano.classList.remove('open')
  el.querySelector('#cancel-cerrar-huerfano').onclick = () => modalCerrarHuerfano.classList.remove('open')
  modalCerrarHuerfano.onclick = (e) => { if (e.target === modalCerrarHuerfano) modalCerrarHuerfano.classList.remove('open') }
  el.querySelector('#huerfano-vehiculo').onchange = () => {
    const esPersonal = el.querySelector('#huerfano-vehiculo').value === 'vehiculo-personal'
    el.querySelector('#huerfano-km-sal-wrap').style.display = esPersonal ? 'none' : 'block'
    el.querySelector('#huerfano-km-reg-wrap').style.display = esPersonal ? 'none' : 'block'
  }
  el.querySelector('#save-cerrar-huerfano').onclick = async () => {
    const vehiculo = el.querySelector('#huerfano-vehiculo').value
    if (!vehiculo) { alert('Seleccioná un vehículo'); return }
    const horaEntrega = el.querySelector('#huerfano-hora-entrega').value
    if (!horaEntrega) { alert('Ingresá la hora de entrega'); return }
    const esPersonal = vehiculo === 'vehiculo-personal'
    const kmSal = esPersonal ? null : parseInt(el.querySelector('#huerfano-km-sal').value) || null
    const kmReg = esPersonal ? null : parseInt(el.querySelector('#huerfano-km-reg').value) || null
    const vehiculoLabel = esPersonal ? 'Vehículo personal' : vehiculo
    await supabase.from('recorrido_pedidos').update({ estado: 'entregado', hora_entrega: horaEntrega }).eq('recorrido_id', huerfanoActivoId)
    await supabase.from('recorridos').update({
      estado: 'completado', vehiculo: vehiculoLabel, km_salida: kmSal, km_regreso: kmReg, hora_salida: horaEntrega
    }).eq('id', huerfanoActivoId)
    modalCerrarHuerfano.classList.remove('open')
    await load()
  }

  // Modal editar recorrido
  const modalEditarRec = el.querySelector('#modal-editar-rec')
  let editarRecId = null
  el.querySelector('#close-editar-rec').onclick = () => modalEditarRec.classList.remove('open')
  el.querySelector('#cancel-editar-rec').onclick = () => modalEditarRec.classList.remove('open')
  modalEditarRec.onclick = (e) => { if (e.target === modalEditarRec) modalEditarRec.classList.remove('open') }
  el.querySelector('#editar-rec-vehiculo').onchange = () => {
    const esPersonal = el.querySelector('#editar-rec-vehiculo').value === 'Vehículo personal'
    el.querySelector('#editar-rec-km-sal-wrap').style.display = esPersonal ? 'none' : 'block'
    el.querySelector('#editar-rec-km-reg-wrap').style.display = esPersonal ? 'none' : 'block'
  }
  el.querySelector('#save-editar-rec').onclick = async () => {
    const operario = el.querySelector('#editar-rec-operario').value
    const fecha = el.querySelector('#editar-rec-fecha').value
    if (!operario || !fecha) { alert('Completá operario y fecha'); return }
    const vehiculo = el.querySelector('#editar-rec-vehiculo').value
    const esPersonal = vehiculo === 'Vehículo personal'
    const kmSal = esPersonal ? null : (parseInt(el.querySelector('#editar-rec-km-sal').value) || null)
    const kmReg = esPersonal ? null : (parseInt(el.querySelector('#editar-rec-km-reg').value) || null)
    const horaSal = el.querySelector('#editar-rec-hora-sal').value || null
    const update = { operario, fecha }
    if (vehiculo) update.vehiculo = vehiculo
    if (kmSal) update.km_salida = kmSal
    if (kmReg) update.km_regreso = kmReg
    if (horaSal) update.hora_salida = horaSal
    const { error } = await supabase.from('recorridos').update(update).eq('id', editarRecId)
    if (error) { alert('Error: ' + error.message); return }
    modalEditarRec.classList.remove('open')
    await load()
  }

  // Modal cerrar vencido
  const modalCerrarVencido = el.querySelector('#modal-cerrar-vencido')
  let cerrarVencidoId = null
  let cerrarVencidoPedidos = []
  el.querySelector('#close-cerrar-vencido').onclick = () => modalCerrarVencido.classList.remove('open')
  el.querySelector('#cancel-cerrar-vencido').onclick = () => modalCerrarVencido.classList.remove('open')
  modalCerrarVencido.onclick = (e) => { if (e.target === modalCerrarVencido) modalCerrarVencido.classList.remove('open') }
  el.querySelector('#cv-vehiculo').onchange = () => {
    const esPersonal = el.querySelector('#cv-vehiculo').value === 'vehiculo-personal'
    el.querySelector('#cv-km-sal-wrap').style.display = esPersonal ? 'none' : 'block'
    el.querySelector('#cv-km-reg-wrap').style.display = esPersonal ? 'none' : 'block'
  }

  function renderCvPedidos() {
    const list = el.querySelector('#cv-pedidos-list')
    list.innerHTML = cerrarVencidoPedidos.map((p, i) => {
      const est = p._estado || p.estado || 'pendiente'
      const entregado = est === 'entregado'
      return `<div style="display:flex;align-items:center;gap:10px;padding:10px 12px;background:${entregado ? '#0d1a0d' : '#1a0d0d'};border:1px solid ${entregado ? '#1a3a1a' : '#3a1a1a'};border-radius:2px;">
        <div style="flex:1">
          <div style="font-size:13px;color:#ccc;font-weight:500">${p.cliente_nombre}</div>
          <div style="font-size:11px;color:#555;margin-top:1px">${p.codigo_interno ? `<span style="font-family:'DM Mono',monospace;color:#5aadee">${p.codigo_interno}</span> · ` : ''}${p.nota_pedido}</div>
        </div>
        <div style="display:flex;gap:6px">
          <button class="btn-sm green cv-mark-ent" data-idx="${i}" style="${entregado ? 'opacity:1;border-color:#1a5a1a' : 'opacity:0.4'}"><i class="ti ti-check"></i> Entregado</button>
          <button class="btn-sm cv-mark-noent" data-idx="${i}" style="border-color:#3a1a1a;color:#e05555;${!entregado ? 'opacity:1' : 'opacity:0.4'}"><i class="ti ti-x"></i> No entregado</button>
        </div>
      </div>`
    }).join('')
    list.querySelectorAll('.cv-mark-ent').forEach(btn => {
      btn.onclick = () => { cerrarVencidoPedidos[parseInt(btn.dataset.idx)]._estado = 'entregado'; renderCvPedidos() }
    })
    list.querySelectorAll('.cv-mark-noent').forEach(btn => {
      btn.onclick = () => { cerrarVencidoPedidos[parseInt(btn.dataset.idx)]._estado = 'no-entregado'; renderCvPedidos() }
    })
  }

  el.querySelector('#save-cerrar-vencido').onclick = async () => {
    const vehiculo = el.querySelector('#cv-vehiculo').value
    if (!vehiculo) { alert('Seleccioná un vehículo'); return }
    const operario = el.querySelector('#cv-operario').value
    if (!operario) { alert('Seleccioná un operario'); return }
    const esPersonal = vehiculo === 'vehiculo-personal'
    const vehiculoLabel = esPersonal ? 'Vehículo personal' : vehiculo
    const kmSal = esPersonal ? null : (parseInt(el.querySelector('#cv-km-sal').value) || null)
    const kmReg = esPersonal ? null : (parseInt(el.querySelector('#cv-km-reg').value) || null)
    const horaSal = el.querySelector('#cv-hora-sal').value || null
    const horaReg = el.querySelector('#cv-hora-reg').value || null

    // Actualizar cada pedido individualmente
    for (const p of cerrarVencidoPedidos) {
      const est = p._estado || p.estado || 'pendiente'
      if (est === 'entregado') {
        const hora = horaReg || horaSal || new Date().toTimeString().slice(0,5)
        await supabase.from('recorrido_pedidos').update({ estado: 'entregado', hora_entrega: hora }).eq('id', p.id)
        // Actualizar pedido_tracking
        try {
          if (p.codigo_interno) {
            await supabase.from('pedido_tracking').update({ estado: 'entregado_transporte', hora_entrega: hora }).eq('codigo_interno', p.codigo_interno)
          }
        } catch (_) {}
      } else {
        // No entregado: revertir a habilitado en picking
        await supabase.from('recorrido_pedidos').update({ estado: 'pendiente', observaciones: null, hora_entrega: null }).eq('id', p.id)
        if (p.codigo_interno) {
          await supabase.from('picking').update({ estado: 'habilitado' }).eq('codigo_interno', p.codigo_interno)
          try { await supabase.from('pedido_tracking').update({ estado: 'habilitado' }).eq('codigo_interno', p.codigo_interno) } catch (_) {}
        }
      }
    }
    await supabase.from('recorridos').update({
      estado: 'completado', operario, vehiculo: vehiculoLabel,
      km_salida: kmSal, km_regreso: kmReg, hora_salida: horaSal, hora_regreso: horaReg
    }).eq('id', cerrarVencidoId)
    modalCerrarVencido.classList.remove('open')
    await load()
  }

  // Modal editar vencido
  const modalEditarVencido = el.querySelector('#modal-editar-vencido')
  let editarVencidoId = null
  let editarVencidoPedidos = []
  el.querySelector('#close-editar-vencido').onclick = () => modalEditarVencido.classList.remove('open')
  el.querySelector('#cancel-editar-vencido').onclick = () => modalEditarVencido.classList.remove('open')
  modalEditarVencido.onclick = (e) => { if (e.target === modalEditarVencido) modalEditarVencido.classList.remove('open') }
  el.querySelector('#ev-vehiculo').onchange = () => {
    const esPersonal = el.querySelector('#ev-vehiculo').value === 'Vehículo personal'
    el.querySelector('#ev-km-sal-wrap').style.display = esPersonal ? 'none' : 'block'
    el.querySelector('#ev-km-reg-wrap').style.display = esPersonal ? 'none' : 'block'
  }

  function renderEvPedidos() {
    const list = el.querySelector('#ev-pedidos-list')
    list.innerHTML = editarVencidoPedidos.map((p, i) => {
      const est = p.estado || 'pendiente'
      const estadoLabel = est === 'entregado' ? '<span style="color:#52c452;font-size:10px">✓ entregado</span>' : est === 'pendiente' ? '<span style="color:#888;font-size:10px">pendiente</span>' : `<span style="color:#e05555;font-size:10px">${est}</span>`
      return `<div style="display:flex;align-items:center;gap:10px;padding:8px 12px;background:#111;border:1px solid #1e1e1e;border-radius:2px;">
        <div style="flex:1">
          <div style="font-size:13px;color:#ccc;font-weight:500">${p.cliente_nombre} ${estadoLabel}</div>
          <div style="font-size:11px;color:#555;margin-top:1px">${p.codigo_interno ? `<span style="font-family:'DM Mono',monospace;color:#5aadee">${p.codigo_interno}</span> · ` : ''}${p.nota_pedido}</div>
        </div>
        ${est !== 'entregado' ? `<button class="btn-sm ev-quitar-pedido" data-idx="${i}" style="border-color:#3a1a1a;color:#e05555;font-size:10px"><i class="ti ti-trash"></i> Quitar</button>` : ''}
      </div>`
    }).join('')
    list.querySelectorAll('.ev-quitar-pedido').forEach(btn => {
      btn.onclick = async () => {
        const idx = parseInt(btn.dataset.idx)
        const p = editarVencidoPedidos[idx]
        if (!confirm(`¿Quitar a ${p.cliente_nombre} del recorrido? Volverá a "habilitado" en picking.`)) return
        // Revertir a habilitado
        await supabase.from('recorrido_pedidos').delete().eq('id', p.id)
        if (p.codigo_interno) {
          await supabase.from('picking').update({ estado: 'habilitado' }).eq('codigo_interno', p.codigo_interno)
          try { await supabase.from('pedido_tracking').update({ estado: 'habilitado' }).eq('codigo_interno', p.codigo_interno) } catch (_) {}
        }
        editarVencidoPedidos.splice(idx, 1)
        renderEvPedidos()
      }
    })
  }

  el.querySelector('#ev-agregar-pedido-btn').onclick = () => {
    const panel = el.querySelector('#ev-agregar-pedido-panel')
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none'
    if (panel.style.display === 'block') el.querySelector('#ev-buscar-pedido').focus()
  }

  el.querySelector('#ev-buscar-pedido').oninput = async () => {
    const q = el.querySelector('#ev-buscar-pedido').value.trim()
    const res = el.querySelector('#ev-resultados-pedido')
    if (q.length < 2) { res.innerHTML = ''; return }
    const { data } = await supabase.from('picking').select('id, nota_pedido, codigo_interno, cliente_nombre').eq('estado', 'habilitado')
      .or(`codigo_interno.ilike.%${q}%,cliente_nombre.ilike.%${q}%`).limit(20)
    res.innerHTML = (data || []).map(p => {
      const label = p.codigo_interno ? `${p.codigo_interno} — ${p.nota_pedido}` : p.nota_pedido
      return `<div data-pk-id="${p.id}" data-pk-nota="${p.nota_pedido}" data-pk-codigo="${p.codigo_interno || ''}" data-pk-cliente="${p.cliente_nombre}" style="padding:8px 12px;background:#111;border:1px solid #1e1e1e;border-radius:2px;cursor:pointer;font-size:12px;color:#ccc">
        <div>${label}</div><div style="font-size:11px;color:#555">${p.cliente_nombre}</div>
      </div>`
    }).join('')
    res.querySelectorAll('[data-pk-id]').forEach(item => {
      item.onclick = async () => {
        // Agregar pedido al recorrido
        const orden = editarVencidoPedidos.length + 1
        const { data: ins } = await supabase.from('recorrido_pedidos').insert({
          recorrido_id: editarVencidoId,
          nota_pedido: item.dataset.pkNota,
          codigo_interno: item.dataset.pkCodigo || null,
          cliente_nombre: item.dataset.pkCliente,
          estado: 'pendiente',
          orden
        }).select().single()
        if (ins) {
          // Marcar picking como en-reparto
          if (item.dataset.pkCodigo) await supabase.from('picking').update({ estado: 'en-reparto' }).eq('codigo_interno', item.dataset.pkCodigo)
          editarVencidoPedidos.push(ins)
          renderEvPedidos()
        }
        el.querySelector('#ev-agregar-pedido-panel').style.display = 'none'
        el.querySelector('#ev-buscar-pedido').value = ''
        el.querySelector('#ev-resultados-pedido').innerHTML = ''
      }
    })
  }

  el.querySelector('#save-editar-vencido').onclick = async () => {
    const operario = el.querySelector('#ev-operario').value
    const fecha = el.querySelector('#ev-fecha').value
    if (!operario || !fecha) { alert('Completá operario y fecha'); return }
    const vehiculo = el.querySelector('#ev-vehiculo').value
    const esPersonal = vehiculo === 'Vehículo personal'
    const kmSal = esPersonal ? null : (parseInt(el.querySelector('#ev-km-sal').value) || null)
    const kmReg = esPersonal ? null : (parseInt(el.querySelector('#ev-km-reg').value) || null)
    const horaSal = el.querySelector('#ev-hora-sal').value || null
    const horaReg = el.querySelector('#ev-hora-reg').value || null
    const estado = el.querySelector('#ev-estado').value
    const update = { operario, fecha, estado }
    if (vehiculo) update.vehiculo = vehiculo
    if (kmSal !== null) update.km_salida = kmSal
    if (kmReg !== null) update.km_regreso = kmReg
    if (horaSal) update.hora_salida = horaSal
    if (horaReg) update.hora_regreso = horaReg
    const { error } = await supabase.from('recorridos').update(update).eq('id', editarVencidoId)
    if (error) { alert('Error: ' + error.message); return }
    modalEditarVencido.classList.remove('open')
    await load()
  }

  el.querySelectorAll('.tab-btn').forEach(btn => {
    btn.onclick = () => {
      el.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'))
      el.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'))
      btn.classList.add('active')
      el.querySelector('#tab-' + btn.dataset.tab).classList.add('active')
      if (btn.dataset.tab === 'mapa') initMap()
      if (btn.dataset.tab === 'historial') loadHistorial()
    }
  })

  const { data: profiles } = await supabase.from('profiles').select('nombre').eq('activo', true).in('rol', ['jefe','logistica','operario'])
  el.querySelector('#hist-operario').innerHTML = '<option value="">Todos los operarios</option>' + (profiles || []).map(p => `<option>${p.nombre}</option>`).join('')

  const today = new Date().toISOString().split('T')[0]
  const mesAtras = new Date(); mesAtras.setMonth(mesAtras.getMonth() - 1)
  el.querySelector('#hist-desde').value = mesAtras.toISOString().split('T')[0]
  el.querySelector('#hist-hasta').value = today
  el.querySelector('#hist-filtrar').onclick = loadHistorial
  el.querySelector('#hist-limpiar').onclick = () => {
    el.querySelector('#hist-desde').value = mesAtras.toISOString().split('T')[0]
    el.querySelector('#hist-hasta').value = today
    el.querySelector('#hist-operario').value = ''
    loadHistorial()
  }

  async function loadHistorial() {
    const desde = el.querySelector('#hist-desde').value
    const hasta = el.querySelector('#hist-hasta').value
    const operario = el.querySelector('#hist-operario').value
    const histList = el.querySelector('#hist-list')
    histList.innerHTML = '<div class="loading">Cargando...</div>'
    let q = supabase.from('recorridos').select(`*, recorrido_pedidos(*)`).order('fecha', { ascending: false }).order('created_at', { ascending: false })
    if (desde) q = q.gte('fecha', desde)
    if (hasta) q = q.lte('fecha', hasta)
    if (operario) q = q.eq('operario', operario)
    const { data } = await q
    const lista = data || []
    if (lista.length === 0) { histList.innerHTML = '<div class="empty-state">Sin recorridos en el período</div>'; return }
    histList.innerHTML = `<table class="data-table">
      <thead><tr><th>Fecha</th><th>Código</th><th>Operario</th><th>Estado</th><th>Pedidos</th><th>Entregas</th><th>Km</th><th>Vehículo</th><th></th></tr></thead>
      <tbody>${lista.map(r => {
        const tot = r.recorrido_pedidos.length
        const ent = r.recorrido_pedidos.filter(p => p.estado === 'entregado').length
        const rej = r.recorrido_pedidos.filter(p => p.observaciones).length
        const km = r.km_salida && r.km_regreso ? r.km_regreso - r.km_salida : null
        const estBadge = r.estado === 'completado'
          ? '<span class="badge badge-completado" style="font-size:9px">Completado</span>'
          : r.estado === 'en-ruta'
          ? '<span class="badge badge-en-ruta" style="font-size:9px">En ruta</span>'
          : '<span class="badge badge-pendiente" style="font-size:9px">Pendiente</span>'
        return `<tr>
          <td style="font-family:'DM Mono',monospace;color:#888;font-size:11px">${r.fecha || '—'}</td>
          <td style="font-family:'DM Mono',monospace;color:#5aadee;font-size:11px;font-weight:600">${r.codigo}</td>
          <td style="color:#ccc">${r.operario}</td>
          <td>${estBadge}</td>
          <td style="font-family:'DM Mono',monospace">${tot}</td>
          <td style="color:${ent === tot && tot > 0 ? '#52c452' : rej > 0 ? '#e05555' : '#888'};font-family:'DM Mono',monospace">${ent}/${tot}${rej > 0 ? ` <span style="color:#e05555;font-size:10px">(${rej} rej.)</span>` : ''}</td>
          <td style="font-family:'DM Mono',monospace;color:#d4a830">${km ? km + ' km' : '—'}</td>
          <td style="color:#555;font-size:12px">${r.vehiculo || '—'}</td>
          <td><button class="btn-sm primary" data-hist-id="${r.id}"><i class="ti ti-eye"></i></button></td>
        </tr>`
      }).join('')}
      </tbody></table>`
    histList.querySelectorAll('[data-hist-id]').forEach(btn => {
      btn.onclick = () => {
        const r = lista.find(x => x.id === parseInt(btn.dataset.histId))
        if (!r) return
        mostrarHistDetalle(r)
      }
    })
  }

  function mostrarHistDetalle(r) {
    const ent = r.recorrido_pedidos.filter(p => p.estado === 'entregado').length
    const tot = r.recorrido_pedidos.length
    const rej = r.recorrido_pedidos.filter(p => p.observaciones).length
    const km = r.km_salida && r.km_regreso ? r.km_regreso - r.km_salida : null
    el.querySelector('#hist-detalle-title').textContent = r.codigo + ' — ' + r.fecha
    el.querySelector('#hist-detalle-body').innerHTML = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
        <div><div style="font-size:9px;letter-spacing:2px;color:#555;text-transform:uppercase;margin-bottom:4px">Operario</div><div style="color:#ccc;font-weight:500">${r.operario}</div></div>
        <div><div style="font-size:9px;letter-spacing:2px;color:#555;text-transform:uppercase;margin-bottom:4px">Vehículo</div><div style="color:#aaa">${r.vehiculo || '—'}</div></div>
        <div><div style="font-size:9px;letter-spacing:2px;color:#555;text-transform:uppercase;margin-bottom:4px">Salida</div><div style="font-family:'DM Mono',monospace;color:#888">${r.hora_salida || '—'}</div></div>
        <div><div style="font-size:9px;letter-spacing:2px;color:#555;text-transform:uppercase;margin-bottom:4px">Km recorridos</div><div style="font-family:'DM Mono',monospace;color:#d4a830;font-size:18px">${km ? km + ' km' : '—'}</div></div>
        <div><div style="font-size:9px;letter-spacing:2px;color:#555;text-transform:uppercase;margin-bottom:4px">Entregas</div><div style="font-family:'DM Mono',monospace;color:#52c452;font-size:18px">${ent}/${tot}</div></div>
        <div><div style="font-size:9px;letter-spacing:2px;color:#555;text-transform:uppercase;margin-bottom:4px">Rechazos</div><div style="font-family:'DM Mono',monospace;color:${rej > 0 ? '#e05555' : '#444'};font-size:18px">${rej}</div></div>
      </div>
      <div style="font-size:10px;letter-spacing:2px;color:#555;text-transform:uppercase;margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid #1e1e1e">Pedidos del recorrido</div>
      ${r.recorrido_pedidos.map(p => {
        const cantFotos = (p.foto_remito || '').split(',').filter(Boolean).length
        return `<div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid #141414;">
          <div style="width:24px;height:24px;border-radius:50%;background:${p.estado === 'entregado' ? '#0d1f0d' : '#1f0d0d'};border:1px solid ${p.estado === 'entregado' ? '#1a3a1a' : '#3a1a1a'};display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:600;color:${p.estado === 'entregado' ? '#52c452' : '#e05555'};flex-shrink:0">${p.orden}</div>
          <div style="flex:1">
            <div style="font-size:13px;color:#ccc;font-weight:500">${p.cliente_nombre}</div>
            <div style="font-size:11px;color:#555;margin-top:2px">
              ${p.codigo_interno ? `<span style="font-family:'DM Mono',monospace;color:#5aadee">${p.codigo_interno}</span> · ` : ''}
              ${p.nota_pedido}${p.hora_entrega ? ' · Entregado: ' + p.hora_entrega : ''}
            </div>
            ${p.observaciones ? `<div style="font-size:11px;color:#e05555;margin-top:2px">${p.observaciones}</div>` : ''}
          </div>
          ${cantFotos > 0 ? `<a href="${p.foto_remito.split(',')[0]}" target="_blank" style="font-size:11px;color:#4dd4d4;text-decoration:none"><i class="ti ti-camera"></i> ${cantFotos}</a>` : ''}
          <span style="font-size:10px;color:${p.estado === 'entregado' ? '#52c452' : '#e05555'}">${p.estado === 'entregado' ? '✓' : '✗'}</span>
        </div>`
      }).join('')}`
    modalHistDetalle.classList.add('open')
  }

  let selectedPedidos = []
  let activeRecorridoId = null
  let activePedidoId = null
  let currentRecorridos = []
  let pedidoFotosActivo = null

  const modal = el.querySelector('#modal-new-rec')
  el.querySelector('#close-new-rec').onclick = () => modal.classList.remove('open')
  el.querySelector('#cancel-new-rec').onclick = () => modal.classList.remove('open')
  modal.onclick = (e) => { if (e.target === modal) modal.classList.remove('open') }

  const modalSalida = el.querySelector('#modal-salida-rec')
  ;['close-salida-rec','cancel-salida-rec'].forEach(id => {
    el.querySelector('#' + id).onclick = () => modalSalida.classList.remove('open')
  })
  modalSalida.onclick = (e) => { if (e.target === modalSalida) modalSalida.classList.remove('open') }

  const modalRegreso = el.querySelector('#modal-regreso-rec')
  ;['close-regreso-rec','cancel-regreso-rec'].forEach(id => {
    el.querySelector('#' + id).onclick = () => modalRegreso.classList.remove('open')
  })
  modalRegreso.onclick = (e) => { if (e.target === modalRegreso) modalRegreso.classList.remove('open') }

  const modalNoEntregado = el.querySelector('#modal-no-entregado-rec')
  ;['close-no-entregado-rec','cancel-no-entregado-rec'].forEach(id => {
    el.querySelector('#' + id).onclick = () => modalNoEntregado.classList.remove('open')
  })
  modalNoEntregado.onclick = (e) => { if (e.target === modalNoEntregado) modalNoEntregado.classList.remove('open') }

  const modalFicha = el.querySelector('#modal-ficha-cliente')
  el.querySelector('#close-ficha-cliente').onclick = () => modalFicha.classList.remove('open')
  el.querySelector('#cancel-ficha-cliente').onclick = () => modalFicha.classList.remove('open')
  modalFicha.onclick = (e) => { if (e.target === modalFicha) modalFicha.classList.remove('open') }

  const modalFotos = el.querySelector('#modal-fotos-remito')
  el.querySelector('#close-fotos-remito').onclick = () => { modalFotos.classList.remove('open'); load() }
  el.querySelector('#cerrar-fotos-remito').onclick = () => { modalFotos.classList.remove('open'); load() }
  modalFotos.onclick = (e) => { if (e.target === modalFotos) { modalFotos.classList.remove('open'); load() } }

  el.querySelector('#salida-rec-vehiculo').onchange = () => {
    const esPersonal = el.querySelector('#salida-rec-vehiculo').value === 'vehiculo-personal'
    el.querySelector('#salida-rec-km-wrap').style.display = esPersonal ? 'none' : 'block'
  }

  el.querySelector('#regreso-rec-km').oninput = () => {
    const km = parseInt(el.querySelector('#regreso-rec-km').value)
    const r = currentRecorridos.find(x => x.id === activeRecorridoId)
    const preview = el.querySelector('#regreso-rec-km-diff')
    if (r && km && r.km_salida) {
      const diff = km - r.km_salida
      preview.innerHTML = diff > 0
        ? `<span style="color:#52c452">Km recorridos: ${diff} km</span>`
        : `<span style="color:#e05555">El km de regreso debe ser mayor al de salida</span>`
    }
  }

  el.querySelector('#save-salida-rec').onclick = async () => {
    const vehiculo = el.querySelector('#salida-rec-vehiculo').value
    if (!vehiculo) { alert('Seleccioná un vehículo'); return }
    const esPersonal = vehiculo === 'vehiculo-personal'
    const km = esPersonal ? null : parseInt(el.querySelector('#salida-rec-km').value)
    if (!esPersonal && !km) { alert('Ingresá el km de salida'); return }
    const hora = new Date().toTimeString().slice(0,5)
    const vehiculoLabel = esPersonal ? 'Vehículo personal' : vehiculo
    const { error } = await supabase.from('recorridos').update({
      estado: 'en-ruta', hora_salida: hora, vehiculo: vehiculoLabel, km_salida: km
    }).eq('id', activeRecorridoId)
    if (error) { alert('Error: ' + error.message); return }
    if (!esPersonal) await supabase.from('vehiculos').update({ en_uso: true }).eq('nombre', vehiculo)
    modalSalida.classList.remove('open')
    await load()
  }

  el.querySelector('#save-regreso-rec').onclick = async () => {
    const r = currentRecorridos.find(x => x.id === activeRecorridoId)
    const { data: pedidosFrescos, error: errorFotos } = await supabase.from('recorrido_pedidos').select('cliente_nombre, estado, foto_remito').eq('recorrido_id', activeRecorridoId)
    if (errorFotos || !pedidosFrescos) {
      alert('No se pudo verificar las fotos del remito (error de conexión). Intentá de nuevo antes de cerrar el recorrido.')
      return
    }
    const faltantes = pedidosFrescos.filter(p => p.estado === 'entregado' && !p.foto_remito)
    if (faltantes.length > 0) {
      const wrap = el.querySelector('#regreso-rec-faltan-fotos')
      wrap.style.display = 'block'
      wrap.innerHTML = `<i class="ti ti-camera-off" style="font-size:13px"></i> Faltan fotos del remito en: ${faltantes.map(p => p.cliente_nombre).join(', ')}. Cargalas antes de cerrar el recorrido.`
      return
    }
    const esPersonal = r?.vehiculo === 'Vehículo personal'
    const km = esPersonal ? null : parseInt(el.querySelector('#regreso-rec-km').value)
    if (!esPersonal && (!km || km <= r.km_salida)) { alert('Ingresá un km de regreso válido'); return }
    const { error } = await supabase.from('recorridos').update({ estado: 'completado', km_regreso: km }).eq('id', activeRecorridoId)
    if (error) { alert('Error: ' + error.message); return }
    if (!esPersonal && r.vehiculo) await supabase.from('vehiculos').update({ en_uso: false, km_actual: km }).eq('nombre', r.vehiculo)
    const rechazados = r.recorrido_pedidos.filter(p => p.estado === 'pendiente' && p.observaciones)
    for (const p of rechazados) {
      if (p.codigo_interno) {
        await supabase.from('picking').update({ estado: 'habilitado' }).eq('codigo_interno', p.codigo_interno)
      } else {
        await supabase.from('picking').update({ estado: 'habilitado' }).eq('nota_pedido', p.nota_pedido)
      }
    }
    modalRegreso.classList.remove('open')
    await load()
  }

  el.querySelector('#save-no-entregado-rec').onclick = async () => {
    const motivo = el.querySelector('#no-entregado-rec-motivo').value
    if (!motivo) { alert('Seleccioná un motivo'); return }
    const obs = el.querySelector('#no-entregado-rec-obs').value.trim()
    await supabase.from('recorrido_pedidos').update({
      estado: 'pendiente',
      observaciones: motivo + (obs ? ': ' + obs : '')
    }).eq('id', activePedidoId)
    modalNoEntregado.classList.remove('open')
    await load()
  }

  async function mostrarFichaCliente(clienteNombre, clienteId) {
    el.querySelector('#ficha-cliente-title').textContent = clienteNombre
    el.querySelector('#ficha-cliente-body').innerHTML = '<div class="loading">Cargando...</div>'
    modalFicha.classList.add('open')
    let cliente = null
    if (clienteId) {
      const { data } = await supabase.from('clientes').select('*').eq('id', clienteId).single()
      cliente = data
    } else {
      const { data } = await supabase.from('clientes').select('*').ilike('nombre', clienteNombre).limit(1).single()
      cliente = data
    }
    if (!cliente) {
      el.querySelector('#ficha-cliente-body').innerHTML = '<div class="empty-state">Sin datos del cliente</div>'
      return
    }
    el.querySelector('#ficha-cliente-body').innerHTML = `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
        <div style="grid-column:span 2"><div style="font-size:9px;letter-spacing:2px;color:#555;text-transform:uppercase;margin-bottom:4px">Cliente</div><div style="color:#ccc;font-weight:600;font-size:15px">${cliente.nombre}</div></div>
        ${cliente.direccion ? `<div style="grid-column:span 2"><div style="font-size:9px;letter-spacing:2px;color:#555;text-transform:uppercase;margin-bottom:4px">Dirección</div><div style="color:#aaa">${cliente.direccion}</div></div>` : ''}
        ${cliente.horario ? `<div><div style="font-size:9px;letter-spacing:2px;color:#555;text-transform:uppercase;margin-bottom:4px">Horario</div><div style="color:#52c452;font-size:13px">${cliente.horario}</div></div>` : ''}
        ${cliente.telefono ? `<div><div style="font-size:9px;letter-spacing:2px;color:#555;text-transform:uppercase;margin-bottom:4px">Teléfono</div><div style="color:#5aadee;font-size:13px">${cliente.telefono}</div></div>` : ''}
        ${cliente.cuit ? `<div><div style="font-size:9px;letter-spacing:2px;color:#555;text-transform:uppercase;margin-bottom:4px">CUIT</div><div style="font-family:'DM Mono',monospace;color:#888">${cliente.cuit}</div></div>` : ''}
        ${cliente.nro_manager ? `<div><div style="font-size:9px;letter-spacing:2px;color:#555;text-transform:uppercase;margin-bottom:4px">Nº Manager</div><div style="font-family:'DM Mono',monospace;color:#5aadee">${cliente.nro_manager}</div></div>` : ''}
      </div>
      ${cliente.aclaraciones ? `
        <div style="background:#1a1500;border:1px solid #2a2000;padding:14px 16px;border-radius:2px;">
          <div style="font-size:9px;letter-spacing:2px;color:#d4a830;text-transform:uppercase;margin-bottom:8px;font-weight:500"><i class="ti ti-alert-circle" style="font-size:11px"></i> Aclaraciones de entrega</div>
          <div style="font-size:13px;color:#d4a830;line-height:1.6">${cliente.aclaraciones}</div>
        </div>` : `
        <div style="font-size:12px;color:#444;text-align:center;padding:16px">Sin aclaraciones de entrega</div>`}`
  }

  async function abrirFotosRemito(pedidoId) {
    pedidoFotosActivo = pedidoId
    const { data: p } = await supabase.from('recorrido_pedidos').select('*').eq('id', pedidoId).single()
    el.querySelector('#fotos-remito-title').textContent = 'Fotos del remito — ' + (p?.cliente_nombre || '')
    renderListaFotos(p)
    modalFotos.classList.add('open')
  }

  function renderListaFotos(p) {
    const urls = (p?.foto_remito || '').split(',').filter(Boolean)
    const lista = el.querySelector('#fotos-remito-lista')
    if (urls.length === 0) {
      lista.innerHTML = '<div style="color:#444;font-size:12px;text-align:center;padding:10px">Sin fotos cargadas todavía</div>'
      return
    }
    lista.innerHTML = urls.map((url, i) => `
      <div style="display:flex;align-items:center;gap:10px;background:#111;border:1px solid #1e1e1e;padding:8px 10px;border-radius:2px;">
        <img src="${url}" style="width:48px;height:48px;object-fit:cover;border-radius:2px;border:1px solid #222;">
        <span style="flex:1;font-size:12px;color:#888">Foto ${i + 1}</span>
        <a href="${url}" download target="_blank" class="btn-sm primary"><i class="ti ti-download"></i></a>
      </div>`).join('')
  }

  el.querySelector('#fotos-remito-tomar').onclick = () => el.querySelector('#fotos-remito-input').click()
  el.querySelector('#fotos-remito-input').onchange = async (e) => {
    const file = e.target.files[0]
    if (!file || !pedidoFotosActivo) return
    const { data: p } = await supabase.from('recorrido_pedidos').select('*').eq('id', pedidoFotosActivo).single()
    const codigoRef = p?.codigo_interno || p?.nota_pedido || pedidoFotosActivo
    const url = await subirFotoRemito(supabase, file, codigoRef)
    if (!url) { alert('No se pudo subir la foto. Revisá tu conexión.'); return }
    const urlsActuales = (p?.foto_remito || '').split(',').filter(Boolean)
    urlsActuales.push(url)
    await supabase.from('recorrido_pedidos').update({ foto_remito: urlsActuales.join(',') }).eq('id', pedidoFotosActivo)
    const { data: pActualizado } = await supabase.from('recorrido_pedidos').select('*').eq('id', pedidoFotosActivo).single()
    // Sincronizar foto a pedido_tracking si existe registro
    if (pActualizado?.codigo_interno) {
      await supabase.from('pedido_tracking').update({ foto_remito: urlsActuales.join(',') }).eq('codigo_interno', pActualizado.codigo_interno)
    }
    renderListaFotos(pActualizado)
    e.target.value = ''
  }

  el.querySelector('#rec-list').addEventListener('click', async (e) => {
    const btnFicha = e.target.closest('button[data-ficha-cliente]')
    if (btnFicha) {
      await mostrarFichaCliente(btnFicha.dataset.fichaCliente, btnFicha.dataset.clienteId || null)
      return
    }
    const btnFoto = e.target.closest('button[data-fotos-pedido]')
    if (btnFoto) {
      await abrirFotosRemito(parseInt(btnFoto.dataset.fotosPedido))
      return
    }
    const btnCerrarHuerfano = e.target.closest('button[data-cerrar-huerfano]')
    if (btnCerrarHuerfano) {
      huerfanoActivoId = parseInt(btnCerrarHuerfano.dataset.cerrarHuerfano)
      el.querySelector('#cerrar-huerfano-title').textContent = 'Cerrar — ' + btnCerrarHuerfano.dataset.codigo
      el.querySelector('#huerfano-vehiculo').value = ''
      el.querySelector('#huerfano-hora-entrega').value = ''
      el.querySelector('#huerfano-km-sal').value = ''
      el.querySelector('#huerfano-km-reg').value = ''
      el.querySelector('#huerfano-km-sal-wrap').style.display = 'block'
      el.querySelector('#huerfano-km-reg-wrap').style.display = 'block'
      modalCerrarHuerfano.classList.add('open')
      return
    }
    const btnEditarRec = e.target.closest('button[data-editar-rec]')
    if (btnEditarRec) {
      editarRecId = parseInt(btnEditarRec.dataset.editarRec)
      el.querySelector('#editar-rec-fecha').value = btnEditarRec.dataset.fecha || today
      const { data: profilesEdit } = await supabase.from('profiles').select('nombre').eq('activo', true).in('rol', ['jefe','logistica','operario'])
      el.querySelector('#editar-rec-operario').innerHTML = '<option value="">— seleccionar —</option>' + (profilesEdit || []).map(p => `<option value="${p.nombre}" ${p.nombre === btnEditarRec.dataset.operario ? 'selected' : ''}>${p.nombre}</option>`).join('')
      el.querySelector('#editar-rec-vehiculo').value = btnEditarRec.dataset.vehiculo || ''
      el.querySelector('#editar-rec-km-sal').value = btnEditarRec.dataset.kmSal || ''
      el.querySelector('#editar-rec-km-reg').value = btnEditarRec.dataset.kmReg || ''
      el.querySelector('#editar-rec-hora-sal').value = btnEditarRec.dataset.horaSal || ''
      const esPersonal = btnEditarRec.dataset.vehiculo === 'Vehículo personal'
      el.querySelector('#editar-rec-km-sal-wrap').style.display = esPersonal ? 'none' : 'block'
      el.querySelector('#editar-rec-km-reg-wrap').style.display = esPersonal ? 'none' : 'block'
      modalEditarRec.classList.add('open')
      return
    }
    const btnCerrarVencido = e.target.closest('button[data-cerrar-vencido]')
    if (btnCerrarVencido) {
      cerrarVencidoId = parseInt(btnCerrarVencido.dataset.cerrarVencido)
      el.querySelector('#cerrar-vencido-title').textContent = 'Cerrar — ' + btnCerrarVencido.dataset.codigo
      // Cargar pedidos del recorrido
      const { data: pedidos } = await supabase.from('recorrido_pedidos').select('*').eq('recorrido_id', cerrarVencidoId).order('orden')
      cerrarVencidoPedidos = (pedidos || []).map(p => ({ ...p, _estado: p.estado }))
      // Cargar operarios
      const { data: profilesCv } = await supabase.from('profiles').select('nombre').eq('activo', true).in('rol', ['jefe','logistica','operario'])
      const curOp = btnCerrarVencido.dataset.operario || ''
      el.querySelector('#cv-operario').innerHTML = '<option value="">— seleccionar —</option>' + (profilesCv || []).map(p => `<option value="${p.nombre}" ${p.nombre === curOp ? 'selected' : ''}>${p.nombre}</option>`).join('')
      el.querySelector('#cv-vehiculo').value = btnCerrarVencido.dataset.vehiculo || ''
      el.querySelector('#cv-km-sal').value = btnCerrarVencido.dataset.kmSal || ''
      el.querySelector('#cv-km-reg').value = btnCerrarVencido.dataset.kmReg || ''
      el.querySelector('#cv-hora-sal').value = btnCerrarVencido.dataset.horaSal || ''
      el.querySelector('#cv-hora-reg').value = btnCerrarVencido.dataset.horaReg || ''
      const esPersonalCv = (btnCerrarVencido.dataset.vehiculo || '') === 'Vehículo personal'
      el.querySelector('#cv-km-sal-wrap').style.display = esPersonalCv ? 'none' : 'block'
      el.querySelector('#cv-km-reg-wrap').style.display = esPersonalCv ? 'none' : 'block'
      renderCvPedidos()
      modalCerrarVencido.classList.add('open')
      return
    }
    const btnEditarVencido = e.target.closest('button[data-editar-vencido]')
    if (btnEditarVencido) {
      editarVencidoId = parseInt(btnEditarVencido.dataset.editarVencido)
      el.querySelector('#editar-vencido-title').textContent = 'Editar — ' + btnEditarVencido.dataset.codigo
      const { data: pedidosEv } = await supabase.from('recorrido_pedidos').select('*').eq('recorrido_id', editarVencidoId).order('orden')
      editarVencidoPedidos = pedidosEv || []
      const { data: profilesEv } = await supabase.from('profiles').select('nombre').eq('activo', true).in('rol', ['jefe','logistica','operario'])
      const curOpEv = btnEditarVencido.dataset.operario || ''
      el.querySelector('#ev-operario').innerHTML = '<option value="">— seleccionar —</option>' + (profilesEv || []).map(p => `<option value="${p.nombre}" ${p.nombre === curOpEv ? 'selected' : ''}>${p.nombre}</option>`).join('')
      el.querySelector('#ev-fecha').value = btnEditarVencido.dataset.fecha || ''
      el.querySelector('#ev-vehiculo').value = btnEditarVencido.dataset.vehiculo || ''
      el.querySelector('#ev-estado').value = btnEditarVencido.dataset.estado || 'pendiente'
      el.querySelector('#ev-km-sal').value = btnEditarVencido.dataset.kmSal || ''
      el.querySelector('#ev-km-reg').value = btnEditarVencido.dataset.kmReg || ''
      el.querySelector('#ev-hora-sal').value = btnEditarVencido.dataset.horaSal || ''
      el.querySelector('#ev-hora-reg').value = btnEditarVencido.dataset.horaReg || ''
      const esPersonalEv = (btnEditarVencido.dataset.vehiculo || '') === 'Vehículo personal'
      el.querySelector('#ev-km-sal-wrap').style.display = esPersonalEv ? 'none' : 'block'
      el.querySelector('#ev-km-reg-wrap').style.display = esPersonalEv ? 'none' : 'block'
      el.querySelector('#ev-agregar-pedido-panel').style.display = 'none'
      renderEvPedidos()
      modalEditarVencido.classList.add('open')
      return
    }
    const btn = e.target.closest('button[data-salida], button[data-regreso], button[data-entregar], button[data-no-entregar]')
    if (!btn) return
    if (btn.dataset.salida) {
      activeRecorridoId = parseInt(btn.dataset.salida)
      const r = [...currentRecorridos].find(x => x.id === activeRecorridoId)
      if (!r) return
      el.querySelector('#salida-rec-title').textContent = 'Confirmar salida — ' + r.codigo
      el.querySelector('#salida-rec-vehiculo').value = ''
      el.querySelector('#salida-rec-km').value = ''
      el.querySelector('#salida-rec-km-wrap').style.display = 'block'
      modalSalida.classList.add('open')
      return
    }
    if (btn.dataset.regreso) {
      activeRecorridoId = parseInt(btn.dataset.regreso)
      const r = currentRecorridos.find(x => x.id === activeRecorridoId)
      if (!r) return
      const esPersonal = r.vehiculo === 'Vehículo personal'
      const rechazados = r.recorrido_pedidos.filter(p => p.estado === 'pendiente' && p.observaciones).length
      el.querySelector('#regreso-rec-resumen').innerHTML = `
        <strong style="color:#ccc">${r.codigo}</strong><br>
        Operario: ${r.operario} · Vehículo: ${r.vehiculo || '—'}<br>
        Salida: ${r.hora_salida || '—'} · Km salida: ${r.km_salida || '—'}
        ${rechazados > 0 ? `<br><span style="color:#e05555;font-size:12px"><i class="ti ti-alert-circle"></i> ${rechazados} pedido${rechazados > 1 ? 's' : ''} no entregado${rechazados > 1 ? 's' : ''} — volverán a entregas pendientes</span>` : ''}`
      el.querySelector('#regreso-rec-faltan-fotos').style.display = 'none'
      el.querySelector('#regreso-rec-km').value = ''
      el.querySelector('#regreso-rec-km-diff').innerHTML = ''
      el.querySelector('#regreso-rec-km-wrap').style.display = esPersonal ? 'none' : 'block'
      modalRegreso.classList.add('open')
      return
    }
    if (btn.dataset.entregar) {
      const hora = new Date().toTimeString().slice(0,5)
      const pedidoId = parseInt(btn.dataset.entregar)
      const { error } = await supabase.from('recorrido_pedidos').update({
        estado: 'entregado', hora_entrega: hora
      }).eq('id', pedidoId)
      if (error) { alert('Error: ' + error.message); return }

      // Actualizar pedido_tracking con estado entregado + datos de transporte + foto remito
      try {
        const { data: rp } = await supabase.from('recorrido_pedidos').select('codigo_interno, foto_remito, transporte_nombre').eq('id', pedidoId).single()
        if (rp?.codigo_interno) {
          let telefono = null, contacto = null, web = null
          if (rp.transporte_nombre) {
            const { data: transp } = await supabase.from('transportes').select('telefono, contacto, web').eq('nombre', rp.transporte_nombre).maybeSingle()
            telefono = transp?.telefono || null
            contacto = transp?.contacto || null
            web = transp?.web || null
          }
          await supabase.from('pedido_tracking').update({
            estado: 'entregado_transporte',
            transporte_nombre: rp.transporte_nombre || null,
            transporte_telefono: telefono,
            transporte_contacto: contacto,
            transporte_web: web,
            foto_remito: rp.foto_remito || null
          }).eq('codigo_interno', rp.codigo_interno)
        }
      } catch (_) {}

      await load()
      return
    }
    if (btn.dataset.noEntregar) {
      activePedidoId = parseInt(btn.dataset.noEntregar)
      el.querySelector('#no-entregado-rec-motivo').value = ''
      el.querySelector('#no-entregado-rec-obs').value = ''
      modalNoEntregado.classList.add('open')
      return
    }
  })

  async function load() {
    const today = new Date().toISOString().split('T')[0]
    let query = supabase.from('recorridos').select(`*, recorrido_pedidos(*)`).or(`fecha.eq.${today},estado.eq.en-ruta`).order('created_at', { ascending: false })
    if (isOperario) query = query.eq('operario', currentUser.nombre)
    const { data } = await query
    currentRecorridos = data || []

    let queryHuerfanos = supabase.from('recorridos').select(`*, recorrido_pedidos(*)`).in('estado', ['pendiente','en-ruta']).lt('fecha', today).order('fecha', { ascending: false })
    if (isOperario) queryHuerfanos = queryHuerfanos.eq('operario', currentUser.nombre)
    const { data: dataHuerfanos } = await queryHuerfanos
    const huerfanos = (dataHuerfanos || []).filter(h => !currentRecorridos.find(r => r.id === h.id))

    el.querySelector('#rec-sub').textContent = currentRecorridos.length + ' recorridos' + (huerfanos.length > 0 ? ` · ${huerfanos.length} sin cerrar` : '')
    const list = el.querySelector('#rec-list')
    if (currentRecorridos.length === 0 && huerfanos.length === 0) { list.innerHTML = '<div class="empty-state">Sin recorridos</div>'; return }

    const codigosInternos = [...new Set(currentRecorridos.flatMap(r => r.recorrido_pedidos.map(p => p.codigo_interno).filter(Boolean)))]
    let pickingClienteMap = {}
    if (codigosInternos.length > 0) {
      const { data: pks } = await supabase.from('picking').select('codigo_interno, cliente_id').in('codigo_interno', codigosInternos)
      ;(pks || []).forEach(p => { if (p.codigo_interno) pickingClienteMap[p.codigo_interno] = p.cliente_id })
    }

    list.innerHTML = currentRecorridos.map(r => {
      const ent = r.recorrido_pedidos.filter(p => p.estado === 'entregado').length
      const tot = r.recorrido_pedidos.length
      const rechazados = r.recorrido_pedidos.filter(p => p.estado === 'pendiente' && p.observaciones).length
      const listoParaRegresar = r.estado === 'en-ruta' && (ent + rechazados === tot) && tot > 0
      const estBadge = r.estado === 'en-ruta' ? '<span class="badge badge-en-ruta">En ruta</span>' : r.estado === 'completado' ? '<span class="badge badge-completado">Completado</span>' : '<span class="badge badge-pendiente">Pendiente</span>'
      const pedidosConDir = r.recorrido_pedidos.filter(p => p.direccion)
      const mapsUrl = pedidosConDir.length > 0 ? generarLinkMaps(pedidosConDir.map(p => ({ dir: p.direccion }))) : null
      const puedeOperar = !isObserver && (canEdit || (isOperario && r.operario === currentUser.nombre))
      return `<div style="background:#111;border:1px solid #1e1e1e;padding:16px 18px;margin-bottom:16px;border-radius:2px;">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px">
          <div>
            <div style="font-family:'DM Mono',monospace;font-size:14px;font-weight:600;color:#fff;margin-bottom:4px">${r.codigo}</div>
            <div style="font-size:12px;color:#555">${estBadge} · Operario: <strong style="color:#888">${r.operario}</strong> · ${ent}/${tot} entregas${rechazados > 0 ? ` · <span style="color:#e05555">${rechazados} rechazado${rechazados > 1 ? 's' : ''}</span>` : ''}${r.vehiculo ? ' · ' + r.vehiculo : ''}</div>
            <div style="font-size:11px;color:#444;margin-top:3px">Km salida: <span style="font-family:'DM Mono',monospace">${r.km_salida || '—'}</span> · Km regreso: <span style="font-family:'DM Mono',monospace">${r.km_regreso || '—'}</span>${r.km_salida && r.km_regreso ? ' · <span style="color:#52c452;font-family:\'DM Mono\',monospace">' + (r.km_regreso - r.km_salida) + ' km</span>' : ''}${r.hora_salida ? ' · Salida: ' + r.hora_salida : ''}</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            ${mapsUrl ? `<a href="${mapsUrl}" target="_blank" style="display:flex;align-items:center;gap:4px;padding:6px 10px;background:#0d1f0d;border:1px solid #1a3a1a;border-radius:2px;color:#52c452;font-size:11px;text-decoration:none;white-space:nowrap"><i class="ti ti-map-2"></i> Maps</a>` : ''}
            ${puedeOperar && r.estado === 'pendiente' ? `<button class="btn-sm orange" data-salida="${r.id}"><i class="ti ti-truck-delivery"></i> Confirmar salida</button>` : ''}
            ${puedeOperar && listoParaRegresar ? `<button class="btn-sm green" data-regreso="${r.id}"><i class="ti ti-home"></i> Confirmar regreso</button>` : ''}
            ${isJefe ? `<button class="btn-sm" style="border-color:#3a3000;color:#d4a830" data-editar-rec="${r.id}" data-operario="${r.operario}" data-fecha="${r.fecha}" data-vehiculo="${r.vehiculo || ''}" data-km-sal="${r.km_salida || ''}" data-km-reg="${r.km_regreso || ''}" data-hora-sal="${r.hora_salida || ''}"><i class="ti ti-pencil"></i></button>` : ''}
          </div>
        </div>
        ${r.estado === 'pendiente' && puedeOperar ? `
          <div style="background:#1a1500;border:1px solid #2a2000;padding:10px 14px;border-radius:2px;font-size:12px;color:#d4a830;margin-bottom:12px;display:flex;align-items:center;gap:8px;">
            <i class="ti ti-alert-triangle" style="font-size:14px"></i>
            <span>Confirmá la salida antes de registrar entregas</span>
          </div>` : ''}
        ${tot === 0 ? '<div style="color:#444;font-size:12px;padding:8px 0">Sin pedidos en este recorrido</div>' :
        r.recorrido_pedidos.map(p => {
          const clienteId = pickingClienteMap[p.codigo_interno] || null
          const cantFotos = (p.foto_remito || '').split(',').filter(Boolean).length
          return `
          <div class="pedido-card ${p.estado === 'entregado' ? 'entregado' : p.observaciones ? 'rechazado' : ''}">
            <div class="pedido-card-header">
              <div class="pedido-orden ${p.tipo || 'pyb'}">${p.orden}</div>
              <div style="flex:1">
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:2px;flex-wrap:wrap">
                  <div style="font-size:13px;font-weight:600;color:#fff">${p.cliente_nombre}</div>
                  <button class="btn-sm" style="border-color:#2d1a52;color:#a78bfa;padding:3px 8px;font-size:10px" data-ficha-cliente="${p.cliente_nombre}" data-cliente-id="${clienteId || ''}"><i class="ti ti-info-circle" style="font-size:11px"></i> Ficha</button>
                  ${p.estado === 'entregado' && puedeOperar ? `<button class="btn-sm" style="border-color:${cantFotos > 0 ? '#1a3a1a' : '#3a2a0a'};color:${cantFotos > 0 ? '#52c452' : '#d4a830'};padding:3px 8px;font-size:10px" data-fotos-pedido="${p.id}"><i class="ti ti-camera" style="font-size:11px"></i> ${cantFotos > 0 ? cantFotos + ' foto' + (cantFotos > 1 ? 's' : '') : 'Foto remito'}</button>` : ''}
                  ${p.estado === 'entregado' && !puedeOperar && cantFotos > 0 ? `<button class="btn-sm" style="border-color:#1a3a1a;color:#52c452;padding:3px 8px;font-size:10px" data-fotos-pedido="${p.id}"><i class="ti ti-camera" style="font-size:11px"></i> ${cantFotos} foto${cantFotos > 1 ? 's' : ''}</button>` : ''}
                </div>
                <div style="font-size:11px;color:#555">
                  ${p.codigo_interno ? `<span style="font-family:'DM Mono',monospace;color:#5aadee;font-size:10px">${p.codigo_interno}</span> · ` : ''}
                  <i class="ti ti-map-pin" style="font-size:10px"></i> ${p.direccion || '—'} · ${p.nota_pedido}${p.tipo === 'externo' ? ' · ' + (p.transporte_nombre || '') : ''}
                </div>
                ${p.observaciones ? `<div style="font-size:11px;color:#e05555;margin-top:3px"><i class="ti ti-alert-circle" style="font-size:10px"></i> ${p.observaciones}</div>` : ''}
              </div>
              <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end">
                ${puedeOperar && p.estado === 'pendiente' && !p.observaciones && r.estado === 'en-ruta' ? `
                  <button class="btn-sm green" data-entregar="${p.id}"><i class="ti ti-check"></i> Entregado</button>
                  <button class="btn-sm" style="border-color:#3a1a1a;color:#e05555" data-no-entregar="${p.id}"><i class="ti ti-x"></i> No entregado</button>
                ` : puedeOperar && p.estado === 'pendiente' && !p.observaciones && r.estado === 'pendiente' ? `
                  <span style="font-size:10px;color:#d4a830;text-align:right;line-height:1.6">⚠️ Confirmá<br>la salida<br>primero</span>
                ` : p.estado === 'entregado' ? `<span class="badge badge-ok" style="font-size:9px">✓ ${p.hora_entrega || ''}</span>`
                  : p.observaciones ? `<span class="badge" style="background:#2a0a0a;color:#e05555;font-size:9px">✗ Rechazado</span>` : ''}
              </div>
            </div>
            ${p.estado === 'entregado' ? `<div class="pedido-entregado-info"><span style="color:#52c452;font-family:'DM Mono',monospace;font-size:11px"><i class="ti ti-clock" style="font-size:10px"></i> Entregado ${p.hora_entrega || ''}</span></div>` : ''}
          </div>`
        }).join('')}
      </div>`
    }).join('')

    if (huerfanos.length > 0) {
      list.innerHTML += `<div style="margin-top:24px">
        <div style="font-size:10px;letter-spacing:3px;color:#e05555;text-transform:uppercase;margin-bottom:12px;padding-bottom:8px;border-bottom:1px solid #2a1a1a;display:flex;align-items:center;gap:8px;">
          <i class="ti ti-alert-triangle" style="font-size:13px"></i> Recorridos vencidos (días anteriores)
        </div>
        ${huerfanos.map(r => {
          const ent = r.recorrido_pedidos.filter(p => p.estado === 'entregado').length
          const tot = r.recorrido_pedidos.length
          const rechazados = r.recorrido_pedidos.filter(p => p.estado === 'pendiente' && p.observaciones).length
          const puedeOperar = !isObserver && (canEdit || (isOperario && r.operario === currentUser.nombre))
          return `<div style="background:#1a0d0d;border:1px solid #3a1a1a;padding:16px 18px;margin-bottom:16px;border-radius:2px;">
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px">
              <div>
                <div style="font-family:'DM Mono',monospace;font-size:14px;font-weight:600;color:#e05555;margin-bottom:4px">${r.codigo}</div>
                <div style="font-size:12px;color:#555">Fecha: <span style="color:#888">${r.fecha}</span> · <span class="badge badge-pendiente">Pendiente</span> · Operario: <strong style="color:#888">${r.operario}</strong> · ${ent}/${tot} entregas${rechazados > 0 ? ` · <span style="color:#e05555">${rechazados} rechazado${rechazados > 1 ? 's' : ''}</span>` : ''}${r.vehiculo ? ' · ' + r.vehiculo : ''}</div>
                <div style="font-size:11px;color:#444;margin-top:3px">Km salida: <span style="font-family:'DM Mono',monospace">${r.km_salida || '—'}</span> · Km regreso: <span style="font-family:'DM Mono',monospace">${r.km_regreso || '—'}</span>${r.hora_salida ? ' · Salida: ' + r.hora_salida : ''}</div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                ${puedeOperar ? `<button class="btn-sm green" data-cerrar-vencido="${r.id}" data-codigo="${r.codigo}" data-operario="${r.operario}" data-vehiculo="${r.vehiculo || ''}" data-km-sal="${r.km_salida || ''}" data-km-reg="${r.km_regreso || ''}" data-hora-sal="${r.hora_salida || ''}" data-hora-reg="${r.hora_regreso || ''}"><i class="ti ti-check"></i> Cerrar recorrido</button>` : ''}
                ${canEdit ? `<button class="btn-sm" style="border-color:#3a3000;color:#d4a830" data-editar-vencido="${r.id}" data-codigo="${r.codigo}" data-operario="${r.operario}" data-fecha="${r.fecha}" data-vehiculo="${r.vehiculo || ''}" data-estado="${r.estado}" data-km-sal="${r.km_salida || ''}" data-km-reg="${r.km_regreso || ''}" data-hora-sal="${r.hora_salida || ''}" data-hora-reg="${r.hora_regreso || ''}"><i class="ti ti-pencil"></i> Editar</button>` : ''}
              </div>
            </div>
            ${tot === 0 ? '<div style="color:#444;font-size:12px;padding:8px 0">Sin pedidos en este recorrido</div>' :
            r.recorrido_pedidos.map(p => {
              const cantFotos = (p.foto_remito || '').split(',').filter(Boolean).length
              return `
              <div class="pedido-card ${p.estado === 'entregado' ? 'entregado' : p.observaciones ? 'rechazado' : ''}">
                <div class="pedido-card-header">
                  <div class="pedido-orden ${p.tipo || 'pyb'}">${p.orden}</div>
                  <div style="flex:1">
                    <div style="display:flex;align-items:center;gap:8px;margin-bottom:2px;flex-wrap:wrap">
                      <div style="font-size:13px;font-weight:600;color:#fff">${p.cliente_nombre}</div>
                      ${cantFotos > 0 ? `<button class="btn-sm" style="border-color:#1a3a1a;color:#52c452;padding:3px 8px;font-size:10px" data-fotos-pedido="${p.id}"><i class="ti ti-camera" style="font-size:11px"></i> ${cantFotos} foto${cantFotos > 1 ? 's' : ''}</button>` : ''}
                    </div>
                    <div style="font-size:11px;color:#555">
                      ${p.codigo_interno ? `<span style="font-family:'DM Mono',monospace;color:#5aadee;font-size:10px">${p.codigo_interno}</span> · ` : ''}
                      ${p.nota_pedido}${p.tipo === 'externo' ? ' · ' + (p.transporte_nombre || '') : ''}
                    </div>
                    ${p.observaciones ? `<div style="font-size:11px;color:#e05555;margin-top:3px"><i class="ti ti-alert-circle" style="font-size:10px"></i> ${p.observaciones}</div>` : ''}
                  </div>
                  <div>
                    ${p.estado === 'entregado' ? `<span class="badge badge-ok" style="font-size:9px">✓ ${p.hora_entrega || ''}</span>`
                      : p.observaciones ? `<span class="badge" style="background:#2a0a0a;color:#e05555;font-size:9px">✗ Rechazado</span>`
                      : `<span class="badge badge-pendiente" style="font-size:9px">Pendiente</span>`}
                  </div>
                </div>
              </div>`
            }).join('')}
          </div>`
        }).join('')}
      </div>`
    }
  }

  async function initMap() {
    const mapContainer = el.querySelector('#map-container')
    if (!mapContainer) return
    await loadLeaflet()
    if (mapInstance) { mapInstance.remove(); mapInstance = null }
    mapInstance = L.map(mapContainer).setView([DEPOSITO.lat, DEPOSITO.lng], 12)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap' }).addTo(mapInstance)
    const depositoIcon = L.divIcon({
      html: `<div style="background:#fff;border:2px solid #555;width:14px;height:14px;border-radius:2px;"></div>`,
      iconSize: [14,14], iconAnchor: [7,7], className: ''
    })
    L.marker([DEPOSITO.lat, DEPOSITO.lng], { icon: depositoIcon }).addTo(mapInstance).bindPopup('<strong>Depósito P&B</strong>')
    await updateMapMarkers()
    if (mapInterval) clearInterval(mapInterval)
    mapInterval = setInterval(updateMapMarkers, 30000)
  }

  const colors = ['#a78bfa','#52c452','#d4a830','#5aadee','#ff6b2b']

  async function updateMapMarkers() {
    if (!mapInstance) return
    const { data: recorridos } = await supabase.from('recorridos').select('*').eq('estado', 'en-ruta')
    const activos = recorridos || []
    const legend = el.querySelector('#map-legend')
    if (!legend) return
    mapMarkers.forEach(m => mapInstance.removeLayer(m))
    mapMarkers = []
    if (activos.length === 0) {
      legend.innerHTML = '<div style="font-size:12px;color:#444;text-align:center;padding:12px">No hay vehículos en ruta ahora</div>'
      return
    }
    const { data: posiciones } = await supabase.from('gps_positions').select('*').in('operario', activos.map(r => r.operario))
    const posMap = {}
    ;(posiciones || []).forEach(p => { posMap[p.operario] = p })
    legend.innerHTML = ''
    activos.forEach((r, i) => {
      const color = colors[i % colors.length]
      const pos = posMap[r.operario]
      const lastUpdate = pos ? new Date(pos.updated_at).toTimeString().slice(0,5) : null
      if (pos) {
        const icon = L.divIcon({
          html: `<div style="background:${color};border:2px solid #fff;width:16px;height:16px;border-radius:50%;box-shadow:0 0 6px ${color}88;"></div>`,
          iconSize: [16,16], iconAnchor: [8,8], className: ''
        })
        const marker = L.marker([pos.lat, pos.lng], { icon }).addTo(mapInstance).bindPopup(`<strong>${r.operario}</strong><br>${r.codigo}<br>GPS: ${lastUpdate}`)
        mapMarkers.push(marker)
      }
      legend.innerHTML += `
        <div style="display:flex;align-items:center;gap:10px;padding:10px 14px;background:#141414;border:1px solid #222;border-radius:2px;">
          <div style="width:12px;height:12px;border-radius:50%;background:${color};flex-shrink:0;${pos ? 'box-shadow:0 0 6px ' + color + '88' : 'opacity:.4'}"></div>
          <div style="flex:1">
            <div style="font-size:13px;color:#ccc;font-weight:500">${r.operario} · ${r.vehiculo || '—'}</div>
            <div style="font-size:11px;color:#666;margin-top:2px">${r.codigo}${lastUpdate ? ' · GPS: ' + lastUpdate : ' · <span style="color:#555">Sin señal GPS</span>'}</div>
          </div>
        </div>`
    })
  }

  if (canEdit) {
    async function fetchAll(buildQuery) {
      const pageSize = 1000
      const all = []
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await buildQuery().range(from, from + pageSize - 1)
        if (error) throw error
        all.push(...(data || []))
        if (!data || data.length < pageSize) break
      }
      return all
    }

    let creando = false

    el.querySelector('#btn-new-rec').onclick = async () => {
      selectedPedidos = []
      el.querySelector('#ruta-preview').style.display = 'none'
      el.querySelector('#maps-link-wrap').style.display = 'none'
      const optimizarBtn = el.querySelector('#optimizar-btn')
      optimizarBtn.innerHTML = '<i class="ti ti-route"></i> Optimizar y crear'
      optimizarBtn.disabled = false
      optimizarBtn.dataset.step = ''
      const recorridosActivos = await fetchAll(() => supabase.from('recorridos').select('id').neq('estado', 'completado').order('id'))
      const idsActivos = recorridosActivos.map(r => r.id)
      const enRutaActiva = idsActivos.length > 0
        ? await fetchAll(() => supabase.from('recorrido_pedidos').select('codigo_interno, nota_pedido').in('recorrido_id', idsActivos).order('id'))
        : []
      const codigosEnRutaActiva = new Set(enRutaActiva.map(p => p.codigo_interno).filter(Boolean))
      const notasEnRutaActiva = new Set(enRutaActiva.map(p => p.nota_pedido).filter(Boolean))
      const yaEntregados = await fetchAll(() => supabase.from('recorrido_pedidos').select('codigo_interno, nota_pedido').eq('estado', 'entregado').order('id'))
      const codigosYaEntregados = new Set(yaEntregados.map(p => p.codigo_interno).filter(Boolean))
      const notasYaEntregadas = new Set(yaEntregados.map(p => p.nota_pedido).filter(Boolean))
      const yaRetirados = await fetchAll(() => supabase.from('retiras').select('codigo_interno, nota_pedido').order('id'))
      const codigosYaRetirados = new Set((yaRetirados || []).map(r => r.codigo_interno).filter(Boolean))
      const notasYaRetiradas = new Set((yaRetirados || []).map(r => r.nota_pedido).filter(Boolean))
      const { data: pk } = await supabase.from('picking').select('id, nota_pedido, cliente_nombre, cliente_id, codigo_interno').eq('estado', 'habilitado').order('id', { ascending: false }).limit(10000)
      const disponiblesPk = (pk || []).filter(p => {
        return (
          !codigosEnRutaActiva.has(p.codigo_interno) &&
          !codigosYaEntregados.has(p.codigo_interno) &&
          !codigosYaRetirados.has(p.codigo_interno) &&
          (p.codigo_interno || !notasEnRutaActiva.has(p.nota_pedido)) &&
          (p.codigo_interno || !notasYaEntregadas.has(p.nota_pedido)) &&
          (p.codigo_interno || !notasYaRetiradas.has(p.nota_pedido))
        )
      })
      if (disponiblesPk.length === 0) {
        el.querySelector('#pedidos-disponibles').innerHTML = '<div style="color:#444;font-size:12px;padding:10px">Sin pedidos habilitados disponibles</div>'
      } else {
        const clienteIds = [...new Set(disponiblesPk.map(p => p.cliente_id).filter(Boolean))]
        let clientesMap = {}
        if (clienteIds.length > 0) {
          const { data: clientes } = await supabase.from('clientes').select('id, nombre, direccion, transporte_tipo, transporte_id').in('id', clienteIds)
          ;(clientes || []).forEach(c => { clientesMap[c.id] = c })
        }
        const transporteIds = [...new Set(Object.values(clientesMap).map(c => c.transporte_id).filter(Boolean))]
        let transportesMap = {}
        if (transporteIds.length > 0) {
          const { data: transportes } = await supabase.from('transportes').select('id, nombre, direccion, retira_deposito').in('id', transporteIds)
          ;(transportes || []).forEach(t => { transportesMap[t.id] = t })
        }
        const div = el.querySelector('#pedidos-disponibles')
        div.innerHTML = disponiblesPk.map(p => {
          const cliente = clientesMap[p.cliente_id] || {}
          const tipoTransporte = cliente.transporte_tipo || 'pyb'
          if (tipoTransporte === 'retira') return ''
          const transporte = transportesMap[cliente.transporte_id] || {}
          if (tipoTransporte === 'externo' && transporte.retira_deposito) return ''
          const esPyb = tipoTransporte === 'pyb'
          const direccion = esPyb ? (cliente.direccion || '') : (transporte.direccion || '')
          const tieneDir = !!direccion
          const tipoLabel = esPyb ? 'Entrega P&B' : 'Transp. ext.'
          const label = p.codigo_interno ? `${p.codigo_interno} — ${p.nota_pedido}` : p.nota_pedido
          return `<div data-pk="${p.id}" data-nota="${p.nota_pedido}" data-codigo="${p.codigo_interno || ''}" data-cliente="${p.cliente_nombre}" data-dir="${direccion}" data-tipo="${tipoTransporte}" data-transporte-nombre="${transporte.nombre || ''}" style="display:flex;align-items:center;gap:10px;padding:10px 14px;background:#111;border:1px solid #1e1e1e;cursor:${tieneDir ? 'pointer' : 'not-allowed'};border-radius:2px;opacity:${tieneDir ? '1' : '0.4'}">
            <input type="checkbox" style="accent-color:#5aadee" ${tieneDir ? '' : 'disabled'}>
            <div>
              <div style="font-size:13px;color:#ccc;font-weight:500">${label} — ${p.cliente_nombre}</div>
              <div style="font-size:11px;color:#666;margin-top:2px">${tipoLabel} · ${direccion || '<span style="color:#e05555">Sin dirección</span>'}</div>
            </div>
          </div>`
        }).join('')
        div.querySelectorAll('[data-pk]').forEach(item => {
          if (!item.dataset.dir) return
          item.onclick = () => {
            const id = item.dataset.pk
            const cb = item.querySelector('input[type=checkbox]')
            if (selectedPedidos.find(x => x.id === id)) {
              selectedPedidos = selectedPedidos.filter(x => x.id !== id)
              cb.checked = false
              item.style.borderColor = '#1e1e1e'
            } else {
              selectedPedidos.push({ id, nota: item.dataset.nota, codigo: item.dataset.codigo || null, cliente: item.dataset.cliente, dir: item.dataset.dir, tipo: item.dataset.tipo === 'pyb' ? 'pyb' : 'externo', transporteNombre: item.dataset.transporteNombre || null })
              cb.checked = true
              item.style.borderColor = '#5aadee'
            }
          }
        })
      }
      const { data: profilesNew } = await supabase.from('profiles').select('nombre,rol').eq('activo', true).in('rol', ['jefe','logistica','operario'])
      const sel = el.querySelector('#rec-operario')
      sel.innerHTML = '<option value="">— seleccionar —</option>' + (profilesNew || []).map(p => `<option value="${p.nombre}">${p.nombre}</option>`).join('')
      if (['logistica','operario'].includes(currentUser.rol)) sel.value = currentUser.nombre
      modal.classList.add('open')
    }

    let pedidosOrdenados = []

    el.querySelector('#optimizar-btn').onclick = async () => {
      const btn = el.querySelector('#optimizar-btn')
      if (btn.dataset.step === 'confirmar') {
        if (creando) return
        if (pedidosOrdenados.length === 0) return
        const operario = el.querySelector('#rec-operario').value
        if (!operario) { alert('Asigná un operario'); return }
        creando = true
        btn.innerHTML = 'Creando...'
        btn.disabled = true
        let recCreadoId = null
        let exito = false
        try {
          // Revalidar: la lista de disponibles pudo quedar desactualizada
          const codigos = [...new Set(pedidosOrdenados.map(p => p.codigo).filter(Boolean))]
          const notas = [...new Set(pedidosOrdenados.filter(p => !p.codigo).map(p => p.nota).filter(Boolean))]
          const existentes = []
          if (codigos.length > 0) {
            existentes.push(...await fetchAll(() => supabase.from('recorrido_pedidos').select('codigo_interno, nota_pedido, estado, recorridos(estado)').in('codigo_interno', codigos).order('id')))
          }
          if (notas.length > 0) {
            existentes.push(...await fetchAll(() => supabase.from('recorrido_pedidos').select('codigo_interno, nota_pedido, estado, recorridos(estado)').in('nota_pedido', notas).order('id')))
          }
          const conflictos = existentes.filter(x => x.estado === 'entregado' || x.recorridos?.estado !== 'completado')
          if (conflictos.length > 0) {
            const detalle = [...new Set(conflictos.map(x => x.codigo_interno || x.nota_pedido))].join(', ')
            alert('Algunos pedidos ya fueron asignados o entregados en otro recorrido (' + detalle + '). Se cancela la creación; volvé a abrir "Nuevo recorrido".')
            exito = true // modal cerrado: no restaurar el botón
            modal.classList.remove('open')
            selectedPedidos = []
            pedidosOrdenados = []
            btn.dataset.step = ''
            await load()
            return
          }
          const today = new Date().toISOString().split('T')[0].replace(/-/g, '')
          const { data: existing } = await supabase.from('recorridos').select('id').like('codigo', `RPT-${today}-%`)
          const num = String((existing?.length || 0) + 1).padStart(3, '0')
          const codigo = `RPT-${today}-${num}`
          const { data: rec, error: recError } = await supabase.from('recorridos').insert({ codigo, operario, estado: 'pendiente' }).select().single()
          if (recError || !rec) { alert('Error: ' + (recError?.message || 'desconocido')); return }
          recCreadoId = rec.id
          const pedidosInsert = pedidosOrdenados.map((p, i) => ({ recorrido_id: rec.id, nota_pedido: p.nota, codigo_interno: p.codigo || null, cliente_nombre: p.cliente, direccion: p.dir || null, tipo: p.tipo, transporte_nombre: p.transporteNombre || null, orden: i + 1, estado: 'pendiente' }))
          const { error: pedError } = await supabase.from('recorrido_pedidos').insert(pedidosInsert)
          if (pedError) {
            await supabase.from('recorridos').delete().eq('id', rec.id)
            recCreadoId = null
            alert('Error: ' + pedError.message)
            return
          }
          exito = true
          modal.classList.remove('open')
          selectedPedidos = []
          pedidosOrdenados = []
          btn.dataset.step = ''
          await load()
        } catch (err) {
          if (recCreadoId) await supabase.from('recorridos').delete().eq('id', recCreadoId)
          alert('Error: ' + (err?.message || 'desconocido'))
        } finally {
          creando = false
          if (!exito) {
            btn.innerHTML = '<i class="ti ti-check"></i> Confirmar recorrido'
            btn.disabled = false
          }
        }
        return
      }
      if (selectedPedidos.length === 0) { alert('Seleccioná al menos un pedido'); return }
      const operario = el.querySelector('#rec-operario').value
      if (!operario) { alert('Asigná un operario'); return }
      btn.innerHTML = '<i class="ti ti-loader"></i> Optimizando ruta...'
      btn.disabled = true
      const pedidosConCoords = await Promise.all(selectedPedidos.map(async p => {
        const coords = await geocodeAddress(p.dir)
        return { ...p, coords: coords || { lat: DEPOSITO.lat + Math.random()*0.01, lng: DEPOSITO.lng + Math.random()*0.01 } }
      }))
      pedidosOrdenados = pedidosConCoords.length > 1 ? await optimizeRoute(pedidosConCoords) : pedidosConCoords
      const mapsLink = generarLinkMaps(pedidosOrdenados)
      el.querySelector('#maps-link').href = mapsLink
      el.querySelector('#maps-link-wrap').style.display = 'block'
      el.querySelector('#ruta-preview').style.display = 'block'
      el.querySelector('#ruta-steps').innerHTML = `
        <div style="padding:8px 12px;background:#0a0a0a;border:1px solid #1a1a1a;border-radius:2px;margin-bottom:4px;font-size:12px;color:#444">🏭 Depósito P&B — Punto de partida</div>
        ${pedidosOrdenados.map((p, i) => `
          <div style="padding:8px 12px;background:#0d1f2d;border:1px solid #1a3a52;border-radius:2px;margin-bottom:4px;display:flex;align-items:center;gap:10px;">
            <div style="width:20px;height:20px;border-radius:50%;background:#0d1f2d;border:1px solid #5aadee;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:600;color:#5aadee;flex-shrink:0">${i+1}</div>
            <div>
              ${p.codigo ? `<div style="font-size:10px;font-family:'DM Mono',monospace;color:#5aadee;margin-bottom:2px">${p.codigo}</div>` : ''}
              <div style="font-size:12px;color:#ccc">${p.cliente}</div>
              <div style="font-size:11px;color:#666">${p.dir}</div>
            </div>
          </div>`).join('')}`
      btn.innerHTML = '<i class="ti ti-check"></i> Confirmar recorrido'
      btn.disabled = false
      btn.dataset.step = 'confirmar'
    }
  }

  if (['operario','logistica'].includes(currentUser.rol)) {
    navigator.serviceWorker.addEventListener('message', async (e) => {
      if (e.data?.type === 'GET_LOCATION') {
        if (!navigator.geolocation) return
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            navigator.serviceWorker.controller?.postMessage({
              type: 'LOCATION_UPDATE',
              data: { lat: pos.coords.latitude, lng: pos.coords.longitude }
            })
          },
          () => {},
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
        )
      }
    })
    setInterval(() => {
      navigator.serviceWorker.controller?.postMessage({ type: 'PING' })
    }, 20000)
    if (navigator.geolocation) {
      navigator.geolocation.watchPosition(
        async (pos) => {
          await supabase.from('gps_positions').upsert({
            operario: currentUser.nombre,
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            updated_at: new Date().toISOString()
          }, { onConflict: 'operario' })
        },
        () => {},
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 }
      )
    }
    const startGPS = async () => {
      navigator.serviceWorker.controller?.postMessage({
        type: 'START_GPS',
        data: { supabaseUrl: SUPABASE_URL, supabaseKey: SUPABASE_KEY, operario: currentUser.nombre }
      })
    }
    if (navigator.serviceWorker.controller) { startGPS() }
    else { navigator.serviceWorker.ready.then(startGPS) }
  }

  await load()
  recListInterval = setInterval(() => { if (!hayModalAbierto()) load() }, 30000)
}