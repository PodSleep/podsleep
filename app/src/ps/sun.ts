// Sunrise, noon and sunset for the phone's time zone, so the room on Home can follow the real light.
// NOAA's simple solar equations; good to a few minutes, which is plenty for picking a scene.

/** A representative city for each time zone PodSleep knows (latitude, longitude). */
const PLACES: Record<string, [number, number]> = {
  'Pacific/Honolulu': [21.31, -157.86],
  'America/Anchorage': [61.22, -149.9],
  'America/Los_Angeles': [34.05, -118.24],
  'America/Vancouver': [49.28, -123.12],
  'America/Denver': [39.74, -104.99],
  'America/Phoenix': [33.45, -112.07],
  'America/Chicago': [41.88, -87.63],
  'America/New_York': [40.71, -74.01],
  'America/Toronto': [43.65, -79.38],
  'America/Sao_Paulo': [-23.55, -46.63],
  'Atlantic/Reykjavik': [64.15, -21.94],
  'Europe/London': [51.51, -0.13],
  'Europe/Dublin': [53.35, -6.26],
  'Europe/Paris': [48.86, 2.35],
  'Europe/Berlin': [52.52, 13.4],
  'Europe/Amsterdam': [52.37, 4.9],
  'Europe/Madrid': [40.42, -3.7],
  'Europe/Rome': [41.9, 12.5],
  'Europe/Stockholm': [59.33, 18.07],
  'Europe/Moscow': [55.76, 37.62],
  'Africa/Lagos': [6.52, 3.38],
  'Africa/Johannesburg': [-26.2, 28.05],
  'Asia/Dubai': [25.2, 55.27],
  'Asia/Kolkata': [22.57, 88.36],
  'Asia/Singapore': [1.35, 103.82],
  'Asia/Shanghai': [31.23, 121.47],
  'Asia/Hong_Kong': [22.32, 114.17],
  'Asia/Tokyo': [35.68, 139.69],
  'Australia/Perth': [-31.95, 115.86],
  'Australia/Darwin': [-12.46, 130.84],
  'Australia/Adelaide': [-34.93, 138.6],
  'Australia/Brisbane': [-27.47, 153.03],
  'Australia/Sydney': [-33.87, 151.21],
  'Australia/Melbourne': [-37.81, 144.96],
  'Australia/Hobart': [-42.88, 147.33],
  'Pacific/Auckland': [-36.85, 174.76],
};

const RAD = Math.PI / 180;

const solar = (d: Date, lat: number, lon: number) => {
  const y = d.getFullYear();
  const m = d.getMonth();
  const day = d.getDate();
  const doy = Math.round((Date.UTC(y, m, day) - Date.UTC(y, 0, 0)) / 86_400_000);
  const g = (2 * Math.PI / 365) * (doy - 1);
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g)
    + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const cosH = (Math.cos(90.833 * RAD) - Math.sin(lat * RAD) * Math.sin(decl)) / (Math.cos(lat * RAD) * Math.cos(decl));
  const half = Math.acos(Math.min(1, Math.max(-1, cosH))) / RAD * 4; // minutes either side of noon
  const noon = 720 - 4 * lon - eqTime; // minutes after midnight UTC
  const at = (min: number) => new Date(Date.UTC(y, m, day) + min * 60_000);
  return { sunrise: at(noon - half), noon: at(noon), sunset: at(noon + half) };
};

/** Today's sun times where the phone is. Falls back to 6 am / noon / 7 pm in a zone PodSleep doesn't know. */
export const sunTimes = (now = new Date()): { sunrise: Date; noon: Date; sunset: Date; place?: string } => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const place = PLACES[zone];
  if (place) return { ...solar(now, place[0], place[1]), place: zone.split('/').pop()?.replace(/_/g, ' ') };
  const hour = (h: number) => {
    const d = new Date(now);
    d.setHours(h, 0, 0, 0);
    return d;
  };
  return { sunrise: hour(6), noon: hour(12), sunset: hour(19) };
};
