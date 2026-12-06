import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import prisma from "../src/config/prisma.js";
import appointments from "../src/services/appointment.service.js";
import consultations from "../src/services/consultation.service.js";
import payments from "../src/services/payment.service.js";
import prescriptions from "../src/services/prescription.service.js";

const enabled = process.env.RUN_DB_INTEGRATION === "1";
const disposableDatabaseMessage = "Integration tests require a dedicated PostgreSQL database ending in _test";
if (enabled) {
  const url = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL);
  if (!url || !["postgres:", "postgresql:"].includes(url.protocol) ||
      !decodeURIComponent(url.pathname).endsWith("_test")) {
    throw new Error(disposableDatabaseMessage);
  }
  after(() => prisma.$disconnect());
}

const databaseTest = { skip: !enabled && "Set RUN_DB_INTEGRATION=1 with a disposable PostgreSQL database", timeout: 30000 };

async function createBookingFixture(t) {
  const [database] = await prisma.$queryRaw`SELECT current_database() AS name`;
  assert.ok(database.name.endsWith("_test"), disposableDatabaseMessage);

  const suffix = randomUUID();
  const users = [];
  let doctorId;
  let slotId;
  t.after(async () => {
    if (slotId) {
      const appointment = { slotId };
      const consultation = { appointment };
      await prisma.$transaction([
        prisma.medicine.deleteMany({ where: { prescription: { consultation } } }),
        prisma.prescription.deleteMany({ where: { consultation } }),
        prisma.consultation.deleteMany({ where: { appointment } }),
        prisma.payment.deleteMany({ where: { appointment } }),
        prisma.appointment.deleteMany({ where: appointment }),
        prisma.availabilitySlot.deleteMany({ where: { id: slotId } }),
      ]);
    }
    if (doctorId) await prisma.doctorProfile.deleteMany({ where: { id: doctorId } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
  });

  async function createUser(role, label) {
    const user = await prisma.user.create({ data: {
      fullName: "Integration " + label,
      email: label + "-" + suffix + "@example.invalid",
      password: "test-fixture-not-for-login",
      role,
    } });
    users.push(user.id);
    return user;
  }

  const doctor = await createUser("DOCTOR", "doctor");
  const first = await createUser("PATIENT", "first");
  const second = await createUser("PATIENT", "second");
  const profile = await prisma.doctorProfile.create({ data: {
    userId: doctor.id,
    specialization: "GENERAL_PHYSICIAN",
    licenseNumber: suffix,
    yearsOfExperience: 1,
    consultationFee: 100,
  } });
  doctorId = profile.id;
  const startTime = new Date(Date.now() + 86400000);
  const slot = await prisma.availabilitySlot.create({ data: {
    doctorId, date: startTime, startTime, endTime: new Date(+startTime + 1800000),
  } });
  slotId = slot.id;
  return { doctor, first, second, input: { doctorId, slotId }, createUser };
}

function onlySuccess(results, rejection) {
  const successes = results.filter(result => result.status === "fulfilled");
  assert.equal(successes.length, 1);
  assert.match(results.find(result => result.status === "rejected").reason.message, rejection);
  return successes[0].value;
}

test("concurrent booking, database uniqueness, cancellation and rebooking", databaseTest, async (t) => {
  const { doctor, first, second, input } = await createBookingFixture(t);
  const { slotId } = input;
  const booking = onlySuccess(await Promise.allSettled([
    appointments.bookAppointment(first, input),
    appointments.bookAppointment(second, input),
  ]), /Slot is unavailable/);
  const [owner, other] = booking.patientId === first.id ? [first, second] : [second, first];
  await assert.rejects(prisma.appointment.create({
    data: { ...input, patientId: other.id, status: "CONFIRMED" },
  }), { code: "P2002" });

  await assert.rejects(appointments.cancelAppointment(other.id, booking.id), /not owned/);
  await appointments.cancelAppointment(owner.id, booking.id);
  assert.equal((await prisma.availabilitySlot.findUnique({ where: { id: slotId } })).status, "AVAILABLE");
  const rebooked = await appointments.bookAppointment(other, input);
  assert.notEqual(rebooked.id, booking.id);
  assert.equal(await prisma.appointment.count({ where: { slotId } }), 2);
  assert.equal((await prisma.appointment.findUnique({ where: { id: booking.id } })).status, "CANCELLED");
  await assert.rejects(appointments.updateAppointmentStatus(doctor.id, booking.id, "CONFIRMED"), /Invalid appointment status/);
  await assert.rejects(appointments.updateAppointmentStatus(doctor.id, rebooked.id, "COMPLETED"), /Invalid appointment status/);
  await appointments.updateAppointmentStatus(doctor.id, rebooked.id, "CONFIRMED");
  await appointments.updateAppointmentStatus(doctor.id, rebooked.id, "COMPLETED");
  await assert.rejects(appointments.cancelAppointment(other.id, rebooked.id), /cannot be cancelled/);
});

test("clinical records are owner-scoped and immutable after closure", databaseTest, async (t) => {
  const { doctor, first, second, input, createUser } = await createBookingFixture(t);
  const admin = await createUser("ADMIN", "admin");
  const otherDoctor = await createUser("DOCTOR", "other-doctor");
  const appointment = await appointments.bookAppointment(first, input);
  const visit = { appointmentId: appointment.id, diagnosis: "Synthetic consultation" };
  await assert.rejects(consultations.createConsultation(doctor.id, visit), /confirmed appointment/);
  await appointments.updateAppointmentStatus(doctor.id, appointment.id, "CONFIRMED");
  await assert.rejects(consultations.createConsultation(otherDoctor.id, visit), /access denied/);
  const consultation = await consultations.createConsultation(doctor.id, visit);
  const prescriptionData = { consultationId: consultation.id, instructions: "Synthetic instructions" };
  await assert.rejects(prescriptions.createPrescription(first.id, prescriptionData), /access denied/);
  const prescription = await prescriptions.createPrescription(doctor.id, prescriptionData);
  const medicine = { medicineName: "Demo item", dosage: "Example", frequency: "Example", duration: "Example" };
  await prescriptions.addMedicine(doctor.id, prescription.id, medicine);

  for (const owner of [first, doctor]) {
    assert.equal((await consultations.getConsultation(owner.id, consultation.id)).id, consultation.id);
    assert.equal((await prescriptions.getPrescription(owner.id, prescription.id)).id, prescription.id);
  }
  for (const outsider of [second, otherDoctor, admin]) {
    await assert.rejects(consultations.getConsultation(outsider.id, consultation.id), /access denied/);
    await assert.rejects(prescriptions.getPrescription(outsider.id, prescription.id), /access denied/);
  }
  await assert.rejects(consultations.updateConsultation(first.id, consultation.id, { notes: "Rejected" }), /access denied/);
  await assert.rejects(appointments.cancelAppointment(first.id, appointment.id), /cannot be cancelled/);
  await assert.rejects(appointments.updateAppointmentStatus(doctor.id, appointment.id, "COMPLETED"), /End consultation/);

  const ended = await consultations.endConsultation(doctor.id, consultation.id);
  assert.ok(ended.endedAt instanceof Date);
  await assert.rejects(consultations.updateConsultation(doctor.id, consultation.id, { notes: "Rejected" }), /record is closed/);
  await assert.rejects(prescriptions.updatePrescription(doctor.id, prescription.id, { instructions: "Rejected" }), /record is closed/);
  await assert.rejects(prescriptions.addMedicine(doctor.id, prescription.id, medicine), /record is closed/);
  await appointments.updateAppointmentStatus(doctor.id, appointment.id, "COMPLETED");
  const stored = await consultations.getConsultation(first.id, consultation.id);
  assert.equal(stored.diagnosis, visit.diagnosis);
  assert.equal(stored.notes, null);
  const storedPrescription = await prescriptions.getPrescription(first.id, prescription.id);
  assert.equal(storedPrescription.instructions, prescriptionData.instructions);
  assert.equal(storedPrescription.medicines.length, 1);
});

test("simulated ledger enforces ownership, serialized transitions and cancellation rules", databaseTest, async (t) => {
  const { doctor, first, second, input, createUser } = await createBookingFixture(t);
  const admin = await createUser("ADMIN", "admin");
  const booking = await appointments.bookAppointment(first, input);
  const data = { appointmentId: booking.id, amount: 1 };
  await assert.rejects(payments.createPayment(second, data), /access denied/);
  const payment = onlySuccess(await Promise.allSettled([
    payments.createPayment(first, data),
    payments.createPayment(first, data),
  ]), /Payment already exists/);
  assert.equal(payment.status, "PENDING");
  assert.equal(payment.amount.toString(), "100");
  await assert.rejects(payments.getPayment(second, payment.id), /access denied/);
  const ledger = await payments.getPayment(first, payment.id);
  assert.equal(ledger.id, payment.id);
  assert.ok(!Object.hasOwn(ledger, "appointment"));
  await assert.rejects(payments.updatePaymentStatus(first, payment.id, "COMPLETED"), /access denied/);
  await assert.rejects(appointments.cancelAppointment(first.id, booking.id), /Resolve pending payment/);

  const paid = onlySuccess(await Promise.allSettled([
    payments.updatePaymentStatus(doctor, payment.id, "COMPLETED"),
    payments.updatePaymentStatus(admin, payment.id, "COMPLETED"),
  ]), /Invalid payment status transition/);
  assert.equal(paid.status, "COMPLETED");
  await assert.rejects(payments.updatePaymentStatus(doctor, payment.id, "FAILED"), /Invalid payment status transition/);
  await assert.rejects(appointments.cancelAppointment(first.id, booking.id), /record refund before cancellation/);
  assert.equal((await payments.updatePaymentStatus(admin, payment.id, "REFUNDED")).status, "REFUNDED");
  await appointments.cancelAppointment(first.id, booking.id);
  await assert.rejects(payments.updatePaymentStatus(doctor, payment.id, "COMPLETED"), /Invalid payment status transition/);
  assert.equal((await payments.getPayment(admin, payment.id)).status, "REFUNDED");
  assert.equal((await prisma.appointment.findUnique({ where: { id: booking.id } })).status, "CANCELLED");
});
