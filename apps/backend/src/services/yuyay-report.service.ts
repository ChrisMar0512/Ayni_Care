import { prisma } from '../prisma/client';
import { sendMetaWhatsAppMessage } from './meta-whatsapp.service';
import { formatLimaDate, formatLimaTime, getLimaDayStartUtc } from '../utils/lima-time';

interface ConfirmedMedEntry {
  name?: string;
  taken?: boolean;
  reason?: string | null;
}

const IGNORED_SYMPTOMS = new Set([
  'ninguno',
  'ninguna',
  'sin síntomas reportados',
  'sin sintomas reportados',
  'revisión requerida',
]);

/**
 * Calcula la adherencia semanal real a partir de los CallLogs de los últimos 7 días en Lima.
 */
const calculateWeeklyAdherenceText = (
  weeklyLogs: Array<{ status: string; medsConfirmed: unknown }>
): string => {
  if (weeklyLogs.length === 0) return 'Sin registros previos';

  let totalMeds = 0;
  let takenMeds = 0;

  for (const log of weeklyLogs) {
    const meds = Array.isArray(log.medsConfirmed) ? (log.medsConfirmed as ConfirmedMedEntry[]) : [];
    for (const med of meds) {
      totalMeds += 1;
      if (med.taken) takenMeds += 1;
    }
  }

  if (totalMeds > 0) {
    const pct = Math.round((takenMeds / totalMeds) * 100);
    return `${pct}% (${takenMeds}/${totalMeds} tomas confirmadas)`;
  }

  const answered = weeklyLogs.filter((l) => l.status === 'answered' || l.status === 'completed').length;
  const pct = Math.round((answered / weeklyLogs.length) * 100);
  return `${pct}% (${answered}/${weeklyLogs.length} llamadas contestadas)`;
};

/**
 * Genera y envía el reporte diario consolidado (20:30 hrs Lima) al WhatsApp del hijo cuidador.
 */
export const sendDailyNightReportForFamily = async (familyId: string): Promise<boolean> => {
  const todayStartLima = getLimaDayStartUtc(0);
  const weekStartLima = getLimaDayStartUtc(6);

  const family = await prisma.family.findUnique({
    where: { id: familyId },
    include: {
      elderly: {
        include: {
          callLogs: {
            where: {
              createdAt: {
                gte: weekStartLima,
              },
            },
            orderBy: { createdAt: 'asc' },
          },
        },
      },
      members: {
        where: {
          isActive: true,
          phone: { not: null },
          role: 'primary_caregiver',
        },
      },
    },
  });

  if (!family || !family.elderly || family.members.length === 0) {
    console.warn(`[Yuyay Report] Familia ${familyId} sin datos completos o cuidador con teléfono.`);
    return false;
  }

  const senior = family.elderly;
  const caregiver = family.members[0];
  const weeklyLogs = senior.callLogs || [];
  const todayCalls = weeklyLogs.filter((call) => call.createdAt >= todayStartLima);

  const confirmedMeds: string[] = [];
  const missedMeds: string[] = [];
  const symptomList: string[] = [];
  let reportedMood = 'Sin registro hoy';

  for (const call of todayCalls) {
    if (call.mood && call.mood !== 'No determinado') {
      reportedMood = call.mood;
    }

    if (call.symptoms && !IGNORED_SYMPTOMS.has(call.symptoms.trim().toLowerCase())) {
      symptomList.push(call.symptoms.trim());
    }

    const meds = Array.isArray(call.medsConfirmed) ? (call.medsConfirmed as ConfirmedMedEntry[]) : [];
    const timeStr = formatLimaTime(call.createdAt);

    for (const med of meds) {
      if (med.taken) {
        confirmedMeds.push(`✅ ${timeStr} — *${med.name}* (Confirmado)`);
      } else {
        missedMeds.push(`⚠️ ${timeStr} — *${med.name}* (${med.reason || 'No tomada'})`);
      }
    }
  }

  const reportedSymptoms = symptomList.length > 0 ? Array.from(new Set(symptomList)).join('; ') : 'Sin molestias reportadas';
  const adherenceSummary = calculateWeeklyAdherenceText(weeklyLogs);
  const dateStr = formatLimaDate(new Date());

  const reportText =
    `🌿 *Reporte Nocturno Yuyay — ${senior.name}*\n` +
    `📅 _${dateStr}_\n\n` +
    `💊 *Supervisión de Medicamentos:*\n` +
    (confirmedMeds.length > 0 ? confirmedMeds.join('\n') + '\n' : '• Sin tomas confirmadas hoy.\n') +
    (missedMeds.length > 0 ? '\n*Tomas pendientes/omitidas:*\n' + missedMeds.join('\n') + '\n' : '') +
    `\n😊 *Estado de ánimo:* ${reportedMood}\n` +
    `🩺 *Bienestar físico:* ${reportedSymptoms}\n` +
    `📞 *Llamadas registradas hoy:* ${todayCalls.length}\n\n` +
    `📊 *Adherencia últimos 7 días:* ${adherenceSummary}\n\n` +
    `_Yuyay: Cuidando a quienes cuidaron de ti._`;

  if (caregiver.phone) {
    const cleanPhone = caregiver.phone.replace(/\D/g, '');
    try {
      await sendMetaWhatsAppMessage({
        to: cleanPhone,
        text: reportText,
      });
      console.log(`[Yuyay Report] 📋 Reporte nocturno enviado a ${caregiver.name} (${cleanPhone})`);
      return true;
    } catch (err: any) {
      console.error(`[Yuyay Report] Error enviando reporte a ${cleanPhone}:`, err.message || err);
      return false;
    }
  }

  return false;
};

/**
 * Recorre todas las familias activas y dispara el reporte diario consolidado a las 20:30
 */
export const runDailyNightReportJob = async (): Promise<{ totalSent: number }> => {
  console.log('[Yuyay Report] 🌙 Iniciando corrida de reportes nocturnos para todas las familias...');
  const families = await prisma.family.findMany({
    where: {
      elderly: { isNot: null },
    },
  });

  let totalSent = 0;
  for (const fam of families) {
    const ok = await sendDailyNightReportForFamily(fam.id);
    if (ok) totalSent++;
  }

  return { totalSent };
};
