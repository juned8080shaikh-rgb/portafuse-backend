const express = require("express");
const cors = require("cors");
const helmet = require("helmet");

const productRoutes = require("./routes/product.routes");
const userRoutes = require("./routes/user.routes");
const cartRoutes = require("./routes/cart.routes");
const inventoryRoutes = require("./routes/inventory.routes");
const addressRoutes = require("./routes/address.routes");
const orderRoutes = require("./routes/order.routes");
const paymentRoutes = require("./routes/payment.routes");
const reviewRoutes = require("./routes/review.routes");


const app = express();

app.use(helmet());

app.use(cors());

app.use(express.json());

app.use(express.static("public"));

app.get("/health", (req, res) => {
    res.status(200).json({
        status: "healthy",
        service: "portafuse-api"
    });
});

app.use("/api/v1/products", productRoutes);
app.use("/api/v1/users", userRoutes);
app.use("/api/v1/cart", cartRoutes);
app.use("/api/v1/inventory", inventoryRoutes);
app.use("/api/v1/addresses", addressRoutes);
app.use("/api/v1/orders", orderRoutes);
app.use("/api/v1/payments", paymentRoutes);
app.use("/api/v1/reviews", reviewRoutes);

module.exports = app;

/*const express = require("express");
const cors = require("cors");
const helmet = require("helmet");

const productRoutes = require("./routes/product.routes");

const app = express();

app.use(helmet());

app.use(cors());

app.use(express.json());

app.get("/health", (req, res) => {
    res.status(200).json({
        status: "healthy",
        service: "portafuse-api"
    });
});

app.use("/api/v1/products", productRoutes);

module.exports = app;*/