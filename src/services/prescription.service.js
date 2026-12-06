import prescriptionRepository from "../repositories/prescription.repository.js";
import consultationRepository from "../repositories/consultation.repository.js";
import { canReadClinical, assertClinicalDoctor, assertOpenConsultation, withAppointmentLock, consultationContext } from "./clinical-transaction.js";
import { emitPrescriptionCreated, emitMedicineAdded } from "../events/emitters/prescription.emitter.js";

class PrescriptionService {
  async createPrescription(userId, data) {
    const record = await consultationRepository.findConsultationById(data.consultationId);
    if (!record) throw new Error("Clinical record not found or access denied");
    assertClinicalDoctor(userId, record.appointment);
    const prescription = await withAppointmentLock(record.appointmentId, async tx => {
      const current = await tx.consultation.findUniqueOrThrow({ where: { id: record.id }, ...consultationContext });
      assertClinicalDoctor(userId, current.appointment);
      assertOpenConsultation(current);
      if (await tx.prescription.findUnique({ where: { consultationId: current.id } })) throw new Error("Prescription already exists");
      return tx.prescription.create({ data: { consultationId: current.id, instructions: data.instructions }, include: { medicines: true } });
    });
    emitPrescriptionCreated({ userId, prescriptionId: prescription.id });
    return prescription;
  }

  async getPrescription(userId, id) {
    const record = await prescriptionRepository.findPrescriptionById(id);
    if (!record || !canReadClinical(userId, record.consultation.appointment)) throw new Error("Clinical record not found or access denied");
    return record;
  }

  async mutate(userId, id, operation) {
    const record = await prescriptionRepository.findPrescriptionById(id);
    if (!record) throw new Error("Clinical record not found or access denied");
    assertClinicalDoctor(userId, record.consultation.appointment);
    return withAppointmentLock(record.consultation.appointmentId, async tx => {
      const current = await tx.prescription.findUniqueOrThrow({ where: { id }, include: { consultation: consultationContext } });
      assertClinicalDoctor(userId, current.consultation.appointment);
      assertOpenConsultation(current.consultation);
      return operation(tx, current);
    });
  }

  async updatePrescription(userId, id, data) {
    return this.mutate(userId, id, tx => tx.prescription.update({ where: { id }, data: { instructions: data.instructions } }));
  }

  async addMedicine(userId, prescriptionId, data) {
    const medicine = await this.mutate(userId, prescriptionId, tx => tx.medicine.create({ data: {
      prescriptionId, medicineName: data.medicineName, dosage: data.dosage, frequency: data.frequency, duration: data.duration,
    } }));
    emitMedicineAdded({ userId, medicineId: medicine.id });
    return medicine;
  }
}
export default new PrescriptionService();
