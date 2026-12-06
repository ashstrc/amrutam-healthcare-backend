import { describe, test, expect } from "@jest/globals";
import { canReadClinical, assertClinicalDoctor, assertOpenConsultation } from "../src/services/clinical-transaction.js";
const appointment = { patientId: "p", doctor: { userId: "d" }, status: "CONFIRMED" };
describe("Clinical policy", () => {
  test("only the associated patient and doctor can read", () => {
    expect(canReadClinical("p", appointment)).toBe(true);
    expect(canReadClinical("d", appointment)).toBe(true);
    expect(canReadClinical("other", appointment)).toBe(false);
  });
  test("only the treating doctor can mutate", () => {
    expect(() => assertClinicalDoctor("d", appointment)).not.toThrow();
    for (const id of ["p", "other"]) expect(() => assertClinicalDoctor(id, appointment)).toThrow();
  });
  test("closed or non-confirmed records are immutable", () => {
    expect(() => assertOpenConsultation({ appointment, endedAt: null })).not.toThrow();
    expect(() => assertOpenConsultation({ appointment, endedAt: new Date() })).toThrow();
    for (const status of ["PENDING", "CANCELLED", "COMPLETED"]) {
      expect(() => assertOpenConsultation({ appointment: { ...appointment, status }, endedAt: null })).toThrow();
    }
  });
});
