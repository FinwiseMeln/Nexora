'use client';

import { Droplets, Wind, AlertCircle } from 'lucide-react';
import { useEffect, useState } from 'react';

const RU_WEATHER_CONDITIONS: Record<number, string> = {
  0: 'Ясно',
  1: 'Преимущественно ясно',
  2: 'Переменная облачность',
  3: 'Облачно',
  45: 'Туман',
  48: 'Туман с инеем',
  51: 'Слабая морось',
  53: 'Морось',
  55: 'Сильная морось',
  56: 'Ледяная морось',
  57: 'Сильная ледяная морось',
  61: 'Небольшой дождь',
  63: 'Дождь',
  65: 'Сильный дождь',
  66: 'Ледяной дождь',
  67: 'Сильный ледяной дождь',
  71: 'Небольшой снег',
  73: 'Снег',
  75: 'Сильный снег',
  77: 'Снежные зёрна',
  80: 'Слабый ливень',
  81: 'Ливень',
  82: 'Сильный ливень',
  85: 'Снегопад',
  86: 'Сильный снегопад',
  87: 'Сильный снегопад',
  95: 'Гроза',
  96: 'Гроза с градом',
  99: 'Гроза с сильным градом',
};

interface WeatherData {
  temperature: number;
  feelsLike?: number;
  condition: string;
  location: string;
  humidity: number;
  windSpeed: number;
  icon: string;
  temperatureUnit: string;
  windSpeedUnit: string;
}

const WeatherWidget = () => {
  const [data, setData] = useState<WeatherData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const updateWeather = async () => {
    const location = {
      latitude: 49.4444,
      longitude: 32.0598,
      city: 'Черкассы, Украина',
    };

    try {
      const res = await fetch('/api/weather', {
        method: 'POST',
        body: JSON.stringify({
          lat: location.latitude,
          lng: location.longitude,
          measureUnit:
            typeof window !== 'undefined'
              ? (localStorage.getItem('measureUnit') ?? 'Metric')
              : 'Metric',
        }),
      });

      if (!res.ok) {
        setError(true);
        setData(null);
        setLoading(false);
        return;
      }

      const payload = await res.json();

      if (
        !Number.isFinite(payload?.temperature) ||
        !Number.isFinite(payload?.humidity) ||
        !Number.isFinite(payload?.windSpeed)
      ) {
        setError(true);
        setData(null);
        setLoading(false);
        return;
      }

      setData({
        temperature: payload.temperature,
        feelsLike: Number.isFinite(payload.feelsLike)
          ? payload.feelsLike
          : undefined,
        condition: RU_WEATHER_CONDITIONS[payload.weatherCode] ?? 'Нет данных',
        location: location.city,
        humidity: payload.humidity,
        windSpeed: payload.windSpeed,
        icon: typeof payload.icon === 'string' ? payload.icon : '',
        temperatureUnit:
          typeof payload.temperatureUnit === 'string'
            ? payload.temperatureUnit
            : 'C',
        windSpeedUnit:
          typeof payload.windSpeedUnit === 'string'
            ? payload.windSpeedUnit
            : 'm/s',
      });
      setError(false);
    } catch {
      setError(true);
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    updateWeather();
    const intervalId = setInterval(updateWeather, 30 * 1000);
    return () => clearInterval(intervalId);
  }, []);

  return (
    <article
      data-testid="weather-widget"
      className="rounded-[20px] bg-vane-surface-container-lowest border border-vane-outline-variant p-4 shadow-sm flex flex-col justify-between gap-3 w-full min-w-0 overflow-hidden"
      style={{ minHeight: 116 }}
    >
      {loading ? (
        <div className="animate-pulse flex flex-col gap-3 w-full">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="w-10 h-10 rounded-2xl bg-vane-surface-container shrink-0" />
              <div className="flex flex-col gap-1.5 flex-1 min-w-0">
                <div className="h-4 w-32 max-w-full rounded bg-vane-surface-container" />
                <div className="h-3 w-24 max-w-full rounded bg-vane-surface-container" />
              </div>
            </div>
            <div className="h-7 w-16 rounded bg-vane-surface-container shrink-0" />
          </div>
          <div className="pt-2.5 border-t border-vane-outline-variant flex items-center justify-between gap-2">
            <div className="h-3 w-24 rounded bg-vane-surface-container" />
            <div className="h-3 w-20 rounded bg-vane-surface-container" />
          </div>
        </div>
      ) : error || !data ? (
        <div className="flex items-center justify-between gap-3 min-h-[84px]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-10 h-10 rounded-2xl bg-vane-surface-container text-vane-on-surface-muted flex items-center justify-center shrink-0">
              <AlertCircle size={18} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-[14px] font-medium text-vane-on-surface">
                Погода недоступна
              </p>
              <p className="text-[12px] text-vane-on-surface-muted">
                Не удалось получить данные для Черкасс
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              updateWeather();
            }}
            className="rounded-full bg-vane-surface-container-low border border-vane-outline-variant px-3 py-1.5 text-[12px] font-medium text-vane-on-surface hover:bg-vane-surface-container transition-colors duration-state-change shrink-0"
          >
            Повторить
          </button>
        </div>
      ) : (
        <>
          <div className="flex items-start justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <span className="w-11 h-11 rounded-2xl bg-vane-tertiary-container text-vane-on-tertiary-container flex items-center justify-center shrink-0">
                {data.icon ? (
                  <img
                    src={`/weather-ico/${data.icon}.svg`}
                    alt={data.condition}
                    className="h-8 w-8 object-contain"
                  />
                ) : (
                  <Wind size={18} aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <h3
                  className="font-headline text-[16px] leading-5 font-semibold text-vane-on-surface break-words"
                  title={data.location}
                >
                  {data.location}
                </h3>
                <p
                  className="text-[12px] leading-4 text-vane-on-surface-muted break-words mt-0.5"
                  title={data.condition}
                >
                  {data.condition}
                </p>
              </div>
            </div>
            <span className="font-headline text-[24px] sm:text-[26px] leading-8 font-semibold text-vane-on-surface tabular-nums shrink-0">
              {data.temperature.toLocaleString('ru-RU')}°{data.temperatureUnit}
            </span>
          </div>

          {Number.isFinite(data.feelsLike) && (
            <p className="text-[12px] leading-4 text-vane-on-surface-muted tabular-nums break-words">
              Ощущается как {data.feelsLike!.toLocaleString('ru-RU')}°
              {data.temperatureUnit}
            </p>
          )}

          <div className="pt-2.5 border-t border-vane-outline-variant flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px] text-vane-on-surface-muted tabular-nums">
            <span className="inline-flex items-center gap-1 min-w-0">
              <Wind size={14} aria-hidden="true" className="shrink-0" />
              <span>
                {data.windSpeed.toLocaleString('ru-RU', {
                  maximumFractionDigits: 1,
                })}
                {data.windSpeedUnit === 'mph' ? ' миль/ч' : ' м/с'}
              </span>
            </span>
            <span className="inline-flex items-center gap-1 min-w-0">
              <Droplets size={14} aria-hidden="true" className="shrink-0" />
              <span>Влажность {data.humidity}%</span>
            </span>
            <span className="text-vane-secondary font-medium">Сейчас</span>
          </div>
        </>
      )}
    </article>
  );
};

export default WeatherWidget;
