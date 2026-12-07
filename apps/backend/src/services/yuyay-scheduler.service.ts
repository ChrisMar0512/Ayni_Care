import { prisma } from '../prisma/client';
import { dispatchOutboundCall, handleMissedCallAttempt } from './yuyay-call.service';
import { runDailyNightReportJob } from './yuyay-report.service';
import { getLimaDateTimeParts, getLimaDayStartUtc, LimaDateTimeParts } from '../utils/lima-time';

let lastNightlyReportDate: string | null = null;
let schedulerInterval: NodeJS.Timeout | null = null;

/**
 * Obtiene la hora actual formateada en Lima (HH:mm) y la fecha (YYYY-MM-DD)
 */
export const getLimaCurrentTime = (): LimaDateTimeParts => getLimaDateTimeParts();

/**
 * Convierte una hora "HH:mm" a minutos desde las 00:00.
 */
const parseMinutesOfDay = (hhmm: string): number | null => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
};

/**
 * Reinicia al estado 'pending' las llamadas completadas o fallidas de días anteriores en hora de Lima,
 * permitiendo que la programación diaria vuelva a ejecutarse cada día de forma autónoma.
 */
export const resetPastDayScheduledCalls = async (): Promise<number> => {
  try {
    const todayStartLima = getLimaDayStartUtc(0);
    const result = await prisma.scheduledCall.updateMany({
      where: {
        status: { in: ['completed', 'failed', 'no_answer', 'calling'] },
        OR: [
          { lastCallAt: { lt: todayStartLima } },
          { AND: [{ lastCallAt: null }, { updatedAt: { lt: todayStartLima } }] },
        ],
      },
      data: {
        status: 'pending',
        retryCount: 0,
      },
    });

    if (result.count > 0) {
      console.log(`[Yuyay Scheduler] 🔄 ${result.count} llamada(s) diarias reiniciadas para hoy (Lima).`);
    }
    return result.count;
  } catch (err: any) {
    console.warn('[Yuyay Scheduler] Aviso al reiniciar llamadas del día:', err.message || err);
    return 0;
  }
};

/**
 * 1. Procesa llamadas programadas para la hora actual (con ventana de gracia de 5 min ante reinicios).
 */
export const processDueScheduledCalls = async (): Promise<number> => {
  try {
    const { hour, minute } = getLimaDateTimeParts();
    const nowMinutes = hour * 60 + minute;
    const todayStartLima = getLimaDayStartUtc(0);

    const pendingCalls = await prisma.scheduledCall.findMany({
      where: {
        status: 'pending',
      },
      include: {
        elderly: true,
      },
    });

    let triggeredCount = 0;
    for (const call of pendingCalls) {
      if (!call.elderly.phone) continue;

      // Respetar rechazo explícito de consentimiento (Ley N.° 29733)
      if (!call.elderly.consentVerbal && call.elderly.consentDate !== null) {
        continue;
      }

      // Evitar doble disparo en el mismo día en Lima
      if (call.lastCallAt && call.lastCallAt >= todayStartLima) {
        continue;
      }

      const scheduledMinutes = parseMinutesOfDay(call.scheduledTime);
      if (scheduledMinutes === null) continue;

      // Ventana de 0 a 5 minutos después de la hora programada
      const diffMinutes = nowMinutes - scheduledMinutes;
      if (diffMinutes < 0 || diffMinutes > 5) continue;

      const needsInduction = !call.elderly.consentVerbal && call.elderly.consentDate === null;

      try {
        await dispatchOutboundCall({
          elderlyId: call.elderlyId,
          scheduledCallId: call.id,
          timeSlot: (call.timeSlot as 'mañana' | 'tarde' | 'noche') || 'mañana',
          isInduction: needsInduction,
        });
        triggeredCount++;
      } catch (err: any) {
        console.error(`[Yuyay Scheduler] Error llamando a ${call.elderly.name}:`, err.message);
      }
    }

    return triggeredCount;
  } catch (dbErr: any) {
    console.warn('[Yuyay Scheduler] Aviso al buscar llamadas pendientes:', dbErr.message || dbErr);
    return 0;
  }
};

/**
 * 2. Procesa reintentos espaciados (a los 15 y 30 minutos), llamadas colgadas sin webhook y protocolo de 3er intento.
 */
export const processRetriesAndMissedCalls = async (): Promise<number> => {
  try {
    const now = new Date();

    const activeOrMissedCalls = await prisma.scheduledCall.findMany({
      where: {
        status: { in: ['no_answer', 'calling'] },
        retryCount: { lt: 3 },
      },
    });

    let retryTriggered = 0;

    for (const call of activeOrMissedCalls) {
      if (!call.lastCallAt) continue;

      const elapsedMs = now.getTime() - new Date(call.lastCallAt).getTime();
      const elapsedMinutes = Math.floor(elapsedMs / (60 * 1000));

      // Si una llamada quedó en 'calling' por más de 10 minutos sin recibir webhook, registrarla como intento fallido
      if (call.status === 'calling') {
        if (elapsedMinutes >= 10) {
          await handleMissedCallAttempt(call.id);
        }
        continue;
      }

      // Reintentos espaciados: 15 minutos después del intento 1, y 30 minutos después del intento 2
      const shouldRetry =
        (call.retryCount === 1 && elapsedMinutes >= 15) ||
        (call.retryCount === 2 && elapsedMinutes >= 30);

      if (shouldRetry) {
        try {
          console.log(`[Yuyay Scheduler] 🔁 Ejecutando reintento #${call.retryCount + 1} para llamada ${call.id}`);
          await dispatchOutboundCall({
            elderlyId: call.elderlyId,
            scheduledCallId: call.id,
            timeSlot: (call.timeSlot as 'mañana' | 'tarde' | 'noche') || 'mañana',
            isInduction: false,
          });
          retryTriggered++;
        } catch (err: any) {
          console.error('[Yuyay Scheduler] Error en reintento:', err.message);
        }
      }
    }

    return retryTriggered;
  } catch (dbErr: any) {
    console.warn('[Yuyay Scheduler] Aviso al verificar reintentos:', dbErr.message || dbErr);
    return 0;
  }
};

/**
 * 3. Dispara automáticamente el reporte consolidado nocturno a las 20:30 (hora de Lima)
 */
export const processNightlyConsolidatedReport = async (): Promise<boolean> => {
  try {
    const { hour, minute, dateStr } = getLimaDateTimeParts();

    // Ventana de las 20:30 (8:30 PM) a las 20:35
    const isNightlyWindow = hour === 20 && minute >= 30 && minute <= 35;

    if (isNightlyWindow && lastNightlyReportDate !== dateStr) {
      console.log('[Yuyay Scheduler] 🌙 Ejecutando reporte nocturno oficial a las 20:30...');
      lastNightlyReportDate = dateStr;
      await runDailyNightReportJob();
      return true;
    }

    return false;
  } catch (err: any) {
    console.warn('[Yuyay Scheduler] Aviso al procesar reporte nocturno:', err.message || err);
    return false;
  }
};

/**
 * 4. Ciclo completo de supervisión del Scheduler
 * Puede invocarse mediante cron externo (Vercel Cron, Railway) o internamente.
 */
export const runSchedulerCycle = async () => {
  const { timeStr, dateStr } = getLimaDateTimeParts();

  const resetCount = await resetPastDayScheduledCalls();
  const dueCalls = await processDueScheduledCalls();
  const retries = await processRetriesAndMissedCalls();
  const nightlyReportSent = await processNightlyConsolidatedReport();

  return {
    status: 'ok',
    currentTimeLima: timeStr,
    currentDateLima: dateStr,
    resetCount,
    dueCallsTriggered: dueCalls,
    retriesTriggered: retries,
    nightlyReportSent,
  };
};

/**
 * 5. Inicializador del worker de background para servidores persistentes (Railway / Node local)
 */
export const initYuyayBackgroundWorker = () => {
  if (process.env.VERCEL) {
    console.log('[Yuyay Scheduler] Entorno Serverless (Vercel) detectado: el worker continuo se delega al Cron HTTP.');
    return;
  }

  if (schedulerInterval) {
    clearInterval(schedulerInterval);
  }

  console.log('[Yuyay Scheduler] ⏰ Worker autónomo de Yuyay iniciado (revisión cada 60s en hora de Lima).');

  schedulerInterval = setInterval(async () => {
    try {
      await runSchedulerCycle();
    } catch (err: any) {
      console.error('[Yuyay Scheduler Worker] Error en ciclo:', err.message || err);
    }
  }, 60 * 1000);
};
