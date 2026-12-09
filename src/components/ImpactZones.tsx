import { useEffect, useRef, useState, type RefObject } from "react";
import L from "leaflet";
type Position = number[];
type ImpactGeometry =
  | { type: "Point"; coordinates: Position }
  | { type: "Polygon"; coordinates: Position[][] }
  | { type: "MultiPolygon"; coordinates: Position[][][] };

interface ImpactReport {
  id: string;
  title: string;
  date: string;
  url: string;
  geometries: ImpactGeometry[];
}

interface ImpactFeed {
  countryCode: string | null;
  items: ImpactReport[];
  partial?: boolean;
}

const outline = { color: "#7e22ce", weight: 3, fillColor: "#a855f7", fillOpacity: 0.16 };
const dateFormat = new Intl.DateTimeFormat("es", { dateStyle: "medium" });

function reportPopup(report: ImpactReport, pointOnly: boolean) {
  const content = document.createElement("div");
  const title = document.createElement("strong");
  title.textContent = report.title;
  const details = document.createElement("p");
  details.textContent = `${pointOnly ? "Ubicación reportada" : "Perímetro aproximado"} · GDACS · ${dateFormat.format(new Date(report.date))}`;
  const link = document.createElement("a");
  link.href = report.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "Ver noticia en GDACS";
  link.className = "inline-flex min-h-11 items-center font-bold underline";
  content.append(title, details, link);
  return content;
}

export function ImpactZones({ map, countryCode }: { map: RefObject<L.Map | null>; countryCode: string }) {
  const [feed, setFeed] = useState<ImpactFeed | null>(null);
  const [failed, setFailed] = useState(false);
  const layers = useRef(new Map<string, L.GeoJSON>());

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ view: "impact" });
    if (countryCode) params.set("country", countryCode);

    async function load() {
      try {
        const response = await fetch(`/api/emergency-news?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error("No se pudieron consultar las zonas");
        const data: ImpactFeed = await response.json();
        if (!controller.signal.aborted) setFeed(data);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }

    void load();
    return () => controller.abort();
  }, [countryCode]);

  useEffect(() => {
    const instance = map.current;
    if (!instance || !feed?.items.length) return;

    const overlay = L.layerGroup().addTo(instance);
    const currentLayers = layers.current;
    for (const report of feed.items) {
      const features = report.geometries.map((geometry) => ({ type: "Feature" as const, geometry, properties: {} }));
      const layer = L.geoJSON(features, {
        style: outline,
        pointToLayer: (_, latlng) => L.circleMarker(latlng, { ...outline, radius: 8, fillOpacity: 0.8 }),
        onEachFeature: (feature, shape) => {
          shape.bindPopup(reportPopup(report, feature.geometry.type === "Point"), { autoPan: false });
          shape.on("mouseover", (event: L.LeafletMouseEvent) => shape.openPopup(event.latlng));
        },
      }).addTo(overlay);
      currentLayers.set(report.id, layer);
    }

    return () => {
      overlay.remove();
      currentLayers.clear();
    };
  }, [feed, map]);

  function focusReport(id: string) {
    const layer = layers.current.get(id);
    const instance = map.current;
    if (!layer || !instance) return;
    const bounds = layer.getBounds();
    if (!bounds.isValid()) return;
    instance.fitBounds(bounds, { maxZoom: 14, padding: [45, 45], animate: false });
    layer.getLayers()[0]?.openPopup();
  }

  return (
    <aside className="absolute left-4 top-4 z-[800] max-w-[calc(100%-6rem)] rounded-card border border-sos-border bg-white px-3 py-2 text-sm text-sos-ink shadow-soft" aria-label="Reportes de zonas de impacto">
      <div role="status">
        {!feed && (failed ? "No se pudieron cargar las zonas. Vuelve a activar la capa para reintentar." : "Consultando zonas de impacto…")}
        {feed && !feed.countryCode && "No pudimos detectar tu país."}
        {feed && feed.countryCode && !feed.items.length && (feed.partial ? "Algunas zonas no pudieron consultarse." : "GDACS no muestra zonas recientes para tu país.")}
      </div>
      {!!feed?.items.length && (
        <details>
          <summary className="cursor-pointer font-bold text-violet-800">Zonas de impacto · GDACS</summary>
          <p className="mt-2">Selecciona un reporte para localizarlo en el mapa.</p>
          {feed.partial && <p>Algunas zonas solo tienen una ubicación disponible.</p>}
          <ul className="mt-1 max-h-44 overflow-auto">
            {feed.items.map((report) => (
              <li key={report.id}>
                <button type="button" className="min-h-11 text-left font-bold text-violet-800 underline" onClick={() => focusReport(report.id)}>
                  {report.title} · {dateFormat.format(new Date(report.date))}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </aside>
  );
}
