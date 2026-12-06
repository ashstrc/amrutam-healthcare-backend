import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { canReadClinical, assertClinicalDoctor, assertOpenConsultation } from "../src/services/clinical-transaction.js";
const appointment = { patientId: "p", doctor: { userId: "d" }, status: "CONFIRMED" };
describe("Clinical policy", () => {
  test("only the associated patient and doctor can read", () => {
    assert.equal(canReadClinical("p", appointment), true);
    assert.equal(canReadClinical("d", appointment), true);
    assert.equal(canReadClinical("other", appointment), false);
  });
  test("only the treating doctor can mutate", () => {
    assert.doesNotThrow(() => assertClinicalDoctor("d", appointment));
    for (const id of ["p", "other"]) assert.throws(() => assertClinicalDoctor(id, appointment));
  });
  test("closed or non-confirmed records are immutable", () => {
    assert.doesNotThrow(() => assertOpenConsultation({ appointment, endedAt: null }));
    assert.throws(() => assertOpenConsultation({ appointment, endedAt: new Date() }));
    for (const status of ["PENDING", "CANCELLED", "COMPLETED"]) {
      assert.throws(() => assertOpenConsultation({ appointment: { ...appointment, status }, endedAt: null }));
    }
  });
});
