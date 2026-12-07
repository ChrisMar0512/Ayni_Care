const LIMA_TZ = 'America/Lima';

export interface LimaDateTimeParts {
  timeStr: string; // HH:mm (24h, 00-23)
  dateStr: string; // YYYY-MM-DD
  hour: number;
  minute: number;
}

/**
 * Obtiene fecha y hora actuales en zona horaria America/Lima (UTC-5, sin horario de verano).
 */
export const getLimaDateTimeParts = (date: Date = new Date()): LimaDateTimeParts => {
  const timeFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: LIMA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

  const dateFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: LIMA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  const timeStr = timeFormatter.format(date);
  const dateStr = dateFormatter.format(date);
  const [hourStr, minStr] = timeStr.split(':');

  return {
    timeStr,
    dateStr,
    hour: parseInt(hourStr, 10),
    minute: parseInt(minStr, 10),
  };
};

/**
 * Devuelve el instante UTC correspondiente a las 00:00:00 en Lima de hace `daysAgo` días.
 */
export const getLimaDayStartUtc = (daysAgo: number = 0, referenceDate: Date = new Date()): Date => {
  const shifted = new Date(referenceDate.getTime() - daysAgo * 24 * 60 * 60 * 1000);
  const { dateStr } = getLimaDateTimeParts(shifted);
  return new Date(`${dateStr}T00:00:00.000-05:00`);
};

/**
 * Formatea una hora en formato legible para Perú (America/Lima).
 */
export const formatLimaTime = (date: Date | string): string =>
  new Date(date).toLocaleTimeString('es-PE', {
    timeZone: LIMA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

/**
 * Formatea una fecha en español peruano (America/Lima).
 */
export const formatLimaDate = (date: Date | string = new Date()): string =>
  new Date(date).toLocaleDateString('es-PE', {
    timeZone: LIMA_TZ,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
