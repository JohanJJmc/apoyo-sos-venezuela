const sources = {
  GDACS: "https://www.gdacs.org/gdacsapi/api/Events/geteventlist/SEARCH",
  USGS: "https://earthquake.usgs.gov/fdsnws/event/1/query",
};
const gdacsTypes = { FL: "Inundación", TC: "Ciclón tropical", WF: "Incendio forestal", DR: "Sequía", VO: "Actividad volcánica" };
const days = 30;

async function fetchFeatures(url, parameters) {
  const response = await fetch(url + "?" + new URLSearchParams(parameters), { signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error("Fuente no disponible");
  const data = await response.json();
  if (!Array.isArray(data.features)) throw new Error("Respuesta inesperada de la fuente");
  return data.features;
}

function toGdacsItem({ properties: p }) {
  const category = gdacsTypes[p?.eventtype];
  const timestamp = p?.datemodified ?? p?.todate ?? p?.fromdate;
  const date = Date.parse(typeof timestamp === "string" && !/(Z|[+-]\d{2}:?\d{2})$/i.test(timestamp) ? timestamp + "Z" : timestamp);
  const id = String(p?.eventid ?? "");
  const affected = Array.isArray(p?.affectedcountries) ? p.affectedcountries : [];
  const countries = [p?.country, p?.iso3, ...affected.flatMap((entry) => [entry?.iso3, entry?.countryname])];
  const affectsVenezuela = countries.some((value) =>
    typeof value === "string" && /\b(?:VEN|Venezuela)\b/i.test(value)
  );
  if (!category || !affectsVenezuela || !Number.isFinite(date) || !/^\d+$/.test(id)) return null;
  return {
    id: "gdacs-" + p.eventtype + "-" + id,
    title: category + " · Venezuela",
    category,
    date: new Date(date).toISOString(),
    source: "GDACS",
    url: "https://www.gdacs.org/report.aspx?eventtype=" + p.eventtype + "&eventid=" + id,
  };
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

  const now = new Date();
  const start = new Date(now.getTime() - days * 86400000).toISOString().slice(0, 10);
  const end = new Date(now.getTime() + 86400000).toISOString().slice(0, 10);
  const results = await Promise.allSettled([
    fetchFeatures(sources.GDACS, {
      eventlist: Object.keys(gdacsTypes).join(";"),
      fromdate: start,
      todate: end,
    }).then((features) => features.map(toGdacsItem)),
    fetchFeatures(sources.USGS, {
      format: "geojson",
      starttime: start,
      minlatitude: "0.6",
      maxlatitude: "13",
      minlongitude: "-73.5",
      maxlongitude: "-59.7",
      minmagnitude: "3.5",
      eventtype: "earthquake",
      orderby: "time",
      limit: "40",
    }).then((features) => features.map(toUsgsItem)),
  ]);
  const unavailableSources = Object.keys(sources).filter((_, index) => results[index].status === "rejected");
  const items = results.flatMap((result) => result.status === "fulfilled" ? result.value.filter(Boolean) : []);
  const uniqueItems = [...new Map(items.map((item) => [item.id, item])).values()];
  uniqueItems.sort((a, b) => b.date.localeCompare(a.date));
  const complete = unavailableSources.length === 0;
  response.setHeader("Cache-Control", complete ? "public, max-age=0, s-maxage=300" : "no-store");
  return response.status(unavailableSources.length === results.length ? 503 : 200).json({
    items: uniqueItems,
    unavailableSources,
    checkedAt: now.toISOString(),
  });
}
