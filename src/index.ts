import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-openmeteo-forecasts";
const VERSION = "0.1.0";
const SUBJECT_KIND = "openmeteo.forecast";
const DEFAULT_API_URL = "https://api.open-meteo.com/v1";
const DEFAULT_LATITUDE = 37.7749;
const DEFAULT_LONGITUDE = -122.4194;
const DEFAULT_TIMEZONE = "auto";
const DEFAULT_TEMPERATURE_UNIT = "celsius";

interface Config {
  apiUrl: string;
  latitude: number;
  longitude: number;
  locationLabel?: string;
  timezone: string;
  temperatureUnit: string;
  forecastDays: number;
  localQuery?: string;
  limit: number;
}

interface OpenMeteoResponse {
  latitude?: number;
  longitude?: number;
  timezone?: string;
  timezone_abbreviation?: string;
  generationtime_ms?: number;
  utc_offset_seconds?: number;
  current?: Record<string, unknown>;
  current_units?: Record<string, string>;
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_sum?: number[];
    precipitation_probability_max?: number[];
    wind_speed_10m_max?: number[];
  };
  daily_units?: Record<string, string>;
}

interface ForecastRecord {
  date: string;
  weatherCode?: number;
  temperatureMax?: number;
  temperatureMin?: number;
  precipitationSum?: number;
  precipitationProbabilityMax?: number;
  windSpeedMax?: number;
  source: OpenMeteoResponse;
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  return (raw ?? fallback).replace(/\/+$/, "");
}

function readNumber(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : fallback;
}

function readPositiveInt(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(value, max);
}

function readConfig(): Config {
  const forecastDays = readPositiveInt(optionalEnv("OPENMETEO_FORECAST_DAYS"), 3, 16);
  return {
    apiUrl: normalizeBaseUrl(optionalEnv("OPENMETEO_API_URL"), DEFAULT_API_URL),
    latitude: readNumber(optionalEnv("OPENMETEO_LATITUDE"), DEFAULT_LATITUDE),
    longitude: readNumber(optionalEnv("OPENMETEO_LONGITUDE"), DEFAULT_LONGITUDE),
    locationLabel: optionalEnv("OPENMETEO_LOCATION_LABEL"),
    timezone: optionalEnv("OPENMETEO_TIMEZONE") ?? DEFAULT_TIMEZONE,
    temperatureUnit: optionalEnv("OPENMETEO_TEMPERATURE_UNIT") ?? DEFAULT_TEMPERATURE_UNIT,
    forecastDays,
    localQuery: optionalEnv("OPENMETEO_LOCAL_QUERY"),
    limit: readPositiveInt(optionalEnv("OPENMETEO_LIMIT"), forecastDays, 16),
  };
}

function encodePart(value: string): string {
  return encodeURIComponent(value);
}

function decodePart(value: string): string {
  return decodeURIComponent(value);
}

function forecastSubjectId(date: string): string {
  return `${SUBJECT_KIND}:${encodePart(date)}`;
}

function parseForecastSubjectId(id: string): string {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  const date = decodePart(raw).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`expected id '${SUBJECT_KIND}:<yyyy-mm-dd>', got '${id}'`);
  return date;
}

function weatherCodeLabel(code: number | undefined): string {
  if (code === undefined) return "unknown";
  if (code === 0) return "clear";
  if ([1, 2, 3].includes(code)) return "cloudy";
  if ([45, 48].includes(code)) return "fog";
  if (code >= 51 && code <= 57) return "drizzle";
  if (code >= 61 && code <= 67) return "rain";
  if (code >= 71 && code <= 77) return "snow";
  if (code >= 80 && code <= 82) return "showers";
  if (code >= 85 && code <= 86) return "snow-showers";
  if (code >= 95) return "thunderstorm";
  return `code-${code}`;
}

function statusFromRecord(record: ForecastRecord): SubjectStatus {
  const code = record.weatherCode ?? 0;
  if (code >= 95 || (record.windSpeedMax ?? 0) >= 60) return "blocked";
  if (code >= 51 || (record.precipitationSum ?? 0) > 0 || (record.precipitationProbabilityMax ?? 0) >= 50) return "in-progress";
  return "ready";
}

function priorityFromRecord(record: ForecastRecord): number {
  const code = record.weatherCode ?? 0;
  if (code >= 95 || (record.windSpeedMax ?? 0) >= 60 || (record.temperatureMax ?? 0) >= 38 || (record.temperatureMin ?? 10) <= -10) return 1;
  if (code >= 61 || (record.precipitationSum ?? 0) >= 10 || (record.precipitationProbabilityMax ?? 0) >= 70) return 2;
  return 3;
}

function locationLabel(config: Config): string {
  return config.locationLabel ?? `${config.latitude},${config.longitude}`;
}

function titleFromRecord(config: Config, record: ForecastRecord): string {
  return `${record.date} forecast for ${locationLabel(config)}`;
}

function dateToIso(date: string): string {
  return `${date}T00:00:00.000Z`;
}

function labelsFromRecord(config: Config, record: ForecastRecord): string[] {
  const labels = new Set<string>(["openmeteo", "forecast", weatherCodeLabel(record.weatherCode), `timezone:${record.source.timezone ?? config.timezone}`, `date:${record.date}`]);
  if (config.locationLabel) labels.add(`location:${config.locationLabel}`);
  if ((record.precipitationSum ?? 0) > 0) labels.add("precipitation");
  if ((record.precipitationProbabilityMax ?? 0) >= 50) labels.add("precipitation-likely");
  return [...labels];
}

function subjectFromRecord(config: Config, record: ForecastRecord, fetchedAt = new Date().toISOString()): Subject {
  const unit = record.source.daily_units?.temperature_2m_max ?? (config.temperatureUnit === "fahrenheit" ? "°F" : "°C");
  const precipitationUnit = record.source.daily_units?.precipitation_sum ?? "mm";
  return {
    id: forecastSubjectId(record.date),
    kind: SUBJECT_KIND,
    title: titleFromRecord(config, record),
    description: `${weatherCodeLabel(record.weatherCode)} high ${record.temperatureMax ?? "?"}${unit} low ${record.temperatureMin ?? "?"}${unit} precipitation ${record.precipitationSum ?? 0}${precipitationUnit}`,
    status: statusFromRecord(record),
    created_at: dateToIso(record.date),
    updated_at: fetchedAt,
    labels: labelsFromRecord(config, record),
    assignee: record.source.timezone ?? config.timezone,
    url: "https://open-meteo.com/",
    native_status: weatherCodeLabel(record.weatherCode),
    priority: priorityFromRecord(record),
    custom: {
      date: record.date,
      location_label: config.locationLabel,
      latitude: record.source.latitude ?? config.latitude,
      longitude: record.source.longitude ?? config.longitude,
      timezone: record.source.timezone,
      timezone_abbreviation: record.source.timezone_abbreviation,
      weather_code: record.weatherCode,
      weather: weatherCodeLabel(record.weatherCode),
      temperature_2m_max: record.temperatureMax,
      temperature_2m_min: record.temperatureMin,
      precipitation_sum: record.precipitationSum,
      precipitation_probability_max: record.precipitationProbabilityMax,
      wind_speed_10m_max: record.windSpeedMax,
      daily_units: record.source.daily_units,
      current: record.source.current,
      current_units: record.source.current_units,
      raw: record.source,
    },
  };
}

function recordsFromResponse(response: OpenMeteoResponse): ForecastRecord[] {
  const dates = response.daily?.time ?? [];
  return dates.map((date, index) => ({
    date,
    weatherCode: response.daily?.weather_code?.[index],
    temperatureMax: response.daily?.temperature_2m_max?.[index],
    temperatureMin: response.daily?.temperature_2m_min?.[index],
    precipitationSum: response.daily?.precipitation_sum?.[index],
    precipitationProbabilityMax: response.daily?.precipitation_probability_max?.[index],
    windSpeedMax: response.daily?.wind_speed_10m_max?.[index],
    source: response,
  }));
}

function matchesConfiguredFilters(config: Config, record: ForecastRecord): boolean {
  if (!config.localQuery) return true;
  const needle = config.localQuery.toLowerCase();
  const haystack = [
    record.date,
    weatherCodeLabel(record.weatherCode),
    config.locationLabel,
    record.source.timezone,
    record.weatherCode,
    record.temperatureMax,
    record.temperatureMin,
    record.precipitationSum,
  ].join(" ").toLowerCase();
  return haystack.includes(needle);
}

function matchesFilters(config: Config, record: ForecastRecord, params: SubjectListParams): boolean {
  if (!record.date || !matchesConfiguredFilters(config, record)) return false;
  const subject = subjectFromRecord(config, record);
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

class OpenMeteoForecastsClient {
  constructor(private readonly config: Config) {}

  async requestJson<T>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
    const url = new URL(`${this.config.apiUrl}${path}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME}; mailto:opensource@launchapp.dev)`,
      },
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Open-Meteo API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    return JSON.parse(text) as T;
  }

  async list(): Promise<ForecastRecord[]> {
    const response = await this.requestJson<OpenMeteoResponse>("/forecast", {
      latitude: this.config.latitude,
      longitude: this.config.longitude,
      current: "temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max",
      forecast_days: this.config.forecastDays,
      timezone: this.config.timezone,
      temperature_unit: this.config.temperatureUnit,
    });
    return recordsFromResponse(response).slice(0, this.config.limit);
  }

  async get(date: string): Promise<ForecastRecord> {
    const record = (await this.list()).find((candidate) => candidate.date === date);
    if (!record) throw new Error(`Open-Meteo forecast not found: ${date}`);
    return record;
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: OpenMeteoForecastsClient; config: Config } | null = null;
  const runtime = (): { client: OpenMeteoForecastsClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new OpenMeteoForecastsClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const records = await client.list();
      return {
        subjects: records.filter((record) => matchesFilters(config, record, params)).map((record) => subjectFromRecord(config, record)),
        next_cursor: null,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      return subjectFromRecord(config, await client.get(parseForecastSubjectId(params.id)));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: false,
        native_status_values: ["clear", "cloudy", "fog", "drizzle", "rain", "snow", "showers", "snow-showers", "thunderstorm", "unknown"],
        status_dispatch_hints: [
          { native_status: "thunderstorm", status: "blocked" },
          { native_status: "rain", status: "in-progress" },
          { native_status: "clear", status: "ready" },
        ],
        custom_fields: ["date", "location_label", "latitude", "longitude", "timezone", "timezone_abbreviation", "weather_code", "weather", "temperature_2m_max", "temperature_2m_min", "precipitation_sum", "precipitation_probability_max", "wind_speed_10m_max", "daily_units", "current", "current_units", "raw"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export {
  OpenMeteoForecastsClient,
  dateToIso,
  forecastSubjectId,
  labelsFromRecord,
  matchesConfiguredFilters,
  matchesFilters,
  parseForecastSubjectId,
  priorityFromRecord,
  recordsFromResponse,
  statusFromRecord,
  subjectFromRecord,
  titleFromRecord,
  weatherCodeLabel,
};

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "Open-Meteo weather forecasts subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "OPENMETEO_LATITUDE", description: `Optional latitude. Defaults to ${DEFAULT_LATITUDE}.`, required: false },
    { name: "OPENMETEO_LONGITUDE", description: `Optional longitude. Defaults to ${DEFAULT_LONGITUDE}.`, required: false },
    { name: "OPENMETEO_LOCATION_LABEL", description: "Optional human-readable location label.", required: false },
    { name: "OPENMETEO_TIMEZONE", description: `Optional timezone. Defaults to ${DEFAULT_TIMEZONE}.`, required: false },
    { name: "OPENMETEO_TEMPERATURE_UNIT", description: `Optional temperature unit. Defaults to ${DEFAULT_TEMPERATURE_UNIT}.`, required: false },
    { name: "OPENMETEO_FORECAST_DAYS", description: "Optional forecast days from 1 to 16. Defaults to 3.", required: false },
    { name: "OPENMETEO_API_URL", description: `Optional Open-Meteo API base URL. Defaults to ${DEFAULT_API_URL}.`, required: false },
    { name: "OPENMETEO_LOCAL_QUERY", description: "Optional local text query applied to forecasts after fetch.", required: false },
    { name: "OPENMETEO_LIMIT", description: "Optional maximum forecast count from 1 to 16. Defaults to forecast days.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
