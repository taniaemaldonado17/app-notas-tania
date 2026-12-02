'use client'

/**
 * Map of the Transporte tab (Leaflet): the site and the starting point of each
 * route. Tiles, routing (OSRM) and address search (Nominatim) need internet;
 * without it the km can still be typed by hand.
 */
import { useEffect, useRef } from 'react'
import 'leaflet/dist/leaflet.css'
import type * as LNs from 'leaflet'
import type { Punto } from '@/lib/presupuesto/calculo'

const CAPAS: Record<string, [string, LNs.TileLayerOptions]> = {
  'Calles (OpenStreetMap)': ['https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }],
  'Calles (Esri)': [
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    { maxZoom: 19, attribution: '© Esri, HERE, Garmin, © OpenStreetMap' },
  ],
  'Satélite (Esri)': [
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    { maxZoom: 19, attribution: 'Imágenes © Esri, Maxar, Earthstar Geographics' },
  ],
  'Topográfico (OpenTopoMap)': ['https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 17, attribution: '© OpenStreetMap · © OpenTopoMap' }],
}
const NOMBRES = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'
const CLAVE_CAPA = 'cyp:mapaCapa'

export type RutaMapa = { id: string; n: number; d: string; o: Punto | null; geo: [number, number][] | null; km: number }

function pin(L: typeof LNs, color: string, txt: string) {
  return L.divIcon({
    className: '',
    html: `<span style="display:flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:${color};border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35)"><span style="transform:rotate(45deg);font:700 11px/1 system-ui,sans-serif;color:#fff">${txt}</span></span>`,
    iconSize: [26, 26],
    iconAnchor: [13, 26],
  })
}

export function MapaTransporte({
  obra,
  rutas,
  marcando,
  sel,
  centrar,
  onClic,
  onMover,
}: {
  obra: Punto | null
  rutas: RutaMapa[]
  /** A point is being placed: crosshair cursor. */
  marcando: boolean
  sel: string | null
  /** Move the view here (search result). */
  centrar: Punto | null
  onClic: (p: Punto) => void
  onMover: (tipo: 'obra' | 'ruta', id: string | null, p: Punto) => void
}) {
  const div = useRef<HTMLDivElement>(null)
  const mapa = useRef<{ L: typeof LNs; map: LNs.Map; capa: LNs.LayerGroup } | null>(null)
  const encuadrado = useRef(false)
  const cb = useRef({ onClic, onMover })
  cb.current = { onClic, onMover }
  const datos = useRef({ obra, rutas, sel })
  datos.current = { obra, rutas, sel }

  function dibujar() {
    const m = mapa.current
    if (!m) return
    const { L, map, capa } = m
    const { obra, rutas, sel } = datos.current
    capa.clearLayers()
    const pts: [number, number][] = []
    for (const r of rutas) {
      if (!r.o) continue
      const elegido = sel === r.id
      if (r.geo && r.geo.length > 1) {
        L.polyline(r.geo, { color: elegido ? '#d9480f' : '#1d5ea6', weight: elegido ? 5 : 3.5, opacity: 0.85 }).addTo(capa)
      } else if (obra) {
        L.polyline(
          [
            [r.o.lat, r.o.lng],
            [obra.lat, obra.lng],
          ],
          { color: '#1d5ea6', weight: 2, dashArray: '6 6', opacity: 0.8 }
        ).addTo(capa)
      }
      const mk = L.marker([r.o.lat, r.o.lng], { icon: pin(L, elegido ? '#d9480f' : '#1d5ea6', String(r.n)), draggable: true, title: r.d || 'Origen' }).addTo(capa)
      mk.bindTooltip((r.d || 'Origen') + (r.km ? ` · ${String(Math.round(r.km * 10) / 10).replace('.', ',')} km` : ''))
      mk.on('dragend', () => {
        const p = mk.getLatLng()
        cb.current.onMover('ruta', r.id, { lat: p.lat, lng: p.lng })
      })
      pts.push([r.o.lat, r.o.lng])
    }
    if (obra) {
      const mo = L.marker([obra.lat, obra.lng], { icon: pin(L, '#23784a', 'O'), draggable: true, title: 'Obra', zIndexOffset: 1000 }).addTo(capa)
      mo.bindTooltip('Obra (punto de llegada)')
      mo.on('dragend', () => {
        const p = mo.getLatLng()
        cb.current.onMover('obra', null, { lat: p.lat, lng: p.lng })
      })
      pts.push([obra.lat, obra.lng])
    }
    if (!encuadrado.current && pts.length) {
      encuadrado.current = true
      if (pts.length === 1) map.setView(pts[0], 13)
      else map.fitBounds(pts, { padding: [40, 40], maxZoom: 14 })
    }
  }

  // Create the map once (Leaflet needs the browser: loaded on demand).
  useEffect(() => {
    let vivo = true
    void import('leaflet').then((mod) => {
      const L = (mod as unknown as { default?: typeof LNs }).default ?? (mod as unknown as typeof LNs)
      if (!vivo || !div.current || mapa.current) return
      const map = L.map(div.current, { center: [-31.5, -62], zoom: 5 })
      const base: Record<string, LNs.Layer> = {}
      for (const [n, [url, opt]] of Object.entries(CAPAS)) base[n] = L.tileLayer(url, opt)
      base['Satélite con nombres (Esri)'] = L.layerGroup([
        L.tileLayer(CAPAS['Satélite (Esri)'][0], CAPAS['Satélite (Esri)'][1]),
        L.tileLayer(NOMBRES, { maxZoom: 19 }),
      ])
      let guardada: string | null = null
      try {
        guardada = localStorage.getItem(CLAVE_CAPA)
      } catch {}
      ;(base[guardada ?? ''] ?? base['Calles (OpenStreetMap)']).addTo(map)
      L.control.layers(base, undefined, { position: 'topright' }).addTo(map)
      L.control.scale({ imperial: false }).addTo(map)
      map.on('baselayerchange', (e) => {
        try {
          localStorage.setItem(CLAVE_CAPA, (e as LNs.LayersControlEvent).name)
        } catch {}
      })
      map.on('click', (e) => cb.current.onClic({ lat: e.latlng.lat, lng: e.latlng.lng }))
      mapa.current = { L, map, capa: L.layerGroup().addTo(map) }
      dibujar()
    })
    return () => {
      vivo = false
      mapa.current?.map.remove()
      mapa.current = null
      encuadrado.current = false
    }
     
  }, [])

   
  useEffect(() => dibujar(), [obra, rutas, sel])

  useEffect(() => {
    if (centrar && mapa.current) mapa.current.map.setView([centrar.lat, centrar.lng], 15)
  }, [centrar])

  return (
    <div
      ref={div}
      className="relative z-0 h-[min(460px,62vh)] w-full bg-muted"
      style={marcando ? { cursor: 'crosshair' } : undefined}
      aria-label="Mapa de la obra y los recorridos"
    />
  )
}

/** Straight-line distance (km) between two points. */
export function distanciaRecta(a: Punto, b: Punto): number {
  const R = 6371.0088
  const r = Math.PI / 180
  const dLat = (b.lat - a.lat) * r
  const dLng = (b.lng - a.lng) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Distance by road (OSRM). Throws if there's no route or no connection. */
export async function distanciaPorCamino(a: Punto, b: Punto): Promise<{ km: number; geo: [number, number][] }> {
  const url = `https://router.project-osrm.org/route/v1/driving/${a.lng.toFixed(6)},${a.lat.toFixed(6)};${b.lng.toFixed(6)},${b.lat.toFixed(6)}?overview=simplified&geometries=geojson`
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 15000)
  try {
    const res = await fetch(url, { signal: ctl.signal })
    if (!res.ok) throw new Error(`el servicio de rutas respondió ${res.status}`)
    const j = (await res.json()) as { code?: string; routes?: { distance: number; geometry: { coordinates: [number, number][] } }[] }
    if (j.code !== 'Ok' || !j.routes?.length) throw new Error('no encontró un camino entre los dos puntos')
    const c = j.routes[0].geometry.coordinates
    const paso = Math.max(1, Math.ceil(c.length / 200))
    const geo: [number, number][] = []
    for (let k = 0; k < c.length; k += paso) geo.push([+c[k][1].toFixed(5), +c[k][0].toFixed(5)])
    const u = c[c.length - 1]
    geo.push([+u[1].toFixed(5), +u[0].toFixed(5)])
    return { km: j.routes[0].distance / 1000, geo }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw new Error('sin respuesta')
    throw err
  } finally {
    clearTimeout(t)
  }
}

/** Address or place search (Nominatim). */
export async function buscarLugar(q: string): Promise<{ d: string; lat: number; lng: number }[]> {
  const res = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&accept-language=es&q=${encodeURIComponent(q)}`)
  if (!res.ok) throw new Error(`el buscador respondió ${res.status}`)
  return ((await res.json()) as { display_name: string; lat: string; lon: string }[]).map((x) => ({ d: x.display_name, lat: +x.lat, lng: +x.lon }))
}
