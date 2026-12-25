// Tests use embedded Postgres unless TEST_DATABASE_URL points at a real server.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || "pglite://memory";
process.env.JWT_SECRET = "test-secret-test-secret-test-secret-test";
process.env.RATE_LIMIT = "off";
process.env.AI_API_KEY = "";
process.env.PUBLIC_URL = "http://localhost:4999";
