# animus-subject-openmeteo-forecasts

Animus subject backend for Open-Meteo weather forecasts.

The plugin queries the Open-Meteo forecast API, maps daily forecasts into Animus subjects, and supports local filtering by status, assignee, labels, and update time.

## Configuration

All settings are optional.

| Environment variable | Description |
| --- | --- |
| `OPENMETEO_LATITUDE` | Latitude. Defaults to `37.7749`. |
| `OPENMETEO_LONGITUDE` | Longitude. Defaults to `-122.4194`. |
| `OPENMETEO_LOCATION_LABEL` | Human-readable location label. |
| `OPENMETEO_TIMEZONE` | Timezone. Defaults to `auto`. |
| `OPENMETEO_TEMPERATURE_UNIT` | Temperature unit. Defaults to `celsius`. |
| `OPENMETEO_FORECAST_DAYS` | Forecast days, 1-16. Defaults to `3`. |
| `OPENMETEO_API_URL` | API base URL. Defaults to `https://api.open-meteo.com/v1`. |
| `OPENMETEO_LOCAL_QUERY` | Local text query applied after fetch. |
| `OPENMETEO_LIMIT` | Maximum forecasts to return, 1-16. Defaults to forecast days. |

## Development

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run manifest
```

## Install

```bash
animus plugin install launchapp-dev/animus-subject-openmeteo-forecasts
```
