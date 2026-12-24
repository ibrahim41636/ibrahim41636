// Page imagery: one photo per page, chosen by service, category or industry.
// Photographs live in /public/images (JPEG + WebP) and are listed with their credits in photos.json.
// Satellite views are real Sentinel-2 scenes of Saudi places; ground photos are CC BY 2.0.
// The home page pictures are the exception, see `kept` below.
// Alt text is bilingual because the photo is shown as visible content, not as decoration.
import type { Lang } from "@/i18n/ui";
import photos from "./photos.json";

export type Credit =
  | { kind: "sentinel"; year: number; date: string; scene: string; dateText: Record<Lang, string> }
  | { kind: "ccby"; author: string; title: string; source: string; licence: string; licenceUrl: string; changed: boolean };

// `own` marks Selorin's own illustrative renders. Only those may carry the Selorin badge.
export interface Img { src: string; width: number; height: number; alt: Record<Lang, string>; credit?: Credit; own?: boolean }

const own = (src: string, width: number, height: number, en: string, ar: string): Img => ({ src: `/images/${src}`, width, height, alt: { en, ar }, own: true });
// The home page keeps these pictures at the company's request. No source or licence is recorded for them.
const kept = (src: string, width: number, height: number, en: string, ar: string): Img => ({ src: `/images/${src}`, width, height, alt: { en, ar } });

export const IMAGES = {
  dustStationHero: own("dust-station-hero.jpg", 960, 1200, "Selorin dust, noise and weather monitoring station at a construction site in Riyadh (illustrative image)", "محطة سيلورين لرصد الغبار والضوضاء والطقس في موقع إنشاء بالرياض (صورة توضيحية)"),
  dustStationSite: own("dust-station-site.jpg", 1600, 900, "The Selorin station with its solar panel at a construction site boundary (illustrative image)", "محطة سيلورين مع لوحها الشمسي عند حدود موقع إنشاء (صورة توضيحية)"),
  dustStationFront: own("dust-station-front.jpg", 1200, 900, "Front of the Selorin station with the particulate inlet and noise microphone (illustrative image)", "واجهة محطة سيلورين مع مدخل الجسيمات وميكروفون الضوضاء (صورة توضيحية)"),
  offshoreWind: kept("offshore-wind.jpg", 728, 408, "Offshore wind turbines over turquoise sea", "توربينات رياح بحرية فوق مياه فيروزية"),
  powerPlant: kept("power-plant.jpg", 736, 1308, "Power plant exhaust stacks and access stairways under a clear sky", "مداخن محطة توليد طاقة وسلالمها تحت سماء صافية"),
  refinery: kept("refinery.jpg", 720, 1100, "Process columns of an industrial plant at dusk", "أبراج المعالجة في منشأة صناعية عند الغروب"),
  openPitMine: kept("open-pit-mine.jpg", 736, 1301, "Open-pit mine with haul trucks and drilling rigs", "منجم مفتوح تعمل فيه شاحنات النقل ومعدات الحفر"),
  windAerial: kept("wind-aerial.jpg", 236, 419, "Aerial view of a single wind turbine above the clouds", "منظر جوي لتوربين رياح فوق السحب"),
  ...(photos as unknown as Record<keyof typeof photos, Img>),
} satisfies Record<string, Img>;

type Key = keyof typeof IMAGES;

export const photoBySrc = (src: string): Img | undefined => Object.values(IMAGES).find((i) => i.src === src);

/** Short credit line shown with a photograph. */
export function creditText(credit: Credit, lang: Lang): string {
  if (credit.kind === "sentinel") return lang === "ar" ? `يحتوي على بيانات Copernicus Sentinel المعدّلة ${credit.year}` : `Contains modified Copernicus Sentinel data ${credit.year}`;
  return lang === "ar" ? `الصورة: ${credit.author}، ${credit.licence}` : `Photo: ${credit.author}, ${credit.licence}`;
}

// Only photographs that show the real thing a page is about. A page with no suitable photo gets
// none: the hero reads better as text than with a staged or generated scene.
const CATEGORY: Record<string, Key | null> = {
  "permitting-compliance": "jubail",
  "environmental-studies": "wadi-hanifah",
  "monitoring-measurement": "mill-stacks",
  "waste-circular-economy": "waste-pile",
  "sustainability-climate": "sudair-solar",
  "sustainable-buildings": "rooftop-solar",
  "renewable-energy": "solar-rows",
  "marine-coastal": "wajh-coast",
  "contaminated-land": "soil-samples",
};

const SERVICE: Record<string, Key | null> = {
  "marine-monitoring": "wajh-coast",
  "desalination-brine-discharge": "shuaibah",
  "coastal-habitat-restoration": "wajh-coast",
  "contaminated-site-assessment": "soil-samples",
  "environmental-remediation": null,
  "stack-emission-monitoring": "power-station-stacks",
  "indoor-air-quality": null,
  "monitoring-as-a-service": "dustStationSite",
  "climate-risk": "jeddah",
  "biodiversity-nature": "ahsa-oasis",
  "solar-pv-recycling": "solar-panels",
  "dust-monitoring": "quarry",
  "fuel-station-voc-monitoring": "fuel-pumps",
  "air-quality-monitoring": "weather-station",
  "noise-monitoring": null,
  "environmental-monitoring": "weather-station",
  "water-quality-monitoring": "water-samples",
  "environmental-permitting": "jubail",
  "environmental-compliance": "mill-stacks",
  "environmental-audits": "yanbu",
  "environmental-records": null,
  "environmental-impact-assessment": "wadi-hanifah",
  "environmental-due-diligence": "riyadh",
  "environmental-management-plans": "demolition",
  "waste-management": "waste-pile",
  "circular-economy": "recycling-bin",
  "net-zero-advisory": "sudair-solar",
  "ghg-carbon-accounting": "power-station-stacks",
  "life-cycle-assessment": null,
  "esg-advisory": null,
  "sustainability-advisory": null,
  "green-building-advisory": "riyadh",
  "sustainable-buildings": "rooftop-solar",
  "solar-energy-systems": "solar-rows",
  "ev-charging-stations": "ev-charging",
  "battery-energy-storage": null,
  "renewable-operations-maintenance": "solar-farm",
  "renewable-energy-feasibility": "sudair-solar",
};

const INDUSTRY: Record<string, Key | null> = {
  "oil-gas": "refinery-columns",
  "mining-quarrying": "quarry",
  energy: "shuaibah",
  construction: "demolition",
  infrastructure: "raskhair",
  "logistics-warehousing": "jeddah-port",
  "industrial-manufacturing": "jubail",
  "waste-recycling": "waste-pile",
  "real-estate": "riyadh",
  "commercial-facilities": null,
  hospitality: "wajh-coast",
  healthcare: null,
  "government-public-sector": "riyadh",
  "food-beverage": "sirhan-farms",
};

const PAGE: Record<string, Key | null> = {
  services: "jubail",
  industries: "yanbu",
  insights: null,
  projects: null,
  contact: null,
  equipment: "weather-station",
};

// Equipment pages: replace with Selorin's own product photography as it becomes available.
const EQUIPMENT: Record<string, Key> = {
  "dust-monitoring-station": "dustStationHero",
  "air-quality-monitoring-station": "weather-station",
  "continuous-emissions-monitoring": "power-station-stacks",
  "voc-sampling-analysis": "refinery-columns",
  "soil-sampling-equipment": "soil-samples",
  "water-sediment-sampling-equipment": "water-samples",
  "vapour-recovery-unit": "fuel-pumps",
  "dust-collection-systems": "quarry",
  "scrubbers-ventilation": "mill-stacks",
};

const pick = (k: Key | null | undefined): Img | undefined => (k ? IMAGES[k] : undefined);

export const equipmentImage = (id: string): Img => IMAGES[EQUIPMENT[id] ?? "weather-station"];
// Extra views shown in the overview of an equipment page.
const EQUIPMENT_GALLERY: Record<string, Key[]> = {
  "dust-monitoring-station": ["dustStationSite", "dustStationFront"],
};
export const equipmentGallery = (id: string): Img[] => (EQUIPMENT_GALLERY[id] ?? []).map((k) => IMAGES[k]);
export const categoryImage = (id: string) => pick(CATEGORY[id]);
export const serviceImage = (id: string, category: string) => pick(id in SERVICE ? SERVICE[id] : CATEGORY[category]);
export const industryImage = (id: string) => pick(INDUSTRY[id]);
export const pageImage = (page: keyof typeof PAGE) => pick(PAGE[page]);
