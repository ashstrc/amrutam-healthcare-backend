import { describe, test, expect } from "@jest/globals";
import { canReadPayment, canManagePayment, validPaymentTransition } from "../src/services/payment.service.js";

const appointment = { patientId: "patient", doctor: { userId: "doctor" } };
const patient = { id: "patient", role: "PATIENT" };
const doctor = { id: "doctor", role: "DOCTOR" };
const admin = { id: "admin", role: "ADMIN" };
const strangers = [{ id: "other-patient", role: "PATIENT" }, { id: "other-doctor", role: "DOCTOR" }];
describe("Payment ledger policy", () => {
  test("only associated users and administrators read ledger", () => {
    for (const user of [patient, doctor, admin]) expect(canReadPayment(user, appointment)).toBe(true);
    for (const user of strangers) expect(canReadPayment(user, appointment)).toBe(false);
  });
  test("only treating doctor or admin can modify ledger", () => {
    for (const user of [doctor, admin]) expect(canManagePayment(user, appointment)).toBe(true);
    for (const user of [patient, ...strangers]) expect(canManagePayment(user, appointment)).toBe(false);
  });
  test("only defined forward transitions are permitted", () => {
    const states = ["PENDING", "COMPLETED", "FAILED", "REFUNDED"];
    const allowed = new Set(["PENDING:COMPLETED", "PENDING:FAILED", "COMPLETED:REFUNDED"]);
    for (const from of states) for (const to of states) {
      expect(validPaymentTransition(from, to, "CONFIRMED")).toBe(allowed.has(from + ":" + to));
    }
  });
  test("cancelled appointment cannot be marked paid", () => {
    expect(validPaymentTransition("PENDING", "COMPLETED", "CANCELLED")).toBe(false);
    expect(validPaymentTransition("COMPLETED", "REFUNDED", "CANCELLED")).toBe(true);
  });
});
