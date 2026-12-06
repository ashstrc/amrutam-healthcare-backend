import { describe, test, expect, afterAll } from "@jest/globals";
import { randomUUID } from "node:crypto";
import prisma from "../src/config/prisma.js";
import appointments from "../src/services/appointment.service.js";

const enabled = process.env.RUN_DB_INTEGRATION === "1";
if (enabled) {
  const db = new URL(process.env.DATABASE_URL || "");
  if (!decodeURIComponent(db.pathname).endsWith("_test")) {
    throw new Error("Integration tests require a dedicated database ending in _test");
  }
}
const run = enabled ? describe : describe.skip;
run("Appointment lifecycle on PostgreSQL", () => {
  const suffix = randomUUID();
  const users = [];
  let doctorId;
  let slotId;
  afterAll(async () => {
    try {
      if (slotId) await prisma.appointment.deleteMany({ where: { slotId } });
      if (slotId) await prisma.availabilitySlot.deleteMany({ where: { id: slotId } });
      if (doctorId) await prisma.doctorProfile.deleteMany({ where: { id: doctorId } });
      if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    } finally { await prisma.$disconnect(); }
  });
  test("only one concurrent booking succeeds; cancellation permits rebooking and retains history", async () => {
    async function createUser(role, label) {
      const user = await prisma.user.create({ data: {
        fullName: "Integration " + label, email: label + "-" + suffix + "@example.invalid",
        password: "test-fixture-not-for-login", role,
      } });
      users.push(user.id);
      return user;
    }
    const doctorUser = await createUser("DOCTOR", "doctor");
    const first = await createUser("PATIENT", "first");
    const second = await createUser("PATIENT", "second");
    const doctor = await prisma.doctorProfile.create({ data: {
      userId: doctorUser.id, specialization: "GENERAL_PHYSICIAN",
      licenseNumber: suffix, yearsOfExperience: 1, consultationFee: 100,
    } });
    doctorId = doctor.id;
    const startTime = new Date(Date.now() + 86400000);
    const slot = await prisma.availabilitySlot.create({ data: {
      doctorId, date: startTime, startTime, endTime: new Date(+startTime + 1800000),
    } });
    slotId = slot.id;
    const input = { doctorId, slotId };
    const results = await Promise.allSettled([
      appointments.bookAppointment(first, input),
      appointments.bookAppointment(second, input),
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const booking = results.find(r => r.status === "fulfilled").value;
    const owner = booking.patientId === first.id ? first : second;
    const other = owner.id === first.id ? second : first;
    await expect(appointments.cancelAppointment(other.id, booking.id)).rejects.toThrow();
    await appointments.cancelAppointment(owner.id, booking.id);
    expect((await prisma.availabilitySlot.findUnique({ where: { id: slotId } })).status).toBe("AVAILABLE");
    const rebooked = await appointments.bookAppointment(other, input);
    expect(rebooked.id).not.toBe(booking.id);
    expect(await prisma.appointment.count({ where: { slotId } })).toBe(2);
    expect((await prisma.appointment.findUnique({ where: { id: booking.id } })).status).toBe("CANCELLED");
    await expect(appointments.updateAppointmentStatus(doctorUser.id, booking.id, "CONFIRMED")).rejects.toThrow();
    await expect(appointments.updateAppointmentStatus(doctorUser.id, rebooked.id, "COMPLETED")).rejects.toThrow();
    await appointments.updateAppointmentStatus(doctorUser.id, rebooked.id, "CONFIRMED");
    await appointments.updateAppointmentStatus(doctorUser.id, rebooked.id, "COMPLETED");
    await expect(appointments.cancelAppointment(other.id, rebooked.id)).rejects.toThrow();
  }, 30000);
});
