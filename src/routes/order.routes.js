const express = require("express");

const {
    placeOrder,
    getMyOrders,
    getOrderById
} = require("../controllers/order.controller");

const { protect } = require("../middleware/auth.middleware");

const router = express.Router();

router.post("/", protect, placeOrder);
router.get("/", protect, getMyOrders);
router.get("/:id", protect, getOrderById);

module.exports = router;