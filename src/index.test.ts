import { describe, expect, it } from "vitest";
import {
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
} from "./index";

const config = {
  apiUrl: "https://api.open-meteo.com/v1",
  latitude: 37.7749,
  longitude: -122.4194,
  locationLabel: "San Francisco",
  timezone: "auto",
  temperatureUnit: "celsius",
  forecastDays: 2,
  limit: 2,
};

const response = {
  latitude: 37.763283,
  longitude: -122.41286,
  timezone: "America/Los_Angeles",
  timezone_abbreviation: "PDT",
  current: { time: "2026-05-29T10:30", temperature_2m: 13.2, weather_code: 3 },
  current_units: { temperature_2m: "°C" },
  daily: {
    time: ["2026-05-29", "2026-05-30"],
    weather_code: [3, 61],
    temperature_2m_max: [15.5, 20.2],
    temperature_2m_min: [11, 9.7],
    precipitation_sum: [0, 12],
    precipitation_probability_max: [10, 80],
    wind_speed_10m_max: [20, 30],
  },
  daily_units: { temperature_2m_max: "°C", temperature_2m_min: "°C", precipitation_sum: "mm" },
};

describe("Open-Meteo forecast helpers", () => {
  it("builds ids", () => {
    expect(forecastSubjectId("2026-05-29")).toBe("openmeteo.forecast:2026-05-29");
    expect(parseForecastSubjectId("openmeteo.forecast:2026-05-29")).toBe("2026-05-29");
    expect(() => parseForecastSubjectId("openmeteo.forecast:bad")).toThrow(/expected id/);
  });

  it("maps records to subjects", () => {
    const record = recordsFromResponse(response)[0]!;
    const subject = subjectFromRecord(config, record, "2026-05-29T17:00:00Z");
    expect(subject.id).toBe("openmeteo.forecast:2026-05-29");
    expect(subject.kind).toBe("openmeteo.forecast");
    expect(subject.title).toBe("2026-05-29 forecast for San Francisco");
    expect(subject.status).toBe("ready");
    expect(subject.native_status).toBe("cloudy");
    expect(subject.assignee).toBe("America/Los_Angeles");
    expect(subject.custom?.latitude).toBe(37.763283);
  });

  it("extracts weather status and priority", () => {
    const records = recordsFromResponse(response);
    expect(titleFromRecord(config, records[1]!)).toBe("2026-05-30 forecast for San Francisco");
    expect(weatherCodeLabel(0)).toBe("clear");
    expect(weatherCodeLabel(61)).toBe("rain");
    expect(statusFromRecord(records[1]!)).toBe("in-progress");
    expect(priorityFromRecord(records[1]!)).toBe(2);
    expect(statusFromRecord({ ...records[1]!, weatherCode: 95 })).toBe("blocked");
  });

  it("labels and filters records", () => {
    const record = recordsFromResponse(response)[0]!;
    expect(labelsFromRecord(config, record)).toEqual([
      "openmeteo",
      "forecast",
      "cloudy",
      "timezone:America/Los_Angeles",
      "date:2026-05-29",
      "location:San Francisco",
    ]);
    expect(matchesConfiguredFilters({ ...config, localQuery: "cloudy" }, record)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, localQuery: "does-not-match" }, record)).toBe(false);
    expect(matchesFilters(config, record, { labels_all: ["openmeteo", "forecast"] })).toBe(true);
  });

  it("normalizes forecast dates", () => {
    expect(dateToIso("2026-05-29")).toBe("2026-05-29T00:00:00.000Z");
  });
});
