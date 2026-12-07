// The Saudi Arabia coverage map on the home page: the map box, its Web Mercator projection and the
// cities we serve. scripts/ksa-map.mjs draws public/images/ksa-map.svg with this same projection, so
// the city pins placed from here sit exactly on the map.

/** Geographic box shown on the map (degrees), wide enough for the surroundings to fade out completely. */
export const BOX = { west: 30, east: 60.5, south: 11.5, north: 36 };

const rad = (d: number) => (d * Math.PI) / 180;
const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + rad(lat) / 2));

/** SVG units: the map is WIDTH wide; HEIGHT follows from the projection. */
export const WIDTH = 1000;
const K = WIDTH / rad(BOX.east - BOX.west);
export const HEIGHT = Math.round(K * (mercY(BOX.north) - mercY(BOX.south)));

/** [longitude, latitude] → [x, y] in SVG units. */
export function project([lon, lat]: number[]): [number, number] {
  return [K * rad(lon - BOX.west), K * (mercY(BOX.north) - mercY(lat))];
}

export interface City {
  en: string;
  ar: string;
  lon: number;
  lat: number;
  /** Which side of the pin the label sits on, chosen so neighbouring labels do not overlap. */
  side: "left" | "right";
  capital?: boolean;
}

export const CITIES: City[] = [
  { en: "Riyadh", ar: "الرياض", lon: 46.6753, lat: 24.7136, side: "right", capital: true },
  { en: "Jeddah", ar: "جدة", lon: 39.1925, lat: 21.4858, side: "left" },
  { en: "Makkah", ar: "مكة المكرمة", lon: 39.8579, lat: 21.3891, side: "right" },
  { en: "Madinah", ar: "المدينة المنورة", lon: 39.5692, lat: 24.5247, side: "right" },
  { en: "Dammam & Khobar", ar: "الدمام والخبر", lon: 50.1033, lat: 26.3927, side: "right" },
  { en: "Jubail", ar: "الجبيل", lon: 49.646, lat: 27.0046, side: "left" },
  { en: "Yanbu", ar: "ينبع", lon: 38.0637, lat: 24.089, side: "left" },
  { en: "Tabuk & NEOM", ar: "تبوك ونيوم", lon: 36.5662, lat: 28.3835, side: "right" },
  { en: "Abha", ar: "أبها", lon: 42.5053, lat: 18.2164, side: "right" },
  { en: "Qassim", ar: "القصيم", lon: 43.9818, lat: 26.3592, side: "right" },
  { en: "Hail", ar: "حائل", lon: 41.7208, lat: 27.5114, side: "right" },
  { en: "Jazan", ar: "جازان", lon: 42.5511, lat: 16.8892, side: "left" },
];

/** A city's pin position as percentages of the map box. */
export function pinPosition(c: City) {
  const [x, y] = project([c.lon, c.lat]);
  return { left: Math.round((x / WIDTH) * 10000) / 100, top: Math.round((y / HEIGHT) * 10000) / 100 };
}
