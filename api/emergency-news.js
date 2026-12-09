import countries from "../src/services/newsCountries.js";

const sources = {
  GDACS: "https://www.gdacs.org/gdacsapi/api/Events/geteventlist/SEARCH",
  USGS: "https://earthquake.usgs.gov/fdsnws/event/1/query",
};
const gdacsTypes = { FL: "Inundación", TC: "Ciclón tropical", WF: "Incendio forestal", DR: "Sequía", VO: "Actividad volcánica" };
const days = 30;
const countryNames = new Intl.DisplayNames("es", { type: "region" });

async function fetchFeatures(url, parameters) {
  const response = await fetch(url + "?" + new URLSearchParams(parameters), { signal: AbortSignal.timeout(4000) });
  if (response.status === 204) return [];
  if (!response.ok) throw new Error("Fuente no disponible");
  const data = await response.json();
  if (!Array.isArray(data.features)) throw new Error("Respuesta inesperada de la fuente");
  return data.features;
}

function toGdacsItem({ properties: p }, countryCode, iso3) {
  const category = gdacsTypes[p?.eventtype];
  const timestamp = p?.datemodified ?? p?.todate ?? p?.fromdate;
  const date = Date.parse(typeof timestamp === "string" && !/(Z|[+-]\d{2}:?\d{2})$/i.test(timestamp) ? timestamp + "Z" : timestamp);
  const id = String(p?.eventid ?? "");
  const affected = Array.isArray(p?.affectedcountries) ? p.affectedcountries : [];
  const codes = [p?.iso3, ...affected.flatMap((entry) => [entry?.iso2, entry?.iso3])];
  const matches = codes.some((code) => typeof code === "string" && [countryCode, iso3].includes(code.toUpperCase()));
  if (!category || !matches || !Number.isFinite(date) || !/^\d+$/.test(id)) return null;
  return {
    id: "gdacs-" + p.eventtype + "-" + id,
    title: category + " · " + countryNames.of(countryCode),
    category,
    date: new Date(date).toISOString(),
    source: "GDACS",
    url: "https://www.gdacs.org/report.aspx?eventtype=" + p.eventtype + "&eventid=" + id,
  };
}

const geometrySource = "https://www.gdacs.org/gdacsapi/api/Polygons/getgeometry";
const maxImpactReports = 8;

async function withImpactGeometry({ item, feature }) {
  const { eventtype, eventid, episodeid } = feature.properties;
  const fallback = feature.geometry?.type === "Point" ? [feature.geometry] : [];
  if (!/^\d+$/.test(String(episodeid))) return { ...item, geometries: fallback };
  try {
    const features = await fetchFeatures(geometrySource, { eventtype, eventid, episodeid });
    const areas = features.filter(({ geometry, properties }) =>
      ["Polygon", "MultiPolygon"].includes(geometry?.type) &&
      /affected area|burnt area|burned area|flood extent|flood area/i.test(properties?.polygonlabel ?? "")
    ).map(({ geometry }) => geometry);
    const point = features.find(({ geometry }) => geometry?.type === "Point")?.geometry;
    return { ...item, geometries: areas.length ? areas : point ? [point] : fallback };
  } catch {
    return { ...item, geometries: fallback, geometryUnavailable: true };
  }
}

function inRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < xi + ((xj - xi) * (y - yi)) / (yj - yi)) inside = !inside;
  }
  return inside;
}

function inCountry(point, polygons) {
  return point?.length >= 2 && polygons.some(([exterior, ...holes]) =>
    inRing(point, exterior) && !holes.some((hole) => inRing(point, hole))
  );
}

function boundsFor(polygons) {
  let west = 180;
  let east = -180;
  let south = 90;
  let north = -90;
  for (const [ring] of polygons) {
    for (const [lon, lat] of ring) {
      west = Math.min(west, lon);
      east = Math.max(east, lon);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
  }
  return { minlatitude: south, maxlatitude: north, minlongitude: west, maxlongitude: east };
}

function toUsgsItem({ id, properties: p }) {
  if (!p || !Number.isFinite(p.mag) || !Number.isFinite(p.time) || !/^[a-z\d]+$/i.test(id ?? "")) return null;
  return {
    id: "usgs-" + id,
    title: "Sismo de magnitud " + p.mag,
    category: "Sismo",
    location: p.place,
    date: new Date(p.time).toISOString(),
    source: "USGS",
    url: "https://earthquake.usgs.gov/earthquakes/eventpage/" + id,
  };
}

export default async function handler(request, response) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).end();
  }

  const requested = typeof request.query?.country === "string" ? request.query.country.toUpperCase() : "";
  const inferred = typeof request.headers?.["x-vercel-ip-country"] === "string"
    ? request.headers["x-vercel-ip-country"].toUpperCase()
    : "";
  const countryCode = /^[A-Z]{2}$/.test(requested) && countries[requested]
    ? requested
    : /^[A-Z]{2}$/.test(inferred) && countries[inferred] ? inferred : null;
  const now = new Date();
  if (!countryCode) {
    response.setHeader("Cache-Control", "no-store");
    return response.status(200).json({ countryCode, items: [], unavailableSources: [], checkedAt: now.toISOString() });
  }
  const { iso3, polygons } = countries[countryCode];
  const start = new Date(now.getTime() - days * 86400000).toISOString().slice(0, 10);
  const end = new Date(now.getTime() + 86400000).toISOString().slice(0, 10);
  const gdacs = fetchFeatures(sources.GDACS, {
    eventlist: Object.keys(gdacsTypes).join(";"),
    fromdate: start,
    todate: end,
    country: iso3,
  }).then((features) => features.flatMap((feature) => {
    const item = toGdacsItem(feature, countryCode, iso3);
    return item ? [{ item, feature }] : [];
  }));

  if (request.query?.view === "impact") {
    try {
      const recent = (await gdacs).sort((a, b) => b.item.date.localeCompare(a.item.date));
      const unique = new Map();
      for (const entry of recent) {
        if (!unique.has(entry.item.id)) unique.set(entry.item.id, entry);
      }
      const items = await Promise.all([...unique.values()].slice(0, maxImpactReports).map(withImpactGeometry));
      const complete = items.every((item) => !item.geometryUnavailable);
      response.setHeader("Cache-Control", complete && countryCode === requested ? "public, max-age=0, s-maxage=300" : "no-store");
      return response.status(200).json({ countryCode, items: items.filter((item) => item.geometries.length), partial: !complete });
    } catch {
      response.setHeader("Cache-Control", "no-store");
      return response.status(503).json({ countryCode, items: [] });
    }
  }

  const results = await Promise.allSettled([
    gdacs.then((entries) => entries.map(({ item }) => item)),
    polygons ? fetchFeatures(sources.USGS, {
      format: "geojson",
      starttime: start,
      ...boundsFor(polygons),
      minmagnitude: "3.5",
      eventtype: "earthquake",
      orderby: "time",
      limit: "1000",
    }).then((features) => features.filter((feature) => inCountry(feature.geometry?.coordinates, polygons)).map(toUsgsItem))
      : Promise.reject(new Error("Límites geográficos no disponibles")),
  ]);
  const unavailableSources = Object.keys(sources).filter((_, index) => results[index].status === "rejected");
  const items = results.flatMap((result) => result.status === "fulfilled" ? result.value.filter(Boolean) : []);
  const uniqueItems = [...new Map(items.map((item) => [item.id, item])).values()];
  uniqueItems.sort((a, b) => b.date.localeCompare(a.date));
  const complete = unavailableSources.length === 0;
  response.setHeader("Cache-Control", complete && countryCode === requested ? "public, max-age=0, s-maxage=300" : "no-store");
  return response.status(unavailableSources.length === results.length ? 503 : 200).json({
    countryCode,
    items: uniqueItems.slice(0, 40),
    unavailableSources,
    checkedAt: now.toISOString(),
  });
}
