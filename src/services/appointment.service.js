import prisma from "../config/prisma.js";
import { withAppointmentLock } from "./clinical-transaction.js";

import appointmentRepository from "../repositories/appointment.repository.js";
import doctorRepository from "../repositories/doctor.repository.js";
import {
  emitAppointmentBooked,
  emitAppointmentCancelled,
  emitAppointmentConfirmed,
  emitAppointmentCompleted,
} from "../events/emitters/appointment.emitter.js";

class AppointmentService {
  async bookAppointment(user, appointmentData) {
    // Only patients can book appointments
    if (user.role !== "PATIENT") {
      throw new Error("Only patients can book appointments");
    }

    const doctor = await doctorRepository.findDoctorById(appointmentData.doctorId);
    if (!doctor || !doctor.user.isActive) throw new Error("Doctor unavailable");

    // Claim the available slot inside the transaction. Concurrent requests
    // cannot both update the same AVAILABLE row to BOOKED.
    const appointment = await prisma.$transaction(async (tx) => {
      const claimed = await tx.availabilitySlot.updateMany({
        where: {
          id: appointmentData.slotId,
          doctorId: doctor.id,
          status: "AVAILABLE",
          startTime: { gt: new Date() },
        },
        data: { status: "BOOKED" },
      });
      if (claimed.count !== 1) throw new Error("Slot is unavailable or has already started");

      return tx.appointment.create({
        data: {
          patientId: user.id,
          doctorId: doctor.id,
          slotId: appointmentData.slotId,
          reason: appointmentData.reason,
        },
      });
    });

    emitAppointmentBooked({
      userId: user.id,
      appointmentId: appointment.id,
    });

    return appointment;
  }

  async getMyAppointments(userId) {
    return await appointmentRepository.getPatientAppointments(userId);
  }

  async getDoctorAppointments(userId) {
    const doctor = await doctorRepository.findDoctorByUserId(userId);

    if (!doctor) {
      throw new Error("Doctor profile not found");
    }

    return await appointmentRepository.getDoctorAppointments(doctor.id);
  }

  async cancelAppointment(userId, appointmentId) {
    const appointment = await appointmentRepository.findAppointmentById(appointmentId);
    if (!appointment || appointment.patientId !== userId) {
      throw new Error("Appointment not found or not owned by you");
    }
    await this.cancelBooking(appointment);
    emitAppointmentCancelled({ userId, appointmentId });
    return { message: "Appointment cancelled successfully" };
  }

  async cancelBooking(appointment) {
    return withAppointmentLock(appointment.id, async (tx) => {
      const payment = await tx.payment.findUnique({ where: { appointmentId: appointment.id } });
      if (payment && ["PENDING", "COMPLETED"].includes(payment.status)) {
        throw new Error("Resolve pending payment or record refund before cancellation");
      }
      const changed = await tx.appointment.updateMany({
        where: {
          id: appointment.id,
          status: { in: ["PENDING", "CONFIRMED"] },
          consultation: { is: null },
        },
        data: { status: "CANCELLED" },
      });
      if (changed.count !== 1) throw new Error("Appointment cannot be cancelled after consultation or completion");
      const released = await tx.availabilitySlot.updateMany({
        where: { id: appointment.slotId, status: "BOOKED" },
        data: { status: "AVAILABLE" },
      });
      if (released.count !== 1) throw new Error("Slot state conflict; cancellation rolled back");
      return tx.appointment.findUniqueOrThrow({ where: { id: appointment.id } });
    });
  }

  async updateAppointmentStatus(userId, appointmentId, status) {
    const doctor = await doctorRepository.findDoctorByUserId(userId);
    if (!doctor) throw new Error("Doctor profile not found");
    const appointment = await appointmentRepository.findAppointmentById(appointmentId);
    if (!appointment || appointment.doctorId !== doctor.id) {
      throw new Error("Appointment not found or not owned by you");
    }
    if (status === "CANCELLED") {
      const cancelled = await this.cancelBooking(appointment);
      emitAppointmentCancelled({ userId, appointmentId });
      return cancelled;
    }
    const previous = { CONFIRMED: "PENDING", COMPLETED: "CONFIRMED" }[status];
    if (!previous) throw new Error("Invalid appointment status transition");
    const updatedAppointment = await withAppointmentLock(appointmentId, async (tx) => {
      if (status === "COMPLETED") {
        const consultation = await tx.consultation.findUnique({ where: { appointmentId } });
        if (consultation && !consultation.endedAt) throw new Error("End consultation before completing appointment");
      }
      const changed = await tx.appointment.updateMany({
        where: { id: appointmentId, doctorId: doctor.id, status: previous },
        data: { status },
      });
      if (changed.count !== 1) throw new Error("Invalid appointment status transition");
      return tx.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
    });
    if (status === "CONFIRMED") emitAppointmentConfirmed({ userId, appointmentId });
    if (status === "COMPLETED") emitAppointmentCompleted({ userId, appointmentId });
    return updatedAppointment;
  }
}

export default new AppointmentService();
