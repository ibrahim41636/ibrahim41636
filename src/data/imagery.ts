// Page imagery: one photo per page, chosen by service, category or industry.
// Files live in /public/images (JPEG + generated WebP). Alt text is bilingual because
// the photo is shown as visible content in the page hero, not as decoration.
import type { Lang } from "@/i18n/ui";

export interface Img { src: string; width: number; height: number; alt: Record<Lang, string> }

const img = (src: string, width: number, height: number, en: string, ar: string): Img => ({ src: `/images/${src}`, width, height, alt: { en, ar } });

export const IMAGES = {
  dustStationHero: img("dust-station-hero.jpg", 960, 1200, "Selorin dust, noise and weather monitoring station at a construction site in Riyadh (illustrative image)", "محطة سيلورين لرصد الغبار والضوضاء والطقس في موقع إنشاء بالرياض (صورة توضيحية)"),
  dustStationSite: img("dust-station-site.jpg", 1600, 900, "The Selorin station with its solar panel at a construction site boundary (illustrative image)", "محطة سيلورين مع لوحها الشمسي عند حدود موقع إنشاء (صورة توضيحية)"),
  dustStationFront: img("dust-station-front.jpg", 1200, 900, "Front of the Selorin station with the particulate inlet and noise microphone (illustrative image)", "واجهة محطة سيلورين مع مدخل الجسيمات وميكروفون الضوضاء (صورة توضيحية)"),
  monitoringStation: img("monitoring-station.jpg", 736, 736, "Solar-powered environmental monitoring station with weather and air sensors", "محطة رصد بيئي تعمل بالطاقة الشمسية مزوّدة بحساسات للطقس وجودة الهواء"),
  openPitMine: img("open-pit-mine.jpg", 736, 1301, "Open-pit mine with haul trucks and drilling rigs", "منجم مفتوح تعمل فيه شاحنات النقل ومعدات الحفر"),
  refinery: img("refinery.jpg", 720, 1100, "Process columns of an industrial plant at dusk", "أبراج المعالجة في منشأة صناعية عند الغروب"),
  powerPlant: img("power-plant.jpg", 736, 1308, "Power plant exhaust stacks and access stairways under a clear sky", "مداخن محطة توليد طاقة وسلالمها تحت سماء صافية"),
  windAerial: img("wind-aerial.jpg", 236, 419, "Aerial view of a single wind turbine above the clouds", "منظر جوي لتوربين رياح فوق السحب"),
  offshoreWind: img("offshore-wind.jpg", 728, 408, "Offshore wind turbines over turquoise sea", "توربينات رياح بحرية فوق مياه فيروزية"),
  fields: img("hero-fields.jpg", 1600, 900, "Aerial view of farm fields", "منظر جوي لحقول زراعية"),
  river: img("river.jpg", 444, 524, "River winding through farmland", "نهر يتعرج بين الأراضي الزراعية"),
  sky: img("sky.jpg", 1600, 900, "Sun in a clear sky seen through trees", "الشمس في سماء صافية بين الأشجار"),
  water: img("water.jpg", 1600, 900, "Clear water surface", "سطح ماء صافٍ"),
} satisfies Record<string, Img>;

type Key = keyof typeof IMAGES;

// Only photographs that show a real kind of place. A page with no suitable photo gets none:
// the hero reads better as text than with a staged or generated scene.
const CATEGORY: Record<string, Key | null> = {
  "permitting-compliance": "refinery",
  "environmental-studies": "fields",
  "monitoring-measurement": "powerPlant",
  "waste-circular-economy": null,
  "sustainability-climate": "offshoreWind",
  "sustainable-buildings": null,
  "renewable-energy": "offshoreWind",
  "marine-coastal": "water",
  "contaminated-land": "openPitMine",
};

const SERVICE: Record<string, Key | null> = {
  "marine-monitoring": "water",
  "desalination-brine-discharge": "water",
  "coastal-habitat-restoration": "river",
  "contaminated-site-assessment": "fields",
  "environmental-remediation": "openPitMine",
  "stack-emission-monitoring": "powerPlant",
  "indoor-air-quality": null,
  "monitoring-as-a-service": "dustStationSite",
  "climate-risk": "sky",
  "biodiversity-nature": "river",
  "solar-pv-recycling": null,
  "dust-monitoring": "openPitMine",
  "fuel-station-voc-monitoring": null,
  "air-quality-monitoring": "powerPlant",
  "noise-monitoring": null,
  "environmental-monitoring": "refinery",
  "water-quality-monitoring": "water",
  "environmental-permitting": "refinery",
  "environmental-compliance": "powerPlant",
  "environmental-audits": "refinery",
  "environmental-records": null,
  "environmental-impact-assessment": "fields",
  "environmental-due-diligence": "river",
  "environmental-management-plans": "openPitMine",
  "waste-management": null,
  "circular-economy": null,
  "net-zero-advisory": "offshoreWind",
  "ghg-carbon-accounting": "sky",
  "life-cycle-assessment": null,
  "esg-advisory": null,
  "sustainability-advisory": null,
  "green-building-advisory": null,
  "sustainable-buildings": null,
  "solar-energy-systems": "sky",
  "ev-charging-stations": null,
  "battery-energy-storage": null,
  "renewable-operations-maintenance": null,
  "renewable-energy-feasibility": "offshoreWind",
};

const INDUSTRY: Record<string, Key | null> = {
  "oil-gas": "refinery",
  "mining-quarrying": "openPitMine",
  energy: "powerPlant",
  construction: null,
  infrastructure: null,
  "logistics-warehousing": null,
  "industrial-manufacturing": "refinery",
  "waste-recycling": null,
  "real-estate": null,
  "commercial-facilities": null,
  hospitality: null,
  healthcare: null,
  "government-public-sector": null,
  "food-beverage": "fields",
};

const PAGE: Record<string, Key | null> = {
  services: "offshoreWind",
  industries: "refinery",
  insights: null,
  projects: null,
  contact: null,
  equipment: "monitoringStation",
};

// Equipment pages: replace with licensed product photography as it is added to /public/images.
const EQUIPMENT: Record<string, Key> = {
  "dust-monitoring-station": "dustStationHero",
  "air-quality-monitoring-station": "monitoringStation",
  "continuous-emissions-monitoring": "powerPlant",
  "voc-sampling-analysis": "refinery",
  "soil-sampling-equipment": "fields",
  "water-sediment-sampling-equipment": "river",
  "vapour-recovery-unit": "refinery",
  "dust-collection-systems": "openPitMine",
  "scrubbers-ventilation": "powerPlant",
};

const pick = (k: Key | null | undefined) => (k ? IMAGES[k] : undefined);

export const equipmentImage = (id: string) => IMAGES[EQUIPMENT[id] ?? "monitoringStation"];
// Extra views shown in the overview of an equipment page.
const EQUIPMENT_GALLERY: Record<string, Key[]> = {
  "dust-monitoring-station": ["dustStationSite", "dustStationFront"],
};
export const equipmentGallery = (id: string) => (EQUIPMENT_GALLERY[id] ?? []).map((k) => IMAGES[k]);
export const categoryImage = (id: string) => pick(CATEGORY[id]);
export const serviceImage = (id: string, category: string) => pick(id in SERVICE ? SERVICE[id] : CATEGORY[category]);
export const industryImage = (id: string) => pick(INDUSTRY[id]);
export const pageImage = (page: keyof typeof PAGE) => pick(PAGE[page]);
