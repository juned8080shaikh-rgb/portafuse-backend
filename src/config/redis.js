const Redis = require("ioredis");

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
    enableOfflineQueue: false,
    retryStrategy(times) {
        return Math.min(times * 200, 5000);
    }
});

redis.on("connect", () => {
    console.log("Redis connected");
});

redis.on("error", (err) => {
    console.error("Redis error:", err.message);
});

module.exports = redis;