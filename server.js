import "dotenv/config";
import app from "./src/app.js";
import "./src/events/index.js";

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET.startsWith("REPLACE_")) {
  throw new Error("Configure a random JWT_SECRET of at least 32 characters before starting");
}
if (!process.env.DATABASE_URL) {
  throw new Error("Configure DATABASE_URL before starting");
}
const PORT = process.env.PORT || 4000;

app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
});
