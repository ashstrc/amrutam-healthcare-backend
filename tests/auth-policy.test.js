import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import { registerValidator } from "../src/validators/auth.validator.js";
import { validationResult } from "express-validator";
import authRepository from "../src/repositories/auth.repository.js";
import authMiddleware from "../src/middleware/auth.middleware.js";
import authService from "../src/services/auth.service.js";
const previous = process.env.JWT_SECRET;
const secret = "test-only-secret-not-for-deployment";
process.env.JWT_SECRET = secret;
after(() => {
  if (previous === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = previous;
});

const app = express();
app.use(express.json());
app.post("/register", registerValidator, (req, res) => res.status(validationResult(req).isEmpty() ? 200 : 400).end());
app.get("/protected", authMiddleware, (req, res) => res.json(req.user));
const token = (algorithm = "HS256") => jwt.sign({ id: "u" }, secret, { algorithm });

describe("Authentication policy", () => {
  test("public registration refuses ADMIN in validation and service", async () => {
    const body = { fullName: "Test User", email: "test@example.invalid", password: "test-password", role: "ADMIN" };
    await request(app).post("/register").send(body).expect(400);
    await assert.rejects(authService.register(body), /restricted/);
    await request(app).post("/register").send({ ...body, role: "PATIENT" }).expect(200);
  });
  test("inactive user with signed token is denied", async (t) => {
    t.mock.method(authRepository, "findUserById", async () => ({ id: "u", role: "PATIENT", isActive: false }));
    await request(app).get("/protected").set("Authorization", "Bearer " + token()).expect(401);
  });
  test("active user gets sanitized current identity", async (t) => {
    t.mock.method(authRepository, "findUserById", async () => ({ id: "u", role: "PATIENT", isActive: true, password: "hash" }));
    const response = await request(app).get("/protected").set("Authorization", "Bearer " + token()).expect(200);
    assert.deepEqual(response.body, { id: "u", role: "PATIENT", isActive: true });
  });
  test("wrong signing algorithm and missing token are rejected", async () => {
    await request(app).get("/protected").set("Authorization", "Bearer " + token("HS384")).expect(401);
    await request(app).get("/protected").expect(401);
  });
});
