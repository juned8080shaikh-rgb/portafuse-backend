require("dotenv").config();

const app = require("./app");
const pool = require("./config/database");

const PORT = process.env.PORT || 5000;

const startServer = async () => {
    try {
        await pool.query("SELECT NOW()");

        console.log("PostgreSQL connected successfully");

        app.listen(PORT, () => {
            console.log(`Portafuse API running on port ${PORT}`);
        });
    } catch (error) {
        console.error("PostgreSQL connection failed:");
        console.error(error.message);

        process.exit(1);
    }
};

startServer();

/*require("dotenv").config();

const app = require("./app");

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
    console.log(`Portafuse API running on port ${PORT}`);
});*/