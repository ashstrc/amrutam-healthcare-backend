import consultationRepository from "../repositories/consultation.repository.js";
import { canReadClinical, assertClinicalDoctor, assertOpenConsultation, withAppointmentLock, appointmentContext, consultationContext } from "./clinical-transaction.js";
import { emitConsultationCreated, emitConsultationEnded } from "../events/emitters/consultation.emitter.js";

class ConsultationService {
  async createConsultation(userId, data) {
    const consultation = await withAppointmentLock(data.appointmentId, async tx => {
      const appointment = await tx.appointment.findUniqueOrThrow({ where: { id: data.appointmentId }, ...appointmentContext });
      assertClinicalDoctor(userId, appointment);
      if (appointment.status !== "CONFIRMED") throw new Error("Consultation requires a confirmed appointment");
      const existing = await tx.consultation.findUnique({ where: { appointmentId: appointment.id } });
      if (existing) throw new Error("Consultation already exists");
      return tx.consultation.create({ data: { appointmentId: appointment.id, diagnosis: data.diagnosis, notes: data.notes, startedAt: new Date() } });
    });
    emitConsultationCreated({ userId, consultationId: consultation.id });
    return consultation;
  }

  async getConsultation(userId, id) {
    const record = await consultationRepository.findConsultationById(id);
    if (!record || !canReadClinical(userId, record.appointment)) throw new Error("Clinical record not found or access denied");
    return record;
  }

  async mutate(userId, id, operation) {
    const record = await consultationRepository.findConsultationById(id);
    if (!record) throw new Error("Clinical record not found or access denied");
    assertClinicalDoctor(userId, record.appointment);
    return withAppointmentLock(record.appointmentId, async tx => {
      const current = await tx.consultation.findUniqueOrThrow({ where: { id }, ...consultationContext });
      assertClinicalDoctor(userId, current.appointment);
      assertOpenConsultation(current);
      return operation(tx, current);
    });
  }

  async updateConsultation(userId, id, data) {
    return this.mutate(userId, id, tx => tx.consultation.update({ where: { id }, data: { diagnosis: data.diagnosis, notes: data.notes } }));
  }

  async endConsultation(userId, id) {
    const record = await this.mutate(userId, id, tx => tx.consultation.update({ where: { id }, data: { endedAt: new Date() } }));
    emitConsultationEnded({ userId, consultationId: id });
    return record;
  }
}
export default new ConsultationService();
