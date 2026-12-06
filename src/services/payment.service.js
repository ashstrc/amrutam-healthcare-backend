import paymentRepository from "../repositories/payment.repository.js";
import { withAppointmentLock } from "./clinical-transaction.js";
import { emitPaymentCreated, emitPaymentCompleted, emitPaymentFailed, emitPaymentRefunded } from "../events/emitters/payment.emitter.js";

const context = { include: { doctor: { select: { userId: true, consultationFee: true } } } };
export function canReadPayment(user, appointment) {
  return user.role === "ADMIN" ||
    (user.role === "PATIENT" && appointment.patientId === user.id) ||
    (user.role === "DOCTOR" && appointment.doctor.userId === user.id);
}
export function canManagePayment(user, appointment) {
  return user.role === "ADMIN" || (user.role === "DOCTOR" && appointment.doctor.userId === user.id);
}
export function validPaymentTransition(from, to, appointmentStatus) {
  if (from === "PENDING" && to === "FAILED") return true;
  if (from === "PENDING" && to === "COMPLETED") return appointmentStatus !== "CANCELLED";
  return from === "COMPLETED" && to === "REFUNDED";
}
class PaymentService {
  async createPayment(user, data) {
    if (user.role !== "PATIENT") throw new Error("Patient access required");
    const payment = await withAppointmentLock(data.appointmentId, async tx => {
      const appointment = await tx.appointment.findUniqueOrThrow({ where: { id: data.appointmentId }, ...context });
      if (appointment.patientId !== user.id) throw new Error("Payment record not found or access denied");
      if (!["PENDING", "CONFIRMED", "COMPLETED"].includes(appointment.status)) throw new Error("Appointment cannot be paid");
      if (await tx.payment.findUnique({ where: { appointmentId: appointment.id } })) throw new Error("Payment already exists");
      const amount = appointment.doctor.consultationFee;
      if (!amount || amount.lte(0)) throw new Error("Invalid consultation fee");
      return tx.payment.create({ data: { appointmentId: appointment.id, amount } });
    });
    emitPaymentCreated({ userId: user.id, paymentId: payment.id });
    return payment;
  }

  async getPayment(user, id) {
    const payment = await paymentRepository.findPaymentById(id);
    if (!payment || !canReadPayment(user, payment.appointment)) throw new Error("Payment record not found or access denied");
    // Return the ledger record only, without nested clinical or user data.
    const { appointment, ...ledger } = payment;
    return ledger;
  }

  async updatePaymentStatus(user, id, status) {
    const payment = await paymentRepository.findPaymentById(id);
    if (!payment || !canManagePayment(user, payment.appointment)) throw new Error("Payment record not found or access denied");
    const updated = await withAppointmentLock(payment.appointmentId, async tx => {
      const current = await tx.payment.findUniqueOrThrow({ where: { id }, include: { appointment: context } });
      if (!canManagePayment(user, current.appointment)) throw new Error("Payment record not found or access denied");
      if (!validPaymentTransition(current.status, status, current.appointment.status)) throw new Error("Invalid payment status transition");
      return tx.payment.update({ where: { id }, data: { status } });
    });
    const emit = { COMPLETED: emitPaymentCompleted, FAILED: emitPaymentFailed, REFUNDED: emitPaymentRefunded }[status];
    emit?.({ userId: user.id, paymentId: updated.id });
    return updated;
  }

  async getMyPayments(userId) {
    return paymentRepository.getPatientPayments(userId);
  }
}
export default new PaymentService();
