import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { canReadPayment, canManagePayment, validPaymentTransition } from "../src/services/payment.service.js";

const appointment = { patientId: "patient", doctor: { userId: "doctor" } };
const patient = { id: "patient", role: "PATIENT" };
const doctor = { id: "doctor", role: "DOCTOR" };
const admin = { id: "admin", role: "ADMIN" };
const strangers = [{ id: "other-patient", role: "PATIENT" }, { id: "other-doctor", role: "DOCTOR" }];
describe("Payment ledger policy", () => {
  test("only associated users and administrators read ledger", () => {
    for (const user of [patient, doctor, admin]) assert.equal(canReadPayment(user, appointment), true);
    for (const user of strangers) assert.equal(canReadPayment(user, appointment), false);
  });
  test("only treating doctor or admin can modify ledger", () => {
    for (const user of [doctor, admin]) assert.equal(canManagePayment(user, appointment), true);
    for (const user of [patient, ...strangers]) assert.equal(canManagePayment(user, appointment), false);
  });
  test("only defined forward transitions are permitted", () => {
    const states = ["PENDING", "COMPLETED", "FAILED", "REFUNDED"];
    const allowed = new Set(["PENDING:COMPLETED", "PENDING:FAILED", "COMPLETED:REFUNDED"]);
    for (const from of states) {
      for (const to of states) {
        assert.equal(validPaymentTransition(from, to, "CONFIRMED"), allowed.has(from + ":" + to));
      }
    }
  });
  test("cancelled appointment cannot be marked paid", () => {
    assert.equal(validPaymentTransition("PENDING", "COMPLETED", "CANCELLED"), false);
    assert.equal(validPaymentTransition("COMPLETED", "REFUNDED", "CANCELLED"), true);
  });
});
