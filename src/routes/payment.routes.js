const express = require("express");

const {
    initiatePayment,
    simulatePayment,
    getPaymentForOrder
} = require("../controllers/payment.controller");

const { protect } = require("../middleware/auth.middleware");

const router = express.Router();

router.post("/:orderId/initiate", protect, initiatePayment);
router.post("/:orderId/simulate", protect, simulatePayment);
router.get("/:orderId", protect, getPaymentForOrder);

module.exports = router;