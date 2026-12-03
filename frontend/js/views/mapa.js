// Mapa de ocorrências (Gestor) e de OS atribuídas (Técnico) com Leaflet (RF15, CT21)
import { api } from '../api.js';
import { h, equipmentTypeLabel } from '../dom.js';
import { getUser } from '../session.js';
import { alertBox, dataTable, pageHeader, statusBadge } from '../ui.js';

const LEAFLET_CSS = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css';
const LEAFLET_JS = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
const SALVADOR = [-12.9714, -38.5014];

// Raio aproximado usado só para desenhar a área da região (coordenadas simuladas).
const REGION_RADIUS_METERS = 900;
const EQUIPMENT_COLORS = { poste: '#d97706', predio_municipal: '#7c3aed' };

let leafletPromise = null;

function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  leafletPromise ??= new Promise((resolve, reject) => {
    document.head.append(h('link', {
      rel: 'stylesheet',
      href: LEAFLET_CSS,
      integrity: 'sha512-h9FcoyWjHcOcmEVkxOfTLnmZFWIH0iZhZT1H2TbOq55xssQGEJHEaIm+PgoUaZbRvQTNTluNOEfb1ZRy6D3BOw==',
      crossorigin: 'anonymous',
    }));
    const script = h('script', {
      src: LEAFLET_JS,
      integrity: 'sha512-puJW3E/qXDqYp9IfhAI54BJEaWIfloJ7JWs7OeD5i6ruC9JZL1gERT1wjtwXFlh7CjE7ZJ+/vcRZRkIYIb6p4g==',
      crossorigin: 'anonymous',
    });
    script.addEventListener('load', () => resolve(window.L));
    script.addEventListener('error', () => {
      // Permite tentar de novo na próxima vez que a tela for aberta.
      script.remove();
      leafletPromise = null;
      reject(new Error('Leaflet indisponível'));
    });
    document.head.append(script);
  });
  return leafletPromise;
}

function hasCoordinates(item) {
  return item.latitude !== null && item.latitude !== undefined
    && item.longitude !== null && item.longitude !== undefined;
}

function markerTitle(marker) {
  return marker.source === 'work_order' ? `OS #${marker.workOrderId}` : `Ocorrência #${marker.occurrenceId}`;
}

function popupContent(marker) {
  return h('div', { class: 'map-popup', dataset: { cy: 'popup' } },
    h('strong', {}, markerTitle(marker)),
    h('p', {}, 'Tipo: ', equipmentTypeLabel(marker.type)),
    h('p', {}, 'Estado: ', statusBadge(marker.status)),
    marker.equipmentId ? h('p', {}, `Equipamento #${marker.equipmentId}`) : null,
    marker.workOrderId ? h('a', { href: `#/os/${marker.workOrderId}` }, 'Abrir OS') : null);
}

function equipmentPopup(equipment) {
  return h('div', { class: 'map-popup', dataset: { cy: 'popup-equipamento' } },
    h('strong', {}, `${equipmentTypeLabel(equipment.type)}: ${equipment.location}`),
    h('p', {}, 'Região: ', equipment.regionName ?? `#${equipment.regionId}`),
    h('p', {}, 'Estado: ', statusBadge(equipment.status)));
}

function regionPopup(region) {
  return h('div', { class: 'map-popup', dataset: { cy: 'popup-regiao' } },
    h('strong', {}, region.name),
    h('p', {}, 'Estado: ', statusBadge(region.status)));
}

export async function mapaView(container) {
  const user = getUser();
  const isManager = user.role === 'Gestor';
  const mapElement = h('div', { class: 'map', dataset: { cy: 'mapa' } }, h('p', { class: 'loading' }, 'Carregando mapa…'));
  const listArea = h('div');

  container.append(
    pageHeader('Mapa', isManager
      ? 'Regiões, equipamentos e ocorrências registradas pelos cidadãos. As coordenadas são simuladas.'
      : 'Locais das ordens de serviço atribuídas a você. As coordenadas são simuladas.'),
    mapElement,
    listArea
  );

  // Regiões e equipamentos são rotas exclusivas do Gestor; o Técnico vê só as próprias OS (RN29).
  const [{ markers }, regions, equipments] = await Promise.all([
    api.get('/map'),
    isManager ? api.get('/regions') : [],
    isManager ? api.get('/equipments') : [],
  ]);

  listArea.replaceChildren(
    h('h2', {}, isManager ? 'Ocorrências no mapa' : 'Minhas OS no mapa'),
    dataTable({
      cy: 'tabela-marcadores',
      rows: markers,
      emptyMessage: isManager ? 'Nenhuma ocorrência registrada.' : 'Nenhuma OS atribuída a você.',
      columns: [
        { label: 'Item', render: markerTitle },
        { label: 'Tipo', render: (m) => equipmentTypeLabel(m.type) },
        { label: 'Estado', render: (m) => statusBadge(m.status) },
        { label: 'Equipamento', render: (m) => (m.equipmentId ? `Equipamento #${m.equipmentId}` : '—') },
      ],
    })
  );

  let L;
  try {
    L = await loadLeaflet();
  } catch {
    if (mapElement.isConnected) {
      mapElement.replaceChildren(alertBox(
        'Não foi possível carregar o mapa. Verifique a conexão com a internet e tente novamente. '
        + 'A lista abaixo continua disponível.',
        'warning'
      ));
    }
    return;
  }
  if (!mapElement.isConnected) return;
  mapElement.replaceChildren();

  const map = L.map(mapElement).setView(SALVADOR, 13);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; colaboradores do OpenStreetMap',
  }).addTo(map);

  const points = [];
  const regionLayer = L.layerGroup();
  const equipmentLayer = L.layerGroup();
  const markerLayer = L.layerGroup();

  // Tooltips recebem nó de texto: o Leaflet interpreta string como HTML (RNF19).
  for (const region of regions.filter(hasCoordinates)) {
    const point = [region.latitude, region.longitude];
    points.push(point);
    L.circle(point, {
      radius: REGION_RADIUS_METERS,
      color: '#1d4e89',
      weight: 2,
      dashArray: '6 6',
      fillOpacity: 0.06,
    }).bindTooltip(document.createTextNode(region.name)).bindPopup(regionPopup(region)).addTo(regionLayer);
  }

  for (const equipment of equipments.filter(hasCoordinates)) {
    const point = [equipment.latitude, equipment.longitude];
    points.push(point);
    L.circleMarker(point, {
      radius: 6,
      color: '#fff',
      weight: 1.5,
      fillColor: EQUIPMENT_COLORS[equipment.type] ?? '#475569',
      fillOpacity: equipment.status === 'Ativo' ? 0.95 : 0.4,
    }).bindTooltip(document.createTextNode(`${equipmentTypeLabel(equipment.type)}: ${equipment.location}`))
      .bindPopup(equipmentPopup(equipment))
      .addTo(equipmentLayer);
  }

  for (const marker of markers.filter(hasCoordinates)) {
    const point = [marker.latitude, marker.longitude];
    points.push(point);
    L.marker(point, { title: markerTitle(marker), alt: markerTitle(marker) })
      .bindPopup(popupContent(marker))
      .addTo(markerLayer);
  }

  markerLayer.addTo(map);
  if (isManager) {
    regionLayer.addTo(map);
    equipmentLayer.addTo(map);
    L.control.layers(null, {
      Regiões: regionLayer,
      'Postes e prédios': equipmentLayer,
      Ocorrências: markerLayer,
    }, { collapsed: false }).addTo(map);
  }

  if (points.length > 0) {
    map.fitBounds(points, { padding: [40, 40], maxZoom: 16 });
  }
}
