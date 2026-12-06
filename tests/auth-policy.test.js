import { describe, test, expect, jest, beforeEach, afterAll } from "@jest/globals";
import express from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import { registerValidator } from "../src/validators/auth.validator.js";
import { validationResult } from "express-validator";
import authRepository from "../src/repositories/auth.repository.js";
import authMiddleware from "../src/middleware/auth.middleware.js";
import authService from "../src/services/auth.service.js";
const previous = process.env.JWT_SECRET;
process.env.JWT_SECRET = "test-only-secret-not-for-deployment";
const app = express();
app.use(express.json());
app.post("/register", registerValidator, (req,res) => res.status(validationResult(req).isEmpty()?200:400).end());
app.get("/protected", authMiddleware, (req,res) => res.json(req.user));
const token = (algorithm="HS256") => jwt.sign({id:"u"},process.env.JWT_SECRET,{algorithm});
beforeEach(()=>jest.restoreAllMocks());
afterAll(()=>{jest.restoreAllMocks();if(previous===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=previous;});
describe("Authentication policy",()=>{
  test("public registration refuses ADMIN in validation and service",async()=>{
    const body={fullName:"Test User",email:"test@example.invalid",password:"test-password",role:"ADMIN"};
    expect((await request(app).post("/register").send(body)).status).toBe(400);
    await expect(authService.register(body)).rejects.toThrow(/restricted/);
    expect((await request(app).post("/register").send({...body,role:"PATIENT"})).status).toBe(200);
  });
  test("inactive user with signed token is denied",async()=>{
    jest.spyOn(authRepository,"findUserById").mockResolvedValue({id:"u",role:"PATIENT",isActive:false});
    expect((await request(app).get("/protected").set("Authorization","Bearer "+token())).status).toBe(401);
  });
  test("active user gets sanitized current identity",async()=>{
    jest.spyOn(authRepository,"findUserById").mockResolvedValue({id:"u",role:"PATIENT",isActive:true,password:"hash"});
    const response=await request(app).get("/protected").set("Authorization","Bearer "+token());
    expect(response.status).toBe(200);expect(response.body).not.toHaveProperty("password");
  });
  test("wrong signing algorithm and missing token are rejected",async()=>{
    expect((await request(app).get("/protected").set("Authorization","Bearer "+token("HS384"))).status).toBe(401);
    expect((await request(app).get("/protected")).status).toBe(401);
  });
});
