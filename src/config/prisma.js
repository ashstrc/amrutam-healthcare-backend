import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.ts";

const connectionString = process.env.DATABASE_URL;
const databaseUrl = connectionString ? new URL(connectionString) : null;
export const databaseSchema = databaseUrl?.searchParams.get("schema") || "public";
const adapter = new PrismaPg({ connectionString, connectionTimeoutMillis: 5000 }, { schema: databaseSchema });

const prisma = new PrismaClient({ adapter });

export default prisma;
