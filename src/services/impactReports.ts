type Position = number[];
type ImpactGeometry =
  | { type: "Point"; coordinates: Position }
  | { type: "Polygon"; coordinates: Position[][] }
  | { type: "MultiPolygon"; coordinates: Position[][][] };

export interface ImpactReport {
  id: string;
  title: string;
  date: string;
  url: string;
  geometries: ImpactGeometry[];
}

export interface ImpactFeed {
  countryCode: string | null;
  items: ImpactReport[];
  partial?: boolean;
}

export interface ImpactSelection {
  id: string;
  feed: ImpactFeed;
}

export async function fetchImpactFeed(countryCode: string, signal: AbortSignal): Promise<ImpactFeed> {
  const params = new URLSearchParams({ view: "impact" });
  if (countryCode) params.set("country", countryCode);
  const response = await fetch("/api/emergency-news?" + params, { signal });
  if (!response.ok) throw new Error("No se pudieron consultar las zonas");
  return response.json();
}
