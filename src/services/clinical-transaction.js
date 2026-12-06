import prisma, { databaseSchema } from "../config/prisma.js";
import { Prisma } from "../generated/prisma/client.ts";

// The adapter qualifies model queries, so qualify this raw lock with the same schema.
const appointmentTable = Prisma.raw(`"${databaseSchema.replaceAll('"', '""')}"."Appointment"`);

export function canReadClinical(userId, appointment) {
  return appointment.patientId === userId || appointment.doctor.userId === userId;
}
export function assertClinicalDoctor(userId, appointment) {
  if (appointment.doctor.userId !== userId) throw new Error("Clinical record not found or access denied");
}
export function assertOpenConsultation(consultation) {
  if (consultation.endedAt || consultation.appointment.status !== "CONFIRMED") {
    throw new Error("Clinical record is closed");
  }
}
// Lock the parent appointment before any clinical mutation. All cooperating
// operations use this same lock, then re-read records under READ COMMITTED.
export async function withAppointmentLock(id, operation) {
  return prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw`SELECT "id" FROM ${appointmentTable} WHERE "id" = ${id} FOR UPDATE`;
    if (!rows.length) throw new Error("Appointment not found");
    return operation(tx);
  }, { isolationLevel: "ReadCommitted" });
}
export const appointmentContext = { include: { doctor: { select: { userId: true } } } };
export const consultationContext = { include: { appointment: appointmentContext } };
