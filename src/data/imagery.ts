// Page imagery: one picture per page, chosen by service, category or industry.
// Pictures live in /public/images (JPEG + WebP). The site never names a picture's source, so only add
// pictures that need no credit: not Creative Commons "BY" photos and not satellite views.
// Alt text is bilingual because the photo is shown as visible content, not as decoration.
import type { Lang } from "@/i18n/ui";

// `own` marks Selorin's own illustrative renders. Only those may carry the Selorin badge.
export interface Img { src: string; width: number; height: number; alt: Record<Lang, string>; own?: boolean }

const own = (src: string, width: number, height: number, en: string, ar: string): Img => ({ src: `/images/${src}`, width, height, alt: { en, ar }, own: true });
// Generic pictures the company chose to keep. No source or licence is recorded for them.
const stock = (src: string, width: number, height: number, en: string, ar: string): Img => ({ src: `/images/${src}`, width, height, alt: { en, ar } });

export const IMAGES = {
  dustStationHero: own("dust-station-hero.jpg", 960, 1200, "Selorin dust, noise and weather monitoring station at a construction site in Riyadh (illustrative image)", "محطة سيلورين لرصد الغبار والضوضاء والطقس في موقع إنشاء بالرياض (صورة توضيحية)"),
  dustStationSite: own("dust-station-site.jpg", 1600, 900, "The Selorin station with its solar panel at a construction site boundary (illustrative image)", "محطة سيلورين مع لوحها الشمسي عند حدود موقع إنشاء (صورة توضيحية)"),
  dustStationFront: own("dust-station-front.jpg", 1200, 900, "Front of the Selorin station with the particulate inlet and noise microphone (illustrative image)", "واجهة محطة سيلورين مع مدخل الجسيمات وميكروفون الضوضاء (صورة توضيحية)"),
  heroFields: stock("hero-fields.jpg", 1600, 900, "Farm fields seen from above", "حقول زراعية من الأعلى"),
  offshoreWind: stock("offshore-wind.jpg", 728, 408, "Offshore wind turbines over turquoise sea", "توربينات رياح بحرية فوق مياه فيروزية"),
  windFarm: stock("wind-farm.jpg", 735, 490, "Wind turbines across green fields", "توربينات رياح في حقول خضراء"),
  windHills: stock("wind-hills.jpg", 736, 414, "Wind turbines on green hills", "توربينات رياح على تلال خضراء"),
  windAerial: stock("wind-aerial.jpg", 236, 419, "Aerial view of a single wind turbine above the clouds", "منظر جوي لتوربين رياح فوق السحب"),
  river: stock("river.jpg", 444, 524, "River winding through farmland", "نهر يتعرج بين الأراضي الزراعية"),
  powerPlant: stock("power-plant.jpg", 736, 1308, "Power plant exhaust stacks and access stairways under a clear sky", "مداخن محطة توليد طاقة وسلالمها تحت سماء صافية"),
  refinery: stock("refinery.jpg", 720, 1100, "Process columns of an industrial plant at dusk", "أبراج المعالجة في منشأة صناعية عند الغروب"),
  openPitMine: stock("open-pit-mine.jpg", 736, 1301, "Open-pit mine with haul trucks and drilling rigs", "منجم مفتوح تعمل فيه شاحنات النقل ومعدات الحفر"),
  monitoringStation: stock("monitoring-station.jpg", 736, 736, "Weather and environmental monitoring station in open country", "محطة رصد بيئي وأحوال جوية في أرض مفتوحة"),
  renewFactory: stock("renew-factory.jpg", 736, 1104, "Ducts and compressors in an industrial plant room", "مجاري هواء وضواغط في غرفة معدات صناعية"),
  renewHomeStorage: stock("renew-home-storage.jpg", 736, 736, "Solar inverter and home batteries on a wall", "عاكس شمسي وبطاريات منزلية على جدار"),
  renewVillaSolar: stock("renew-villa-solar.jpg", 736, 1308, "Villa with solar panels on its roof", "فيلا على سطحها ألواح شمسية"),
} satisfies Record<string, Img>;

type Key = keyof typeof IMAGES;

export const photoBySrc = (src: string): Img | undefined => Object.values(IMAGES).find((i) => i.src === src);

// A page with no suitable picture gets none: the hero reads better as text than with a staged scene.
// Pictures that show invented Selorin staff, offices or equipment are never used.
const CATEGORY: Record<string, Key | null> = {
  "permitting-compliance": "refinery",
  "environmental-studies": "heroFields",
  "monitoring-measurement": "monitoringStation",
  "waste-circular-economy": null,
  "sustainability-climate": "offshoreWind",
  "sustainable-buildings": "renewVillaSolar",
  "renewable-energy": "windFarm",
  "marine-coastal": "offshoreWind",
  "contaminated-land": "heroFields",
};

const SERVICE: Record<string, Key | null> = {
  "marine-monitoring": "offshoreWind",
  "desalination-brine-discharge": "offshoreWind",
  "coastal-habitat-restoration": "river",
  "contaminated-site-assessment": "heroFields",
  "environmental-remediation": null,
  "stack-emission-monitoring": "powerPlant",
  "indoor-air-quality": null,
  "monitoring-as-a-service": "dustStationSite",
  "climate-risk": "windHills",
  "biodiversity-nature": "windHills",
  "solar-pv-recycling": "renewVillaSolar",
  "dust-monitoring": "openPitMine",
  "fuel-station-voc-monitoring": "refinery",
  "air-quality-monitoring": "monitoringStation",
  "noise-monitoring": null,
  "environmental-monitoring": "monitoringStation",
  "water-quality-monitoring": "river",
  "environmental-permitting": "refinery",
  "environmental-compliance": "powerPlant",
  "environmental-audits": "refinery",
  "environmental-records": null,
  "environmental-impact-assessment": "heroFields",
  "environmental-due-diligence": "river",
  "environmental-management-plans": "openPitMine",
  "waste-management": null,
  "circular-economy": null,
  "net-zero-advisory": "offshoreWind",
  "ghg-carbon-accounting": "powerPlant",
  "life-cycle-assessment": null,
  "esg-advisory": null,
  "sustainability-advisory": null,
  "green-building-advisory": "renewVillaSolar",
  "sustainable-buildings": "renewVillaSolar",
  "solar-energy-systems": "renewVillaSolar",
  "ev-charging-stations": "windHills",
  "battery-energy-storage": null,
  "renewable-operations-maintenance": "windFarm",
  "renewable-energy-feasibility": "offshoreWind",
};

const INDUSTRY: Record<string, Key | null> = {
  "oil-gas": "refinery",
  "mining-quarrying": "openPitMine",
  energy: "powerPlant",
  construction: "dustStationSite",
  infrastructure: "windHills",
  "logistics-warehousing": "windHills",
  "industrial-manufacturing": "refinery",
  "waste-recycling": null,
  "real-estate": "renewVillaSolar",
  "commercial-facilities": null,
  hospitality: null,
  healthcare: null,
  "government-public-sector": null,
  "food-beverage": "heroFields",
};

const PAGE: Record<string, Key | null> = {
  services: "windFarm",
  industries: "refinery",
  insights: null,
  projects: null,
  contact: null,
  equipment: "monitoringStation",
};

// Equipment pages: replace with Selorin's own product photography as it becomes available.
const EQUIPMENT: Record<string, Key> = {
  "dust-monitoring-station": "dustStationHero",
  "air-quality-monitoring-station": "monitoringStation",
  "continuous-emissions-monitoring": "powerPlant",
  "voc-sampling-analysis": "refinery",
  "soil-sampling-equipment": "heroFields",
  "water-sediment-sampling-equipment": "river",
  "vapour-recovery-unit": "refinery",
  "dust-collection-systems": "openPitMine",
  "scrubbers-ventilation": "renewFactory",
};

const pick = (k: Key | null | undefined): Img | undefined => (k ? IMAGES[k] : undefined);

export const equipmentImage = (id: string): Img => IMAGES[EQUIPMENT[id] ?? "monitoringStation"];
// Extra views shown in the overview of an equipment page.
const EQUIPMENT_GALLERY: Record<string, Key[]> = {
  "dust-monitoring-station": ["dustStationSite", "dustStationFront"],
};
export const equipmentGallery = (id: string): Img[] => (EQUIPMENT_GALLERY[id] ?? []).map((k) => IMAGES[k]);
export const categoryImage = (id: string) => pick(CATEGORY[id]);
export const serviceImage = (id: string, category: string) => pick(id in SERVICE ? SERVICE[id] : CATEGORY[category]);
export const industryImage = (id: string) => pick(INDUSTRY[id]);
export const pageImage = (page: keyof typeof PAGE) => pick(PAGE[page]);
