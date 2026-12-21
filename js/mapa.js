/* VIVA CAFÉ · Mapa (Leaflet + OpenStreetMap) y cálculo del envío por distancia.
   Lo usan el formulario del cliente (pedir.html) y la configuración del panel. */
(() => {
  'use strict';
  // Para cambiar de proveedor de mapas basta con cambiar estas dos líneas.
  const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const CREDIT = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

  let ready = null;
  const load = () =>
    (ready ||= new Promise((resolve, reject) => {
      if (window.L) return resolve();
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = 'js/vendor/leaflet/leaflet.css';
      const s = document.createElement('script');
      s.src = 'js/vendor/leaflet/leaflet.js';
      s.onload = () => resolve();
      s.onerror = () => {
        ready = null;
        reject(new Error('No se pudo cargar el mapa. Revisa tu internet.'));
      };
      document.head.append(css, s);
    }));

  // Misma fórmula que viva_distancia_km en supabase/delivery.sql (la base siempre tiene la última palabra).
  function distanceKm(a, b) {
    const rad = d => (d * Math.PI) / 180;
    const h =
      Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
      Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
    return Math.round(2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h))) * 100) / 100;
  }
  // Precio del primer tramo que alcanza la distancia; null si está fuera de zona.
  function feeFor(km, tiers) {
    const t = [...(tiers || [])].sort((x, y) => x.km - y.km).find(x => km <= x.km);
    return t ? Number(t.price) : null;
  }

  // Mapa para elegir un punto: tocar, arrastrar el pin o usar el GPS.
  async function picker(el, { center, point = null, zoom = 15, onPick }) {
    await load();
    const map = L.map(el).setView([(point || center).lat, (point || center).lng], zoom);
    L.tileLayer(TILES, { maxZoom: 19, attribution: CREDIT }).addTo(map);
    let marker = null;
    const set = (p, notify = true) => {
      const pos = { lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) };
      if (marker) marker.setLatLng(pos);
      else {
        marker = L.marker(pos, { draggable: true, alt: 'Punto elegido' }).addTo(map);
        marker.on('dragend', () => set(marker.getLatLng()));
      }
      if (notify) onPick(pos);
    };
    if (point) set(point, false);
    map.on('click', e => set(e.latlng.wrap()));
    return {
      map,
      refresh: () => map.invalidateSize(),
      locate: () =>
        new Promise((resolve, reject) => {
          if (!navigator.geolocation) return reject(new Error('Tu navegador no permite usar la ubicación.'));
          navigator.geolocation.getCurrentPosition(
            r => {
              const p = { lat: r.coords.latitude, lng: r.coords.longitude };
              map.setView([p.lat, p.lng], 17);
              set(p);
              resolve(p);
            },
            () => reject(new Error('No pudimos obtener tu ubicación. Toca el mapa para marcarla.')),
            { enableHighAccuracy: true, timeout: 12000 },
          );
        }),
    };
  }

  window.VivaMapa = { distanceKm, feeFor, picker };
})();
