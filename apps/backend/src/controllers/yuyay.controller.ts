import { Request, Response } from 'express';
import { prisma } from '../prisma/client';
import {
  analyzeCallTranscript,
  buildMicroContextForCall,
  dispatchOutboundCall,
  handleMissedCallAttempt,
  processInductionConsent,
  triggerImmediateRedFlagAlert,
} from '../services/yuyay-call.service';
import {
  sendDailyNightReportForFamily,
  runDailyNightReportJob,
} from '../services/yuyay-report.service';
import { runSchedulerCycle } from '../services/yuyay-scheduler.service';
import { sendMetaWhatsAppMessage } from '../services/meta-whatsapp.service';

/**
 * POST /api/yuyay/register-lead
 * Captura registros de hijos y adultos mayores desde la landing page (Lovable / Web)
 */
export const registerLead = async (req: Request, res: Response) => {
  try {
    const {
      childName,
      childPhone,
      childEmail,
      country = 'PE',
      seniorName,
      seniorPhone,
      seniorConditions,
      seniorMeds,
      callPreferences,
      planInterested = 'tranquilidad_familiar',
    } = req.body;

    if (!childName || !childPhone || !seniorName || !seniorPhone) {
      return res.status(400).json({
        success: false,
        data: null,
        error: 'childName, childPhone, seniorName y seniorPhone son campos obligatorios.',
      });
    }

    const lead = await prisma.yuyayLead.create({
      data: {
        childName,
        childPhone: childPhone.replace(/\D/g, ''),
        childEmail,
        country,
        seniorName,
        seniorPhone: seniorPhone.replace(/\D/g, ''),
        seniorConditions,
        seniorMeds,
        callPreferences,
        planInterested,
        status: 'lead',
      },
    });

    // Mensaje automático de confirmación por WhatsApp al hijo
    const cleanChildPhone = childPhone.replace(/\D/g, '');
    const welcomeText =
      `🌿 *¡Bienvenido a Yuyay, ${childName}!* 🌿\n\n` +
      `Hemos registrado con éxito a tu familiar *${seniorName}* para el piloto de teleasistencia.\n\n` +
      `📞 *Próximo paso:* Nuestro equipo revisará los horarios de llamada programados (${callPreferences || 'Mañana y noche'}). Antes de la primera llamada regular, realizaremos una breve llamada de inducción a Don/Doña ${seniorName} para explicarle el servicio y solicitar su consentimiento verbal.\n\n` +
      `Recibirás todas las alertas y tus reportes nocturnos en este mismo chat de WhatsApp.\n\n` +
      `_Equipo Yuyay — Cuidando a quienes más quieres._`;

    try {
      await sendMetaWhatsAppMessage({
        to: cleanChildPhone,
        text: welcomeText,
      });
    } catch (msgErr) {
      console.warn('[Yuyay Lead] No se pudo enviar WhatsApp de bienvenida:', msgErr);
    }

    return res.status(201).json({
      success: true,
      data: lead,
    });
  } catch (err: any) {
    console.error('[Yuyay Controller] Error en registerLead:', err.message || err);
    return res.status(500).json({
      success: false,
      data: null,
      error: 'Error interno al registrar el lead de Yuyay.',
    });
  }
};

/**
 * POST /api/yuyay/trigger-call
 * Inicia una llamada saliente (supervisión o inducción) al adulto mayor
 */
export const triggerCall = async (req: Request, res: Response) => {
  try {
    const {
      elderlyId,
      scheduledCallId,
      timeSlot = 'mañana',
      isInduction = false,
      forceSimulate = false,
    } = req.body;

    const id = elderlyId || req.params.elderlyId;

    if (!id) {
      return res.status(400).json({
        success: false,
        data: null,
        error: 'elderlyId es obligatorio para iniciar una llamada.',
      });
    }

    const result = await dispatchOutboundCall({
      elderlyId: id,
      scheduledCallId,
      timeSlot,
      isInduction,
      forceSimulate,
    });

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    console.error('[Yuyay Controller] Error en triggerCall:', err.message || err);
    return res.status(500).json({
      success: false,
      data: null,
      error: err.message || 'Error al iniciar llamada saliente.',
    });
  }
};

const VAPI_MISSED_REASONS = new Set([
  'customer-did-not-answer',
  'customer-busy',
  'voicemail',
  'twilio-failed-to-connect-call',
  'phone-call-provider-closed-websocket',
]);

const elderlyIncludeForWebhook = {
  family: {
    include: {
      members: {
        where: { role: 'primary_caregiver' as const, isActive: true },
      },
      medications: {
        where: { isActive: true },
      },
    },
  },
};

const resolveElderlyForWebhook = async (elderlyId?: string | null, seniorPhone?: string | null) => {
  if (elderlyId) {
    const byId = await prisma.elderlyPerson.findUnique({
      where: { id: elderlyId },
      include: elderlyIncludeForWebhook,
    });
    if (byId) return byId;
  }

  if (seniorPhone) {
    const cleanPhone = seniorPhone.replace(/\D/g, '');
    if (cleanPhone) {
      const byPhone = await prisma.elderlyPerson.findFirst({
        where: { phone: { contains: cleanPhone } },
        include: elderlyIncludeForWebhook,
      });
      if (byPhone) return byPhone;
    }
  }

  // Fallback para pruebas desde el navegador web de Vapi (sin número de celular)
  return prisma.elderlyPerson.findFirst({
    orderBy: { createdAt: 'desc' },
    include: elderlyIncludeForWebhook,
  });
};

/**
 * POST /api/yuyay/voice-webhook
 * Webhook que recibe los datos y transcripción de una llamada de voz finalizada
 */
export const handleVoiceWebhook = async (req: Request, res: Response) => {
  try {
    const body = req.body || {};

    // Si es un mensaje intermedio de Vapi (status-update, conversation-update, speech-update, etc.)
    if (body.message && body.message.type && body.message.type !== 'end-of-call-report') {
      return res.status(200).json({
        success: true,
        message: `Vapi event '${body.message.type}' acknowledged.`,
      });
    }

    // Extraer datos ya sea de payload directo o del end-of-call-report de Vapi
    const vapiMessage = body.message || {};
    const vapiCall = vapiMessage.call || {};
    const vapiArtifact = vapiMessage.artifact || {};

    const transcript =
      body.transcript ||
      vapiMessage.transcript ||
      vapiArtifact.transcript ||
      null;

    const seniorPhone =
      body.seniorPhone ||
      vapiCall.customer?.number ||
      null;

    const elderlyId =
      body.elderlyId ||
      vapiCall.assistantOverrides?.variableValues?.elderlyId ||
      null;

    const scheduledCallId =
      body.scheduledCallId ||
      vapiCall.assistantOverrides?.variableValues?.scheduledCallId ||
      null;

    const durationSeconds =
      body.durationSeconds ||
      vapiMessage.durationSeconds ||
      (vapiCall.duration ? Math.round(vapiCall.duration) : 0);

    const recordingUrl =
      body.recordingUrl ||
      vapiMessage.recordingUrl ||
      vapiArtifact.recordingUrl ||
      null;

    const externalCallId =
      body.externalCallId ||
      vapiCall.id ||
      null;

    const endedReason =
      vapiMessage.endedReason ||
      vapiCall.endedReason ||
      body.endedReason ||
      null;

    const status = body.status || 'completed';
    const rawIsInduction =
      body.isInduction ??
      vapiCall.assistantOverrides?.variableValues?.isInduction ??
      false;
    const isInduction = rawIsInduction === true || rawIsInduction === 'true';

    const elderly = await resolveElderlyForWebhook(elderlyId, seniorPhone);

    // 1. Si la llamada no fue contestada (Plivo/directo o endedReason de Vapi)
    const isMissedCall =
      status === 'no_answer' ||
      status === 'busy' ||
      status === 'machine' ||
      status === 'failed' ||
      (typeof endedReason === 'string' && VAPI_MISSED_REASONS.has(endedReason));

    if (isMissedCall) {
      let targetScheduledCallId: string | null = scheduledCallId || null;

      if (!targetScheduledCallId && elderly) {
        const activeCall = await prisma.scheduledCall.findFirst({
          where: {
            elderlyId: elderly.id,
            status: { in: ['calling', 'no_answer', 'pending'] },
          },
          orderBy: { lastCallAt: 'desc' },
        });
        targetScheduledCallId = activeCall?.id || null;
      }

      if (targetScheduledCallId) {
        await handleMissedCallAttempt(targetScheduledCallId);
      }

      return res.status(200).json({
        success: true,
        message: `Llamada no contestada ('${endedReason || status}') procesada con reintento.`,
      });
    }

    if (!transcript) {
      return res.status(400).json({
        success: false,
        data: null,
        error: 'La transcripción (transcript) es obligatoria para llamadas contestadas.',
      });
    }

    // 2. Analizar la transcripción con Gemini Flash enviando los medicamentos reales del paciente
    const expectedMeds = elderly?.family?.medications?.map((m) => m.name) || [];
    const analysis = await analyzeCallTranscript(transcript, expectedMeds, isInduction);

    // 3. Si fue llamada de inducción, registrar consentimiento informado (Ley 29733)
    if (isInduction && elderly && analysis.consentGranted !== undefined) {
      await processInductionConsent({
        elderlyId: elderly.id,
        consentGranted: Boolean(analysis.consentGranted),
        recordingUrl,
        consentNotes: analysis.consentNotes,
      });
    }

    // 4. Guardar el registro de la llamada
    let callLog = null;
    if (elderly) {
      callLog = await prisma.callLog.create({
        data: {
          elderlyId: elderly.id,
          scheduledCallId: scheduledCallId || null,
          externalCallId,
          durationSeconds: Number(durationSeconds) || 0,
          recordingUrl,
          transcript,
          medsConfirmed: analysis.medsConfirmed as any,
          mood: analysis.mood,
          symptoms: analysis.symptoms,
          hasRedFlag: analysis.hasRedFlag,
          redFlagReason: analysis.redFlagReason,
          status: 'answered',
        },
      });

      // Marcar como completada la llamada programada
      if (scheduledCallId) {
        await prisma.scheduledCall.update({
          where: { id: scheduledCallId },
          data: { status: 'completed' },
        });
      } else {
        await prisma.scheduledCall.updateMany({
          where: { elderlyId: elderly.id, status: 'calling' },
          data: { status: 'completed' },
        });
      }

      // Si se detectó una bandera roja médica, alertar inmediatamente al hijo cuidador
      if (analysis.hasRedFlag) {
        const caregiver = elderly.family.members[0];
        if (caregiver && caregiver.phone) {
          await triggerImmediateRedFlagAlert({
            childPhone: caregiver.phone,
            childName: caregiver.name,
            seniorName: elderly.name,
            reason: analysis.redFlagReason || 'Molestia o síntoma inusual reportado',
            transcriptSnippet: transcript,
          });

          await prisma.callLog.update({
            where: { id: callLog.id },
            data: { alertSentAt: new Date() },
          });
        }
      }
    }

    return res.status(200).json({
      success: true,
      data: {
        analysis,
        callLogId: callLog?.id || null,
        hasRedFlag: analysis.hasRedFlag,
        consentGranted: analysis.consentGranted,
      },
    });
  } catch (err: any) {
    console.error('[Yuyay Controller] Error en handleVoiceWebhook:', err.message || err);
    return res.status(500).json({
      success: false,
      data: null,
      error: 'Error procesando el webhook de llamada de voz.',
    });
  }
};

/**
 * GET /api/yuyay/runtime-context/:elderlyId
 * Entrega el micro-contexto (menos de 150 tokens) al agente de voz antes de iniciar la llamada
 */
export const getRuntimeContext = async (req: Request, res: Response) => {
  try {
    const { elderlyId } = req.params;
    const timeSlot = (req.query.timeSlot as 'mañana' | 'tarde' | 'noche') || 'mañana';
    const isInduction = req.query.isInduction === 'true';

    const context = await buildMicroContextForCall(elderlyId, timeSlot, isInduction);
    if (!context) {
      return res.status(404).json({
        success: false,
        data: null,
        error: 'Adulto mayor no encontrado.',
      });
    }

    return res.status(200).json({
      success: true,
      data: context,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      error: err.message || 'Error obteniendo runtime context.',
    });
  }
};

/**
 * POST /api/yuyay/cron y GET /api/yuyay/cron
 * Disparador para cron jobs externos (Vercel Cron, Railway, cron-job.org)
 */
export const runSchedulerCron = async (req: Request, res: Response) => {
  try {
    const summary = await runSchedulerCycle();
    return res.status(200).json({
      success: true,
      data: summary,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      error: err.message || 'Error ejecutando ciclo del scheduler.',
    });
  }
};

/**
 * POST /api/yuyay/send-nightly-report
 * Dispara el reporte nocturno manual para pruebas o por cron job
 */
export const triggerNightlyReport = async (req: Request, res: Response) => {
  try {
    const { familyId } = req.body;

    if (familyId) {
      const ok = await sendDailyNightReportForFamily(familyId);
      return res.status(200).json({
        success: ok,
        data: { familyId, sent: ok },
      });
    }

    const result = await runDailyNightReportJob();
    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      error: err.message || 'Error disparando reportes nocturnos.',
    });
  }
};

/**
 * POST /api/yuyay/test-scenario
 * Endpoint interactivo para probar de inmediato los flujos clave del Investment Memo
 */
export const testScenario = async (req: Request, res: Response) => {
  try {
    const {
      scenario = 'routine_success', // 'routine_success' | 'red_flag_alert' | 'missed_calls' | 'induction'
      elderlyId,
      seniorPhone,
      childPhone,
      childName = 'Hijo Cuidador',
      seniorName = 'Don Carlos',
    } = req.body;

    if (scenario === 'red_flag_alert') {
      const transcript =
        'Yuyay: ¡Buenos días don Carlos! ¿Cómo amaneció hoy?\n' +
        'Carlos: Ay señorita, la verdad me siento mal, tengo un dolor fuerte en el pecho que me aprieta y me siento mareado.\n' +
        'Yuyay: Don Carlos, por favor tome asiento de inmediato. Le estamos avisando a su familia y le recomendamos descansar.';

      const analysis = await analyzeCallTranscript(transcript);
      if (childPhone) {
        await triggerImmediateRedFlagAlert({
          childPhone,
          childName,
          seniorName,
          reason: analysis.redFlagReason || 'Dolor precordial intenso y mareo repentino',
          transcriptSnippet: transcript,
        });
      }

      return res.status(200).json({
        success: true,
        scenario: 'red_flag_alert',
        analysis,
        alertSentTo: childPhone || 'Simulado',
      });
    }

    if (scenario === 'induction') {
      const transcript =
        'Yuyay: Buenas tardes don Carlos, le saluda Yuyay, el servicio de acompañamiento telefónico que coordinó su familia. ¿Estaría de acuerdo en recibir nuestras llamadas diarias para acompañarlo con sus medicamentos?\n' +
        'Carlos: Sí señorita, me parece muy bien y me alegra su llamada, acepto con gusto.';

      const analysis = await analyzeCallTranscript(transcript, [], true);
      return res.status(200).json({
        success: true,
        scenario: 'induction',
        analysis,
        consentGranted: analysis.consentGranted,
      });
    }

    if (scenario === 'nightly_report' && req.body.familyId) {
      const ok = await sendDailyNightReportForFamily(req.body.familyId);
      return res.status(200).json({
        success: ok,
        scenario: 'nightly_report',
        sent: ok,
      });
    }

    // Default: Routine success
    const routineTranscript =
      'Yuyay: ¡Buenos días don Carlos! ¿Cómo amaneció hoy?\n' +
      'Carlos: Hola señorita, todo tranquilo, tomando desayuno.\n' +
      'Yuyay: Le llamo para recordarle su Losartán y su Metformina. ¿Ya las tiene a la mano?\n' +
      'Carlos: Sí, justo aquí las tengo y me las tomo con agua ahorita mismo.\n' +
      'Yuyay: Excelente don Carlos, ¿alguna molestia hoy?\n' +
      'Carlos: Ninguna, todo bien gracias a Dios.';

    const routineAnalysis = await analyzeCallTranscript(routineTranscript, ['Losartán', 'Metformina']);
    return res.status(200).json({
      success: true,
      scenario: 'routine_success',
      analysis: routineAnalysis,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      data: null,
      error: err.message || 'Error ejecutando escenario de prueba.',
    });
  }
};

/**
 * POST /api/yuyay/setup-test-patient
 * Crea un paciente de prueba completo en Supabase (Familia, Cuidador, Adulto Mayor y Medicinas)
 * para realizar la prueba de llamada 100% personalizada.
 */
export const setupTestPatient = async (req: Request, res: Response) => {
  try {
    const {
      seniorName = 'Don Carlos',
      seniorPhone,
      childName = 'Christian',
      childPhone,
      conditions = ['Hipertensión arterial', 'Diabetes tipo 2'],
      medications = [
        { name: 'Losartán', dosage: '50mg', instructions: '1 tableta con el desayuno', frequency: 'una vez al día', times: ['08:00'] },
        { name: 'Metformina', dosage: '850mg', instructions: '1 tableta con el desayuno', frequency: 'una vez al día', times: ['08:00'] },
      ],
      preferredCallTimes = ['08:00'], // Por defecto 1 llamada diaria de supervisión
    } = req.body;

    if (!seniorPhone) {
      return res.status(400).json({
        success: false,
        data: null,
        error: 'seniorPhone (número donde sonará la llamada) es obligatorio.',
      });
    }

    const cleanSeniorPhone = seniorPhone.replace(/\D/g, '');
    const cleanChildPhone = childPhone ? childPhone.replace(/\D/g, '') : cleanSeniorPhone;

    // Helper para clasificar franja horaria automáticamente
    const getTimeSlot = (time: string): 'mañana' | 'tarde' | 'noche' => {
      const hour = parseInt(time.split(':')[0], 10);
      if (hour < 12) return 'mañana';
      if (hour < 18) return 'tarde';
      return 'noche';
    };

    // 1. Crear Familia de prueba
    const family = await prisma.family.create({
      data: {
        name: `Familia de ${seniorName}`,
      },
    });

    // 2. Crear Cuidador Principal (hijo)
    const caregiver = await prisma.familyMember.create({
      data: {
        familyId: family.id,
        userId: `test_user_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        name: childName,
        phone: cleanChildPhone,
        role: 'primary_caregiver',
        isActive: true,
      },
    });

    // 3. Crear Adulto Mayor
    const elderly = await prisma.elderlyPerson.create({
      data: {
        familyId: family.id,
        name: seniorName,
        phone: cleanSeniorPhone,
        conditions,
        allergies: [],
        preferredCallTimes,
        consentVerbal: true,
        consentDate: new Date(),
      },
    });

    // 4. Crear Medicamentos
    for (const med of medications) {
      await prisma.medication.create({
        data: {
          familyId: family.id,
          name: med.name,
          dosage: med.dosage || '1 dosis',
          instructions: med.instructions || null,
          frequency: med.frequency || 'una vez al día',
          times: med.times || ['08:00'],
          startDate: new Date(),
          isActive: true,
        },
      });
    }

    // 5. Crear llamadas programadas dinámicamente según la cantidad configurada (1, 2 o 3 llamadas al día)
    const callsToCreate = preferredCallTimes.map((time: string) => ({
      elderlyId: elderly.id,
      scheduledTime: time,
      timeSlot: getTimeSlot(time),
      status: 'pending',
    }));

    await prisma.scheduledCall.createMany({
      data: callsToCreate,
    });

    return res.status(201).json({
      success: true,
      data: {
        familyId: family.id,
        elderlyId: elderly.id,
        seniorName: elderly.name,
        seniorPhone: elderly.phone,
        childName: caregiver.name,
        childPhone: caregiver.phone,
        medicationsCount: medications.length,
        message: `Paciente de prueba '${seniorName}' configurado en Supabase con éxito.`,
      },
    });
  } catch (err: any) {
    console.error('[Yuyay Controller] Error en setupTestPatient:', err.message || err);
    return res.status(500).json({
      success: false,
      data: null,
      error: err.message || 'Error al configurar paciente de prueba.',
    });
  }
};

/**
 * PATCH /api/yuyay/preferences/:elderlyId
 * Permite cambiar fácilmente la cantidad y horarios de llamada para un adulto mayor
 * (ej. cambiar de 1 llamada al día a 2 o 3 llamadas: ["08:00", "13:00", "20:00"])
 */
export const updateCallPreferences = async (req: Request, res: Response) => {
  try {
    const { elderlyId } = req.params;
    const { preferredCallTimes } = req.body; // array de strings: ej. ["08:30"] o ["08:00", "20:00"]

    if (!preferredCallTimes || !Array.isArray(preferredCallTimes) || preferredCallTimes.length === 0) {
      return res.status(400).json({
        success: false,
        data: null,
        error: 'preferredCallTimes debe ser un arreglo de horas válido (ej. ["08:00"] o ["08:00", "20:00"]).',
      });
    }

    const getTimeSlot = (time: string): 'mañana' | 'tarde' | 'noche' => {
      const hour = parseInt(time.split(':')[0], 10);
      if (hour < 12) return 'mañana';
      if (hour < 18) return 'tarde';
      return 'noche';
    };

    // 1. Actualizar las preferencias en el adulto mayor
    const updatedElderly = await prisma.elderlyPerson.update({
      where: { id: elderlyId },
      data: { preferredCallTimes },
    });

    // 2. Limpiar llamadas pendientes anteriores y crear las nuevas
    await prisma.scheduledCall.deleteMany({
      where: {
        elderlyId,
        status: 'pending',
      },
    });

    const callsToCreate = preferredCallTimes.map((time: string) => ({
      elderlyId,
      scheduledTime: time,
      timeSlot: getTimeSlot(time),
      status: 'pending',
    }));

    await prisma.scheduledCall.createMany({
      data: callsToCreate,
    });

    return res.status(200).json({
      success: true,
      data: {
        elderlyId,
        seniorName: updatedElderly.name,
        preferredCallTimes: updatedElderly.preferredCallTimes,
        callsPerDay: updatedElderly.preferredCallTimes.length,
        message: `Horarios actualizados exitosamente a ${updatedElderly.preferredCallTimes.length} llamada(s) por día: ${updatedElderly.preferredCallTimes.join(', ')}`,
      },
    });
  } catch (err: any) {
    console.error('[Yuyay Controller] Error en updateCallPreferences:', err.message || err);
    return res.status(500).json({
      success: false,
      data: null,
      error: err.message || 'Error al actualizar horarios de llamada.',
    });
  }
};

