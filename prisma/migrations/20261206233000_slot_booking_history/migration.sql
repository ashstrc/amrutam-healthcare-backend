BEGIN;
DROP INDEX "Appointment_slotId_key";
CREATE INDEX "Appointment_slotId_idx" ON "Appointment"("slotId");
CREATE UNIQUE INDEX "Appointment_slot_active_key" ON "Appointment"("slotId") WHERE "status" <> 'CANCELLED';
COMMIT;
