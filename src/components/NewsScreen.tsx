import { useEffect, useState } from "react";
import { fetchImpactFeed, type ImpactFeed, type ImpactSelection } from "../services/impactReports";

interface NewsItem {
  id: string;
  title: string;
  category: string;
  location?: string;
  date: string;
  source: "GDACS" | "USGS";
  url: string;
}

interface NewsFeed {
  countryCode: string | null;
  items: NewsItem[];
  unavailableSources: string[];
  checkedAt: string;
}

const dateFormat = new Intl.DateTimeFormat("es", {
  dateStyle: "medium",
  timeStyle: "short",
});

const countryNames = new Intl.DisplayNames("es", { type: "region" });

export function NewsScreen({ countryCode, onViewOnMap }: { countryCode: string; onViewOnMap: (selection: ImpactSelection) => void }) {
  const [feed, setFeed] = useState<NewsFeed | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [impactFeed, setImpactFeed] = useState<ImpactFeed | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setFailed(false);
      try {
        const query = countryCode ? "?" + new URLSearchParams({ country: countryCode }) : "";
        const response = await fetch("/api/emergency-news" + query, { signal: controller.signal });
        if (!response.ok) throw new Error("No se pudieron consultar las fuentes");
        const data: NewsFeed = await response.json();
        if (controller.signal.aborted) return;
        setFeed(data);
        if (!data.countryCode || !data.items.some((item) => item.source === "GDACS")) {
          setImpactFeed(null);
          return;
        }
        void fetchImpactFeed(data.countryCode, controller.signal).then((impact) => {
          if (!controller.signal.aborted) setImpactFeed(impact);
        }).catch(() => {
          if (!controller.signal.aborted) setImpactFeed(null);
        });
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    const interval = window.setInterval(load, 5 * 60 * 1000);
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [attempt, countryCode]);

  const activeCountry = feed?.countryCode || countryCode;
  const countryName = activeCountry ? countryNames.of(activeCountry.toUpperCase()) : null;

  return (
    <div className="mx-auto max-w-2xl px-4 pb-8 pt-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-sos-ink">Noticias de emergencia</h1>
          <p className="mt-1 text-sm text-sos-muted">{countryName ? `Alertas y sismos recientes en ${countryName}.` : "Alertas y sismos recientes de tu país."}</p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => setAttempt((value) => value + 1)}
          className="min-h-11 rounded-pill border border-sos-border bg-white px-4 text-sm font-bold text-sos-ink disabled:opacity-60"
        >
          Actualizar
        </button>
      </div>

      <div role="status" className="mb-4 space-y-1 text-sm text-sos-muted">
        {loading && <p>Consultando fuentes…</p>}
        {failed && <p>No se pudo actualizar. Puedes volver a intentarlo.</p>}
        {feed && (
          <>
            <p>Última consulta: <time dateTime={feed.checkedAt}>{dateFormat.format(new Date(feed.checkedAt))}</time> (hora local)</p>
            {feed.unavailableSources.length > 0 && <p>Fuentes sin respuesta: {feed.unavailableSources.join(", ")}.</p>}
            {!loading && !failed && !feed.countryCode && <p>No pudimos detectar tu país. Permite el acceso a la ubicación y vuelve a intentarlo.</p>}
            {!loading && !failed && feed.countryCode && feed.items.length === 0 && (
              <p>Las fuentes disponibles no devolvieron eventos para este período.</p>
            )}
          </>
        )}
      </div>

      {feed && feed.items.length > 0 && (
        <ul className="space-y-3">
          {feed.items.map((item) => (
            <li key={item.id} className="rounded-card border border-sos-border bg-white p-4">
              <p className="text-sm font-bold text-sos-muted">{item.category} · {item.source}</p>
              <h2 className="mt-1 text-base font-extrabold text-sos-ink">{item.title}</h2>
              {item.location && <p className="mt-1 text-sm text-sos-muted">{item.location}</p>}
              <time dateTime={item.date} className="mt-1 block text-sm text-sos-muted">
                {item.source === "GDACS" && "Actualizado: "}{dateFormat.format(new Date(item.date))}
              </time>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
                {impactFeed?.items.some((report) => report.id === item.id) && (
                  <button
                    type="button"
                    onClick={() => onViewOnMap({ id: item.id, feed: impactFeed })}
                    className="min-h-11 rounded-pill bg-violet-50 px-4 text-sm font-bold text-violet-800 hover:bg-violet-100"
                  >
                    Ver en el mapa
                  </button>
                )}
                <a href={item.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-bold text-sos-ink underline">
                  Ver reporte en {item.source}
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-sm text-sos-muted">Fuentes: Global Disaster Alert and Coordination System (GDACS) y USGS.</p>
    </div>
  );
}
