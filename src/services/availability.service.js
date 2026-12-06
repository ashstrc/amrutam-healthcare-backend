import prisma from "../config/prisma.js";
import availabilityRepository from "../repositories/availability.repository.js";
import doctorRepository from "../repositories/doctor.repository.js";
import {
  emitSlotCreated,
  emitSlotUpdated,
  emitSlotDeleted,
} from "../events/emitters/availability.emitter.js";

class AvailabilityService {
  async createSlot(userId, slotData) {
    const doctor = await doctorRepository.findDoctorByUserId(userId);

    if (!doctor) {
      throw new Error("Doctor profile not found");
    }

    if (new Date(slotData.startTime) >= new Date(slotData.endTime) || new Date(slotData.startTime) <= new Date()) {
      throw new Error("Slot must have a future start and later end time");
    }
    const slot = await availabilityRepository.createSlot({
      doctorId: doctor.id,
      date: new Date(slotData.date),
      startTime: new Date(slotData.startTime),
      endTime: new Date(slotData.endTime),
    });

    emitSlotCreated({
      userId,
      slotId: slot.id,
    });

    return slot;
  }

  async getMySlots(userId) {
    const doctor = await doctorRepository.findDoctorByUserId(userId);

    if (!doctor) {
      throw new Error("Doctor profile not found");
    }

    return await availabilityRepository.getSlotsByDoctorId(doctor.id);
  }

  async updateSlot(userId, slotId, data) {
    const doctor = await doctorRepository.findDoctorByUserId(userId);

    if (!doctor) {
      throw new Error("Doctor profile not found");
    }

    const slot = await availabilityRepository.getSlotById(slotId);

    if (!slot) {
      throw new Error("Slot not found");
    }

    if (slot.doctorId !== doctor.id) {
      throw new Error("Unauthorized");
    }

    const changes = {};
    for (const key of ["date", "startTime", "endTime"]) {
      if (data[key] !== undefined) changes[key] = new Date(data[key]);
    }
    if (data.status !== undefined) {
      if (!["AVAILABLE", "BLOCKED"].includes(data.status)) throw new Error("Booking status is managed by appointments");
      changes.status = data.status;
    }
    if ((changes.startTime ?? slot.startTime) >= (changes.endTime ?? slot.endTime)) throw new Error("End time must follow start time");
    const editsTime = ["date", "startTime", "endTime"].some(key => key in changes);
    const updatedSlot = await prisma.$transaction(async tx => {
      const result = await tx.availabilitySlot.updateMany({
        where: { id: slotId, doctorId: doctor.id, status: { not: "BOOKED" }, updatedAt: slot.updatedAt,
          ...(editsTime ? { appointments: { none: {} } } : {}) },
        data: changes,
      });
      if (result.count !== 1) throw new Error("Booked or historical slots cannot be changed in this way");
      return tx.availabilitySlot.findUniqueOrThrow({ where: { id: slotId } });
    });

    emitSlotUpdated({
      userId,
      slotId: updatedSlot.id,
    });

    return updatedSlot;
  }

  async deleteSlot(userId, slotId) {
    const doctor = await doctorRepository.findDoctorByUserId(userId);

    if (!doctor) {
      throw new Error("Doctor profile not found");
    }

    const slot = await availabilityRepository.getSlotById(slotId);

    if (!slot) {
      throw new Error("Slot not found");
    }

    if (slot.doctorId !== doctor.id) {
      throw new Error("Unauthorized");
    }

    const removed = await prisma.availabilitySlot.deleteMany({
      where: { id: slotId, doctorId: doctor.id, status: { not: "BOOKED" }, appointments: { none: {} } },
    });
    if (removed.count !== 1) throw new Error("Cannot delete a slot with appointment history");
    emitSlotDeleted({
      userId,
      slotId,
    });

    return {
      message: "Slot deleted successfully",
    };
  }

  async getAvailableSlots(doctorId) {
    return await availabilityRepository.getAvailableSlots(doctorId);
  }
}

export default new AvailabilityService();
